#!/usr/bin/env node
import fs from "node:fs";
import { lintCSV, buildN8nLinterCode } from "../csv-linter.mjs";

const args = process.argv.slice(2);
if (!args.length || args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: csv-preflight <file.csv> [options]

Options:
  --delimiter <char|TAB|AUTO>   Delimiter (default: AUTO)
  --key <column>                Unique key column to check for duplicates (default: auto)
  --json                        Output full JSON report
  --n8n                         Print generated n8n Code Node preflight guard
  --strict                      Exit code 1 on warnings as well as errors`);
  process.exit(0);
}

let filePath = null;
let delimiter = "AUTO";
let keyColumn = "__AUTO__";
let asJson = false;
let asN8n = false;
let strict = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--delimiter") delimiter = args[++i];
  else if (a === "--key") keyColumn = args[++i];
  else if (a === "--json") asJson = true;
  else if (a === "--n8n") asN8n = true;
  else if (a === "--strict") strict = true;
  else if (!a.startsWith("-")) filePath = a;
}

if (!filePath) {
  console.error("Error: missing CSV file path.");
  process.exit(2);
}

const raw = fs.readFileSync(filePath, "utf8");
const report = lintCSV(raw, { delimiter, keyColumn });

if (asN8n) {
  console.log(buildN8nLinterCode(report));
  process.exit(0);
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const status = report.ok ? "PASS" : "FAIL";
  console.log(
    `${status}: ${report.stats.errors} error(s), ${report.stats.warnings} warning(s) | ${report.rows} rows x ${report.columns} cols (${report.delimiterLabel})`
  );
  for (const issue of report.issues) {
    const loc = issue.line ? `L${issue.line} ` : "";
    console.log(`  [${issue.severity.toUpperCase()}] ${loc}${issue.code}: ${issue.message}`);
  }
}

if (report.stats.errors > 0 || (strict && report.stats.warnings > 0)) {
  process.exit(1);
}
