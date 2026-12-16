import { describe, expect, it } from "vitest";
import { NICHE_BLUEPRINTS } from "@/config/niches";
import { addDaysIso, formatKpi, kpiMetricSchema, metricPeriod, periodRange, todayIn, zonedMidnight } from "../kpi";

describe("kpiMetricSchema", () => {
  it("accepts every KPI shipped in the blueprints", () => {
    for (const bp of Object.values(NICHE_BLUEPRINTS)) {
      for (const k of bp.kpis) {
        const r = kpiMetricSchema.safeParse(k.metric);
        expect(r.success, `${bp.key}.${k.key}: ${r.success ? "" : r.error.message}`).toBe(true);
      }
    }
  });

  it("rejects malformed or unsafe definitions", () => {
    const bad = [
      { kind: "count", source: "users" },
      { kind: "sum", source: "invoice", field: "weighted_value" },
      { kind: "sum", source: "entity", field: "value" },
      { kind: "sum", source: "deal", field: "custom.x'; drop table deals; --" },
      { kind: "count", source: "deal", where: { custom: [{ key: "Bad Key", op: "eq", value: 1 }] } },
      { kind: "count", source: "deal", where: { period: "forever" } },
      { kind: "count", source: "deal", where: { sql: "1=1" } },
      { kind: "ratio", numerator: { kind: "count", source: "deal" } },
    ];
    for (const m of bad) expect(kpiMetricSchema.safeParse(m).success, JSON.stringify(m)).toBe(false);
  });

  it("finds the period to caption a card with", () => {
    expect(metricPeriod({ kind: "ratio", numerator: { kind: "count", source: "deal" }, denominator: { kind: "count", source: "deal", where: { period: "90d" } } })).toBe("90d");
    expect(metricPeriod({ kind: "count", source: "entity" })).toBeUndefined();
  });
});

describe("time in the workspace timezone", () => {
  // 20:00 UTC on Dec 15 is already 01:00 on Dec 16 in Karachi (UTC+5).
  const now = new Date("2026-12-15T20:00:00Z");

  it("computes today in the tenant's zone", () => {
    expect(todayIn("Asia/Karachi", now)).toBe("2026-12-16");
    expect(todayIn("UTC", now)).toBe("2026-12-15");
    expect(todayIn("Not/AZone", now)).toBe("2026-12-15"); // falls back to UTC
  });

  it("starts month/year to date at local midnight", () => {
    expect(periodRange("mtd", "Asia/Karachi", now).from.toISOString()).toBe("2026-11-30T19:00:00.000Z");
    expect(periodRange("ytd", "UTC", now).from.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(periodRange("mtd", "UTC", now).to).toBe(now);
  });

  it("handles rolling and forward-looking windows", () => {
    expect(periodRange("30d", "UTC", now).from.toISOString()).toBe("2026-11-15T20:00:00.000Z");
    expect(periodRange("next_7d", "UTC", now)).toEqual({ from: now, to: new Date("2026-12-22T20:00:00Z") });
    expect(periodRange("next_30d", "UTC", now).to.toISOString()).toBe("2027-01-14T20:00:00.000Z");
  });

  it("is DST-safe", () => {
    expect(zonedMidnight(2026, 3, 8, "America/New_York").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(zonedMidnight(2026, 3, 9, "America/New_York").toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(zonedMidnight(2026, 11, 1, "America/New_York").toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });

  it("adds days to ISO dates across month/year ends", () => {
    expect(addDaysIso("2026-12-25", 7)).toBe("2027-01-01");
    expect(addDaysIso("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("formatKpi", () => {
  it("formats by KPI format", () => {
    expect(formatKpi(null, "number", "PKR")).toBe("—");
    expect(formatKpi(0.456, "percent", "USD", "en-US")).toBe("46%");
    expect(formatKpi(1234, "number", "USD", "en-US")).toBe("1,234");
    expect(formatKpi(2.25, "days", "USD", "en-US")).toBe("2.3 d");
    expect(formatKpi(180000, "currency", "USD", "en-US")).toBe("$180,000");
    expect(formatKpi(25_000_000, "currency", "USD", "en-US")).toBe("$25M");
  });
});
