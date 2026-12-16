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
