/**
 * AI Toolcast CSV Preflight Linter & Schema Drift Checker
 * Zero-dependency ES module (works identically in browsers and Node.js >= 18).
 * Live hosted tool (100% client-side): https://aitoolcast.com/tools/csv-validator/
 */

export function detectCsvDelimiter(text) {
  const sampleLines = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\n|\r/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 12);
  if (!sampleLines.length) return ",";
  const candidates = [",", ";", "\t", "|"];
  let best = ",";
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = sampleLines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') {
          if (inQuotes && line[i + 1] === '"') i++;
          else inQuotes = !inQuotes;
        } else if (!inQuotes && line[i] === delim) {
          count++;
        }
      }
      return count;
    });
    const nonZero = counts.filter((c) => c > 0);
    if (!nonZero.length) continue;
    const first = counts[0];
    const consistent = counts.filter((c) => c === first && c > 0).length;
    const score =
      (first > 0 ? 10 : 0) +
      consistent * 5 +
      nonZero.reduce((a, b) => a + b, 0) / sampleLines.length;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

export function classifyCsvValue(value) {
  const trimmed = String(value ?? "").trim();
  if (trimmed === "") return "empty";
  if (/^(true|false)$/i.test(trimmed)) return "boolean";
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(trimmed)) {
    return "date";
  }
  if (/^-?(?:0|[1-9]\d*)$/.test(trimmed)) return "integer";
  if (/^-?(?:0|[1-9]\d*)\.\d+$/.test(trimmed)) return "decimal";
  return "string";
}

export function lintCSV(rawText, options = {}) {
  const text = String(rawText ?? "");
  const issues = [];
  const addIssue = (severity, code, line, message) =>
    issues.push({ severity, code, line, message });

  if (!text.trim()) {
    return {
      ok: false,
      delimiter: ",",
      delimiterLabel: "comma",
      rows: 0,
      columns: 0,
      headers: [],
      keyColumn: "",
      issues: [
        {
          severity: "error",
          code: "EMPTY_INPUT",
          line: 1,
          message: "Input is empty. Provide CSV text or a .csv file."
        }
      ],
      schema: [],
      stats: { errors: 1, warnings: 0, info: 0 }
    };
  }

  let body = text;
  if (body.startsWith("\uFEFF")) {
    addIssue(
      "warning",
      "UTF8_BOM",
      1,
      "UTF-8 BOM (\\uFEFF) found at byte 0. Many n8n/Node CSV parsers prepend it to the first column header unless stripped."
    );
    body = body.slice(1);
  }

  const crlfCount = (body.match(/\r\n/g) || []).length;
  const bodyNoCrlf = body.replace(/\r\n/g, "");
  const lfCount = (bodyNoCrlf.match(/\n/g) || []).length;
  const crCount = (bodyNoCrlf.match(/\r/g) || []).length;
  const endingTypes = [
    crlfCount > 0 ? "CRLF" : null,
    lfCount > 0 ? "LF" : null,
    crCount > 0 ? "CR" : null
  ].filter(Boolean);
  if (endingTypes.length > 1) {
    addIssue(
      "warning",
      "MIXED_EOL",
      1,
      `Mixed line endings detected (${endingTypes.join(" + ")}). Normalize to LF before automated ingestion.`
    );
  }

  const invisibleRe = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B\u200C\u200D\uFEFF]/;
  const rawLines = body.split(/\r\n|\n|\r/);
  let invisibleHits = 0;
  for (let i = 0; i < rawLines.length; i++) {
    if (invisibleRe.test(rawLines[i])) {
      invisibleHits++;
      if (invisibleHits <= 3) {
        addIssue(
          "warning",
          "CONTROL_CHAR",
          i + 1,
          `Invisible control or zero-width character found on line ${i + 1}.`
        );
      }
    }
  }
  if (invisibleHits > 3) {
    addIssue(
      "warning",
      "CONTROL_CHAR_MORE",
      null,
      `${invisibleHits - 3} additional lines contain invisible control or zero-width characters.`
    );
  }

  const delimiter =
    options.delimiter && options.delimiter !== "AUTO"
      ? options.delimiter === "TAB"
        ? "\t"
        : options.delimiter
      : detectCsvDelimiter(body);
  const delimiterNames = { ",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe" };
  const delimiterLabel = delimiterNames[delimiter] || JSON.stringify(delimiter);

  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closed = false;
  let lineNo = 1;
  let rowStartLine = 1;
  let quoteStartLine = 1;
  let midFieldErrCount = 0;
  let afterQuoteErrCount = 0;

  function finishField() {
    row.push(field);
    field = "";
    closed = false;
  }

  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        if (c === "\r") {
          if (body[i + 1] === "\n") i++;
          lineNo++;
          field += "\n";
        } else if (c === "\n") {
          lineNo++;
          field += "\n";
        } else {
          field += c;
        }
      }
    } else if (c === delimiter) {
      finishField();
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && body[i + 1] === "\n") i++;
      if (row.length || field.length || closed) {
        finishField();
        rows.push({ line: rowStartLine, cells: row });
        row = [];
      }
      lineNo++;
      rowStartLine = lineNo;
    } else if (closed) {
      afterQuoteErrCount++;
      if (afterQuoteErrCount <= 5) {
        addIssue(
          "error",
          "TRAILING_AFTER_QUOTE",
          lineNo,
          `Unexpected character ${JSON.stringify(c)} after closing quote on line ${lineNo}.`
        );
      }
      field += c;
    } else if (c === '"') {
      if (field.length) {
        midFieldErrCount++;
        if (midFieldErrCount <= 5) {
          addIssue(
            "error",
            "UNESCAPED_QUOTE",
            lineNo,
            `Unescaped quote inside unquoted field on line ${lineNo}. Wrap the field in double quotes and double internal quotes.`
          );
        }
        field += c;
      } else {
        quoted = true;
        quoteStartLine = lineNo;
      }
    } else {
      field += c;
    }
  }
  if (quoted) {
    addIssue(
      "error",
      "UNCLOSED_QUOTE",
      quoteStartLine,
      `Quoted field opened on line ${quoteStartLine} is missing its closing quote.`
    );
  }
  if (row.length || field.length || closed) {
    finishField();
    rows.push({ line: rowStartLine, cells: row });
  }

  if (!rows.length) {
    addIssue("error", "NO_ROWS", 1, "No parseable CSV rows found.");
    return {
      ok: false,
      delimiter,
      delimiterLabel,
      rows: 0,
      columns: 0,
      headers: [],
      keyColumn: "",
      issues,
      schema: [],
      stats: {
        errors: issues.filter((i) => i.severity === "error").length,
        warnings: issues.filter((i) => i.severity === "warning").length,
        info: 0
      }
    };
  }

  const rawHeaders = rows[0].cells;
  const dataRows = rows.slice(1);
  const expectedCols = rawHeaders.length;

  if (expectedCols === 1) {
    for (const alt of [",", ";", "\t", "|"]) {
      if (alt !== delimiter && rawHeaders[0].includes(alt)) {
        addIssue(
          "warning",
          "SINGLE_COLUMN_ALT_DELIM",
          1,
          `Header parsed as 1 column, but contains ${delimiterNames[alt]} (${JSON.stringify(alt)}). Check the delimiter setting.`
        );
        break;
      }
    }
  }

  const seenExact = new Map();
  const seenFolded = new Map();
  rawHeaders.forEach((h, idx) => {
    const colNum = idx + 1;
    if (!h.trim()) {
      addIssue("error", "EMPTY_HEADER", rows[0].line, `Column ${colNum} has an empty header name.`);
      return;
    }
    if (h !== h.trim()) {
      addIssue(
        "warning",
        "HEADER_WHITESPACE",
        rows[0].line,
        `Header ${colNum} (${JSON.stringify(h)}) has leading or trailing whitespace — breaks strict key lookups.`
      );
    }
    const clean = h.trim();
    if (seenExact.has(clean)) {
      addIssue(
        "error",
        "DUPLICATE_HEADER",
        rows[0].line,
        `Duplicate column header ${JSON.stringify(clean)} (columns ${seenExact.get(clean)} and ${colNum}).`
      );
    } else {
      seenExact.set(clean, colNum);
      const lower = clean.toLowerCase();
      if (seenFolded.has(lower)) {
        addIssue(
          "warning",
          "CASE_HEADER_COLLISION",
          rows[0].line,
          `Case-only header collision: ${JSON.stringify(clean)} vs column ${seenFolded.get(lower)}.`
        );
      } else {
        seenFolded.set(lower, colNum);
      }
    }
  });

  const cleanHeaders = rawHeaders.map((h) => h.trim());
  let keyColumn = typeof options.keyColumn === "string" ? options.keyColumn.trim() : "";
  if (options.keyColumn === undefined || options.keyColumn === "__AUTO__") {
    keyColumn =
      cleanHeaders.find((h) => /(^|_|-)(id|sku|invoice|order|email|code)($|_|-)/i.test(h)) || "";
  }
  const keyIndex = keyColumn ? cleanHeaders.indexOf(keyColumn) : -1;
  const seenKeys = new Map();

  let shiftedCount = 0;
  let dupKeyCount = 0;
  const colStats = cleanHeaders.map((name) => ({
    name,
    nonEmpty: 0,
    empty: 0,
    types: new Set(),
    leadingZeros: [],
    unsafeInts: [],
    currencyStrings: 0
  }));

  for (const r of dataRows) {
    if (r.cells.length !== expectedCols) {
      shiftedCount++;
      if (shiftedCount <= 8) {
        addIssue(
          "error",
          "ROW_WIDTH_MISMATCH",
          r.line,
          `Line ${r.line} has ${r.cells.length} fields; header defines ${expectedCols} columns (shifted or unquoted separator).`
        );
      }
    }
    const limit = Math.min(r.cells.length, expectedCols);
    for (let c = 0; c < limit; c++) {
      const val = r.cells[c];
      const trimmed = val.trim();
      const stat = colStats[c];
      if (trimmed === "") {
        stat.empty++;
      } else {
        stat.nonEmpty++;
        if (/^0\d+$/.test(trimmed) && stat.leadingZeros.length < 3) {
          stat.leadingZeros.push({ line: r.line, value: trimmed });
        }
        if (/^-?\d{16,}$/.test(trimmed)) {
          const n = Number(trimmed);
          if (!Number.isSafeInteger(n) && stat.unsafeInts.length < 3) {
            stat.unsafeInts.push({ line: r.line, value: trimmed });
          }
        }
        if (/^[$€£¥]\s*-?\d[\d,]*(?:\.\d+)?$/.test(trimmed)) {
          stat.currencyStrings++;
        }
        stat.types.add(classifyCsvValue(trimmed));
      }
    }
    if (keyIndex >= 0 && keyIndex < r.cells.length) {
      const keyVal = r.cells[keyIndex].trim();
      if (keyVal !== "") {
        if (seenKeys.has(keyVal)) {
          dupKeyCount++;
          if (dupKeyCount <= 6) {
            addIssue(
              "error",
              "DUPLICATE_KEY",
              r.line,
              `Duplicate ${JSON.stringify(keyColumn)} value ${JSON.stringify(keyVal)} on line ${r.line} (first seen on line ${seenKeys.get(keyVal)}).`
            );
          }
        } else {
          seenKeys.set(keyVal, r.line);
        }
      }
    }
  }
  if (shiftedCount > 8) {
    addIssue(
      "error",
      "ROW_WIDTH_MISMATCH_MORE",
      null,
      `${shiftedCount - 8} additional rows have mismatched column counts.`
    );
  }
  if (dupKeyCount > 6) {
    addIssue(
      "error",
      "DUPLICATE_KEY_MORE",
      null,
      `${dupKeyCount - 6} additional duplicate ${JSON.stringify(keyColumn)} values found.`
    );
  }

  const schema = colStats.map((stat) => {
    const typeList = [...stat.types];
    const hasNumeric = typeList.includes("integer") || typeList.includes("decimal");
    const hasString = typeList.includes("string");
    const inferredType =
      typeList.length === 0
        ? "empty"
        : typeList.length === 1
          ? typeList[0]
          : typeList.every((t) => t === "integer" || t === "decimal")
            ? "number"
            : "mixed (" + typeList.join("/") + ")";
    if (hasNumeric && hasString) {
      const hint =
        stat.currencyStrings > 0 ? " (includes formatted currency strings like $100.00)" : "";
      addIssue(
        "warning",
        "MIXED_COLUMN_TYPE",
        null,
        `Column ${JSON.stringify(stat.name)} mixes numeric and text values${hint}. Normalize before math or SQL inserts.`
      );
    }
    if (stat.leadingZeros.length) {
      const ex = stat.leadingZeros[0];
      addIssue(
        "warning",
        "LEADING_ZERO_TRAP",
        ex.line,
        `Column ${JSON.stringify(stat.name)} has leading-zero IDs (e.g. ${JSON.stringify(ex.value)} on line ${ex.line}). Force string typing so spreadsheets/parsers don't drop leading zeros.`
      );
    }
    if (stat.unsafeInts.length) {
      const ex = stat.unsafeInts[0];
      addIssue(
        "warning",
        "UNSAFE_INTEGER_ID",
        ex.line,
        `Column ${JSON.stringify(stat.name)} contains a >53-bit integer (${ex.value} on line ${ex.line}) that loses precision if parsed as a JS Number.`
      );
    }
    return {
      name: stat.name,
      nonEmpty: stat.nonEmpty,
      empty: stat.empty,
      type: inferredType,
      leadingZeroRisk: stat.leadingZeros.length > 0,
      unsafeIntRisk: stat.unsafeInts.length > 0
    };
  });

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return {
    ok: errors === 0,
    delimiter,
    delimiterLabel,
    rows: dataRows.length,
    columns: expectedCols,
    headers: cleanHeaders,
    keyColumn: keyIndex >= 0 ? keyColumn : "",
    issues,
    schema,
    stats: { errors, warnings, info: issues.filter((i) => i.severity === "info").length }
  };
}

export function buildN8nLinterCode(report) {
  const headersJson = JSON.stringify(report.headers || []);
  const keyFieldJson = JSON.stringify(report.keyColumn || "");
  return `// AI Toolcast CSV Preflight Guard — paste into an n8n Code Node (Run Once for All Items)
const EXPECTED_HEADERS = ${headersJson};
const UNIQUE_KEY = ${keyFieldJson};

const items = $input.all();
if (!items.length) throw new Error("CSV preflight failed: 0 rows received.");

const actualHeaders = Object.keys(items[0].json).map((k) => k.replace(/^\\uFEFF/, "").trim());
const missing = EXPECTED_HEADERS.filter((h) => !actualHeaders.includes(h));
if (missing.length) {
  throw new Error("CSV schema drift: missing columns " + missing.join(", "));
}

const seen = new Set();
const cleaned = [];
for (let i = 0; i < items.length; i++) {
  const raw = items[i].json;
  const row = {};
  for (const [k, v] of Object.entries(raw)) {
    row[k.replace(/^\\uFEFF/, "").trim()] = v;
  }
  if (UNIQUE_KEY) {
    const id = String(row[UNIQUE_KEY] ?? "").trim();
    if (!id) throw new Error(\`Row \${i + 2}: empty \${UNIQUE_KEY}\`);
    if (seen.has(id)) throw new Error(\`Row \${i + 2}: duplicate \${UNIQUE_KEY} "\${id}"\`);
    seen.add(id);
  }
  cleaned.push({ json: row, pairedItem: { item: i } });
}
return cleaned;`;
}
