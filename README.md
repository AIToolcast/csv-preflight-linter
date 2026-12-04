# CSV Preflight Linter & Schema Drift Checker

Zero-dependency RFC 4180 CSV preflight linter for developers, data ops teams, and n8n builders.

**Try it live in your browser (100% client-side, zero upload):**
https://aitoolcast.com/tools/csv-validator/

## Why this exists

Most CSV parsers either stop at the first syntax error or silently coerce cells like a spreadsheet. In production n8n, Postgres, and CRM pipelines, the most expensive CSV bugs are the ones that **parse without throwing an exception** and corrupt downstream writes:

- **UTF-8 BOM (`\uFEFF`) & padded headers (`" sku "`)** — `$json.invoice_id` silently evaluates to `undefined`.
- **Shifted columns** — an unquoted comma shifts prices into status columns on line 412.
- **Leading-zero ID truncation** — SKU `00123` or ZIP `02110` becomes integer `123` / `2110`.
- **>53-bit unsafe integers** — 16+ digit Shopify/Snowflake IDs (`9007199254740993`) silently lose precision in JS `Number`.
- **Duplicate primary keys & currency drift** — repeated `INV-00147` rows or `$240.00` mixed into a numeric `amount` column.
- **Non-fatal RFC 4180 quote audit** — collects *all* unescaped quotes, trailing garbage after closing quotes, and unclosed quotes with line numbers.

## CLI Usage (Zero Dependencies, Node >= 18)

```bash
node bin/csv-preflight.mjs examples/broken-vendor-export.csv
```

Sample output:

```text
FAIL: 2 error(s), 5 warning(s) | 4 rows x 5 cols (comma)
  [WARNING] L1 UTF8_BOM: UTF-8 BOM (\uFEFF) found at byte 0. Many n8n/Node CSV parsers prepend it to the first column header unless stripped.
  [WARNING] L1 HEADER_WHITESPACE: Header 2 (" sku ") has leading or trailing whitespace — breaks strict key lookups.
  [ERROR] L4 ROW_WIDTH_MISMATCH: Line 4 has 6 fields; header defines 5 columns (shifted or unquoted separator).
  [ERROR] L4 DUPLICATE_KEY: Duplicate "invoice_id" value "INV-00147" on line 4 (first seen on line 2).
  [WARNING] L2 LEADING_ZERO_TRAP: Column "sku" has leading-zero IDs (e.g. "00123" on line 2). Force string typing so spreadsheets/parsers don't drop leading zeros.
  [WARNING] L5 UNSAFE_INTEGER_ID: Column "sku" contains a >53-bit integer (9007199254740993 on line 5) that loses precision if parsed as a JS Number.
  [WARNING] MIXED_COLUMN_TYPE: Column "amount" mixes numeric and text values (includes formatted currency strings like $100.00). Normalize before math or SQL inserts.
```

Generate a tailored **n8n Code Node preflight guard** directly from any CSV:

```bash
node bin/csv-preflight.mjs examples/broken-vendor-export.csv --n8n
```

Output full JSON for CI pipelines (`--strict` also fails on warnings):

```bash
node bin/csv-preflight.mjs examples/broken-vendor-export.csv --json --strict
```

## Library Usage (ES Module)

```js
import { lintCSV, buildN8nLinterCode } from "./csv-linter.mjs";

const report = lintCSV(csvString, { delimiter: "AUTO" });
if (!report.ok) {
  console.error(report.issues);
}
```

## Run Tests

```bash
npm test
```

## Related Free Tools & Production Kits by AI Toolcast

- **Live Browser Tool (Zero Upload):** [CSV Preflight Linter](https://aitoolcast.com/tools/csv-validator/)
- **Private CSV ⇄ JSON Converter:** [CSV ⇄ JSON](https://aitoolcast.com/tools/csv-json/)
- **Invoice Extraction QA:** [AI Extraction Checkup](https://aitoolcast.com/tools/extraction-checkup/)
- **Paid Kit ($49):** [Invoice Handoff Acceptance Kit for n8n](https://aitoolcast.com/products/n8n-invoice-handoff-kit/) — importable n8n acceptance workflow, 15 calibration cases, and client-ready HTML reports.
- **Fixed-Price Async Engineering ($199–$499):** Need a custom Python/Node CSV cleanup pipeline or an n8n workflow rescued in 48 hours without calls? [View fixed-price packages →](https://aitoolcast.com/services/)

MIT License © 2026 AI Toolcast.
