import type { FieldType } from "@/types/blueprint";

export type FormatOptions = { currency: string; timezone: string; locale?: string };

export function formatMoney(n: number | string | null | undefined, o: FormatOptions, digits = 0): string {
  const v = Number(n ?? 0);
  return new Intl.NumberFormat(o.locale ?? "en", { style: "currency", currency: o.currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}

export function formatDate(d: Date | string | null | undefined, o: Pick<FormatOptions, "timezone" | "locale">, withTime = false): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return String(d);
  return new Intl.DateTimeFormat(o.locale ?? "en", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {}),
    timeZone: o.timezone,
  }).format(date);
}

/** Date-only custom values ("2027-01-31") are calendar dates: format in UTC so they never shift a day. */
export function formatFieldValue(type: FieldType, value: unknown, o: FormatOptions): string {
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return "—";
  switch (type) {
    case "currency":
      return formatMoney(value as number, o, 2);
    case "number":
      return new Intl.NumberFormat(o.locale ?? "en").format(Number(value));
    case "date":
      return formatDate(`${String(value).slice(0, 10)}T00:00:00Z`, { ...o, timezone: "UTC" });
    case "datetime":
      return formatDate(String(value), o, true);
    case "boolean":
      return value ? "Yes" : "No";
    case "multiselect":
      return Array.isArray(value) ? value.join(", ") : String(value);
    default:
      return String(value);
  }
}

export function relativeTime(d: Date | string, now = new Date()): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const diff = (date.getTime() - now.getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 31_536_000], ["month", 2_592_000], ["week", 604_800], ["day", 86_400], ["hour", 3_600], ["minute", 60],
  ];
  for (const [unit, secs] of units) if (Math.abs(diff) >= secs) return rtf.format(Math.round(diff / secs), unit);
  return "just now";
}

/** Calendar-day status of a date-only value relative to today (UTC). */
export function dueStatus(value: unknown, today = new Date()): "overdue" | "soon" | "later" | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const days = Math.floor((Date.parse(value.slice(0, 10)) - Date.parse(today.toISOString().slice(0, 10))) / 86_400_000);
  return days < 0 ? "overdue" : days <= 14 ? "soon" : "later";
}
