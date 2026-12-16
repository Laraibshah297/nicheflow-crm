import { z } from "zod";
import type { KpiFormat, KpiMetric, KpiPeriod, KpiSource } from "@/types/blueprint";

/**
 * Pure helpers for the KPI DSL (docs/02 §3.4): validation of stored metric JSON, period ranges and
 * "today" in the workspace timezone, and value formatting. SQL compilation lives in
 * `analytics.repository.ts`; this file has no I/O so it is unit-tested directly.
 */

// ── Validation ────────────────────────────────────────────────────────────────

const KEY = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, "snake_case key");
const PERIODS = ["7d", "30d", "90d", "mtd", "ytd", "next_7d", "next_30d"] as const satisfies readonly KpiPeriod[];

const customConditionSchema = z.object({
  key: KEY,
  op: z.enum(["eq", "neq", "in", "gte", "lte", "exists", "due_within_days", "overdue", "not_overdue"]),
  value: z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(50)]).optional(),
});

const filterSchema = z
  .object({
    status: z.enum(["open", "won", "lost"]).optional(),
    pipelineKey: KEY.optional(),
    stageKeys: z.array(KEY).max(50).optional(),
    period: z.enum(PERIODS).optional(),
    periodField: z.enum(["createdAt", "closedAt", "startsAt", "issuedAt", "dueAt", "paidAt"]).optional(),
    custom: z.array(customConditionSchema).max(10).optional(),
    invoiceKind: z.enum(["QUOTE", "INVOICE"]).optional(),
    invoiceStatus: z.array(z.enum(["DRAFT", "SENT", "ACCEPTED", "PAID", "VOID", "OVERDUE"])).optional(),
    bookingStatus: z.array(z.enum(["SCHEDULED", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"])).optional(),
    completed: z.boolean().optional(),
  })
  .strict();

const FIELD = z.union([z.enum(["value", "weighted_value", "total"]), z.string().regex(/^custom\.[a-z][a-z0-9_]{0,62}$/)]);

export const kpiMetricSchema: z.ZodType<KpiMetric> = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal("count"), source: z.enum(["entity", "deal", "booking", "task", "invoice"]), where: filterSchema.optional() }).strict(),
    z
      .object({ kind: z.enum(["sum", "avg"]), source: z.enum(["deal", "invoice", "entity"]), field: FIELD, where: filterSchema.optional() })
      .strict()
      .refine((m) => (m.field === "weighted_value" ? m.source === "deal" : true), "weighted_value is for deals")
      .refine((m) => (m.field === "value" || m.field === "weighted_value" ? m.source === "deal" : true), "value is a deal field")
      .refine((m) => (m.field === "total" ? m.source === "invoice" : true), "total is an invoice field"),
    z.object({ kind: z.literal("ratio"), numerator: kpiMetricSchema, denominator: kpiMetricSchema }).strict(),
  ]),
) as z.ZodType<KpiMetric>;

/** Which timestamp a period applies to when the metric doesn't say. */
export const DEFAULT_PERIOD_FIELD: Record<KpiSource, "createdAt" | "startsAt" | "dueAt" | "issuedAt"> = {
  entity: "createdAt",
  deal: "createdAt",
  booking: "startsAt",
  task: "dueAt",
  invoice: "issuedAt",
};

/** Timestamps each source actually has (anything else is a definition error). */
export const PERIOD_FIELDS: Record<KpiSource, readonly string[]> = {
  entity: ["createdAt"],
  deal: ["createdAt", "closedAt"],
  booking: ["createdAt", "startsAt"],
  task: ["createdAt", "dueAt"],
  invoice: ["createdAt", "issuedAt", "dueAt", "paidAt"],
};

// ── Time in the workspace timezone ───────────────────────────────────────────

const DAY = 86_400_000;

function safeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Calendar parts of an instant as seen in `tz`. */
export function zonedParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeZone(tz), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute"), second: get("second") };
}

const offsetMs = (date: Date, tz: string) => {
  const p = zonedParts(date, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
};

/** The instant of local midnight on y-m-d in `tz` (handles DST by re-checking the offset). */
export function zonedMidnight(year: number, month: number, day: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day);
  const first = guess - offsetMs(new Date(guess), tz);
  const second = guess - offsetMs(new Date(first), tz);
  return new Date(second);
}

/** "YYYY-MM-DD" for today in `tz`. Date-only custom fields are compared against this. */
export function todayIn(tz: string, now = new Date()): string {
  const p = zonedParts(now, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** [from, to) for a KPI period. Rolling periods end now; calendar periods start at local midnight. */
export function periodRange(period: KpiPeriod, tz: string, now = new Date()): { from: Date; to: Date } {
  const p = zonedParts(now, tz);
  switch (period) {
    case "7d":
    case "30d":
    case "90d":
      return { from: new Date(now.getTime() - Number.parseInt(period, 10) * DAY), to: now };
    case "next_7d":
    case "next_30d":
      return { from: now, to: new Date(now.getTime() + Number.parseInt(period.slice(5), 10) * DAY) };
    case "mtd":
      return { from: zonedMidnight(p.year, p.month, 1, tz), to: now };
    case "ytd":
      return { from: zonedMidnight(p.year, 1, 1, tz), to: now };
  }
}

/** Human label for a period, shown under a KPI. */
export const PERIOD_LABEL: Record<KpiPeriod, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  mtd: "Month to date",
  ytd: "Year to date",
  next_7d: "Next 7 days",
  next_30d: "Next 30 days",
};

/** First period found in a metric (ratio: numerator first), for the card caption. */
export function metricPeriod(m: KpiMetric): KpiPeriod | undefined {
  if (m.kind === "ratio") return metricPeriod(m.numerator) ?? metricPeriod(m.denominator);
  return m.where?.period;
}

// ── Formatting ───────────────────────────────────────────────────────────────

export function formatKpi(value: number | null, format: KpiFormat, currency: string, locale?: string): string {
  if (value === null || !Number.isFinite(value)) return "—";
  switch (format) {
    case "currency": {
      const compact = Math.abs(value) >= 10_000_000; // keeps big PKR/INR figures readable on a card
      return new Intl.NumberFormat(locale, {
        style: "currency", currency, notation: compact ? "compact" : "standard", minimumFractionDigits: 0, maximumFractionDigits: compact ? 1 : 0,
      }).format(value);
    }
    case "percent":
      return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(value);
    case "days":
      return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} d`;
    default:
      return new Intl.NumberFormat(locale, { maximumFractionDigits: Number.isInteger(value) ? 0 : 1 }).format(value);
  }
}
