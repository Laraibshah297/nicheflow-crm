import { describe, expect, it } from "vitest";
import { hourWindow, layoutDay } from "@/lib/calendar-layout";
import { localParts, weekStart, zonedToUtc } from "@/lib/time";

describe("layoutDay", () => {
  it("keeps non-overlapping events full width", () => {
    const m = layoutDay([{ id: "a", start: 540, end: 600 }, { id: "b", start: 600, end: 660 }]);
    expect(m.get("a")).toEqual({ id: "a", lane: 0, lanes: 1 });
    expect(m.get("b")).toEqual({ id: "b", lane: 0, lanes: 1 });
  });
  it("splits overlapping chains into lanes and reuses freed lanes", () => {
    const m = layoutDay([
      { id: "a", start: 540, end: 660 },
      { id: "b", start: 570, end: 600 },
      { id: "c", start: 600, end: 630 }, // b's lane is free again
      { id: "d", start: 700, end: 720 },
    ]);
    expect([m.get("a")?.lane, m.get("b")?.lane, m.get("c")?.lane]).toEqual([0, 1, 1]);
    expect(m.get("a")?.lanes).toBe(2);
    expect(m.get("d")).toEqual({ id: "d", lane: 0, lanes: 1 });
  });
  it("hour window stretches to fit", () => {
    expect(hourWindow([])).toEqual({ from: 8, to: 18 });
    expect(hourWindow([{ start: 7 * 60 + 30, end: 20 * 60 + 15 }])).toEqual({ from: 7, to: 21 });
  });
});

describe("time helpers", () => {
  it("converts wall-clock to UTC across zones and DST", () => {
    expect(zonedToUtc("2026-12-16", "10:00", "Asia/Karachi").toISOString()).toBe("2026-12-16T05:00:00.000Z");
    expect(zonedToUtc("2026-07-01", "10:00", "America/New_York").toISOString()).toBe("2026-07-01T14:00:00.000Z");
    expect(zonedToUtc("2026-01-01", "10:00", "America/New_York").toISOString()).toBe("2026-01-01T15:00:00.000Z");
    // 02:30 doesn't exist on the spring-forward day; it lands an hour later, never a day off.
    expect(localParts(zonedToUtc("2026-03-08", "02:30", "America/New_York"), "America/New_York").date).toBe("2026-03-08");
  });
  it("reads local parts and week start", () => {
    expect(localParts(new Date("2026-12-16T20:30:00Z"), "Asia/Karachi")).toMatchObject({ date: "2026-12-17", time: "01:30", minutes: 90, weekday: 3 });
    expect(weekStart("2026-12-16")).toBe("2026-12-14");
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
  });
});
