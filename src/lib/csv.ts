/**
 * RFC 4180 CSV with spreadsheet formula-injection protection (OWASP "CSV injection"):
 * text cells starting with = + - @ tab or CR are prefixed with a single quote so Excel,
 * Sheets and Numbers show them as text instead of evaluating them. Numbers are written as-is.
 */
export type CsvValue = string | number | boolean | null | undefined;

const RISKY = /^[=+\-@\t\r]/;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  let s = value;
  // A plain decimal ("-12.50") is data, not a formula: leave it alone.
  if (RISKY.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (values: CsvValue[]) => `${values.map(csvCell).join(",")}\r\n`;

/** Custom-field value → one cell (multiselect joined by "; ", objects as JSON). */
export function customCell(value: unknown): CsvValue {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(String).join("; ");
  if (typeof value === "object") return JSON.stringify(value);
  return value as CsvValue;
}

/** Column headers made unique ("Phone", "Phone (alt_phone)"). */
export function uniqueHeaders(headers: { label: string; key: string }[], taken: string[]): string[] {
  const seen = new Set(taken.map((h) => h.toLowerCase()));
  return headers.map(({ label, key }) => {
    const h = seen.has(label.toLowerCase()) ? `${label} (${key})` : label;
    seen.add(h.toLowerCase());
    return h;
  });
}

/** Filename-safe slug + date: `smile-dental-patients-2026-12-16.csv`. */
export function csvFilename(parts: string[], date: string): string {
  const slug = parts.join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${slug || "export"}-${date}.csv`;
}

/**
 * RFC 4180 parser for imports. Handles quoted fields with commas/newlines/doubled quotes, CRLF or
 * LF, a UTF-8 BOM, and `,` `;` or tab delimiters (auto-detected from the header line). Blank lines
 * are dropped. Our own `'`-guarded cells (see csvCell) are restored, so exports re-import cleanly.
 */
export function parseCsv(input: string, opts: { delimiter?: string; maxRows?: number } = {}): { rows: string[][]; delimiter: string; truncated: boolean } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = opts.delimiter ?? detectDelimiter(text);
  const max = opts.maxRows ?? Infinity;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let wasQuoted = false;
  let truncated = false;

  const endField = () => {
    row.push(unguard(wasQuoted ? field : field.trim()));
    field = "";
    wasQuoted = false;
  };
  const endRow = () => {
    endField();
    if (row.some((c) => c !== "")) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field.trim() === "") {
      quoted = true;
      wasQuoted = true;
      field = "";
    } else if (c === delimiter) endField();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
      if (rows.length > max) {
        truncated = true;
        rows.length = max;
        return { rows, delimiter, truncated };
      }
    } else field += c;
  }
  if (field !== "" || row.length) endRow();
  if (rows.length > max) {
    truncated = true;
    rows.length = max;
  }
  return { rows, delimiter, truncated };
}

/** Undo csvCell's guard: `'=…` → `=…` (a real value starting with `'=` loses its quote). */
function unguard(s: string) {
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

function detectDelimiter(text: string): string {
  const nl = text.search(/\r?\n/);
  const firstLine = nl === -1 ? text : text.slice(0, nl);
  const counts = [",", ";", "\t"].map((d) => ({ d, n: countOutsideQuotes(firstLine, d) }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0] && counts[0].n > 0 ? counts[0].d : ",";
}

function countOutsideQuotes(line: string, d: string) {
  let n = 0;
  let q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (c === d && !q) n++;
  }
  return n;
}
