import test from "node:test";
import assert from "node:assert/strict";
import { lintCSV, detectCsvDelimiter, buildN8nLinterCode } from "./csv-linter.mjs";

test("passes clean CSV with auto-detected unique key", () => {
  const report = lintCSV("invoice_id,sku,amount\nINV-1,SKU-1,10.50\nINV-2,SKU-2,20.00");
  assert.equal(report.ok, true);
  assert.equal(report.stats.errors, 0);
  assert.equal(report.stats.warnings, 0);
  assert.equal(report.rows, 2);
  assert.equal(report.columns, 3);
  assert.equal(report.keyColumn, "invoice_id");
});

test("catches BOM, mixed EOL, padded header, shifted columns, duplicate key, leading zeros, >53-bit IDs, and currency drift", () => {
  const csv =
    "\uFEFFinvoice_id, sku ,amount\r\nINV-1,00123,10.00\nINV-1,9007199254740993,$20.00,EXTRA\n";
  const report = lintCSV(csv);
  assert.equal(report.ok, false);
  const codes = new Set(report.issues.map((i) => i.code));
  for (const expected of [
    "UTF8_BOM",
    "MIXED_EOL",
    "HEADER_WHITESPACE",
    "ROW_WIDTH_MISMATCH",
    "DUPLICATE_KEY",
    "LEADING_ZERO_TRAP",
    "UNSAFE_INTEGER_ID",
    "MIXED_COLUMN_TYPE"
  ]) {
    assert.ok(codes.has(expected), `Missing ${expected}`);
  }
});

test("reports all quote errors without aborting on first line", () => {
  const report = lintCSV('id,name\n1,Bad "mid" quote\n2,"unclosed');
  const codes = new Set(report.issues.map((i) => i.code));
  assert.ok(codes.has("UNESCAPED_QUOTE"));
  assert.ok(codes.has("UNCLOSED_QUOTE"));
});

test("auto-detects semicolon and tab delimiters", () => {
  assert.equal(detectCsvDelimiter("a;b;c\n1;2;3\n4;5;6"), ";");
  assert.equal(detectCsvDelimiter("a\tb\tc\n1\t2\t3"), "\t");
  const report = lintCSV("id;name\n1;Ada\n2;Ben", { delimiter: "AUTO" });
  assert.equal(report.ok, true);
  assert.equal(report.delimiter, ";");
});

test("generates tailored n8n Code Node preflight guard", () => {
  const report = lintCSV("invoice_id,sku,amount\nINV-1,SKU-1,10.50");
  const code = buildN8nLinterCode(report);
  assert.ok(code.includes('EXPECTED_HEADERS = ["invoice_id","sku","amount"]'));
  assert.ok(code.includes('UNIQUE_KEY = "invoice_id"'));
  assert.ok(code.includes("pairedItem"));
});
