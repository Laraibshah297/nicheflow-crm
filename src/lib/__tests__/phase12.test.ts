import { describe, expect, it } from "vitest";
import {
  bookableDates,
  bookingPageSchema,
  computeSlots,
  defaultBookingPage,
  publicBookingSchema,
  readBookingPage,
  serviceIdFrom,
  type BookingPageConfig,
  type BookingServiceConfig,
} from "@/lib/booking-page";
import { NOTIFICATION_TYPES, notificationLabel } from "@/lib/notifications";
import { NICHE_BLUEPRINTS } from "@/config/niches";

const TZ = "Asia/Karachi"; // UTC+5, no DST
// Monday 2026-12-14, 08:00 local.
const NOW = new Date("2026-12-14T03:00:00Z");
const svc = (o: Partial<BookingServiceConfig> = {}): BookingServiceConfig => ({
  id: "check-up", name: "Check-up", durationMinutes: 30, description: "", price: null, resource: null, memberIds: [], ...o,
});
const page = (o: Partial<BookingPageConfig> = {}): BookingPageConfig => ({ ...defaultBookingPage(), enabled: true, services: [svc()], minNoticeHours: 0, ...o });
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:00`);
const block = (from: string, to: string, o: { resource?: string; assigneeId?: string; date?: string } = {}) => ({
  from: at(o.date ?? "2026-12-14", from), to: at(o.date ?? "2026-12-14", to), resource: o.resource ?? null, assigneeId: o.assigneeId ?? null,
});
const times = (s: { time: string }[]) => s.map((x) => x.time);

describe("booking page config", () => {
  it("defaults to Mon–Fri 09–17 and stays off", () => {
    const d = defaultBookingPage();
    expect(d.enabled).toBe(false);
    expect(d.hours.map((h) => h.open)).toEqual([true, true, true, true, true, false, false]);
    expect(bookingPageSchema.safeParse(d).success).toBe(true);
  });

  it("refuses to turn on without services or open days, and rejects bad hours and duplicate ids", () => {
    const on = { ...defaultBookingPage(), enabled: true };
    expect(bookingPageSchema.safeParse(on).error?.issues.map((i) => i.path.join("."))).toContain("services");
    const closed = { ...on, services: [svc()], hours: on.hours.map((h) => ({ ...h, open: false })) };
    expect(bookingPageSchema.safeParse(closed).error?.issues.map((i) => i.path.join("."))).toContain("hours");
    const backwards = { ...on, services: [svc()], hours: on.hours.map((h, i) => (i === 0 ? { ...h, start: "17:00", end: "09:00" } : h)) };
    expect(bookingPageSchema.safeParse(backwards).error?.issues[0].path).toEqual(["hours", 0, "end"]);
    const dup = { ...on, services: [svc(), svc()] };
    expect(bookingPageSchema.safeParse(dup).error?.issues[0].message).toMatch(/share an id/);
    expect(bookingPageSchema.safeParse({ ...on, services: [svc({ durationMinutes: 32 })] }).success).toBe(false);
  });

  it("reads stored settings defensively", () => {
    expect(readBookingPage(null)).toEqual(defaultBookingPage());
    expect(readBookingPage({ bookingPage: { enabled: true, hours: "nope" } }).enabled).toBe(false);
    expect(readBookingPage({ bookingPage: page() }).services[0].id).toBe("check-up");
  });

  it("makes url-safe unique service ids", () => {
    expect(serviceIdFrom("Scale & Polish", [])).toBe("scale-polish");
    expect(serviceIdFrom("Check-up", ["check-up", "check-up-2"])).toBe("check-up-3");
    expect(serviceIdFrom("!!!", [])).toBe("service");
  });

  it("validates what clients submit", () => {
    const ok = publicBookingSchema.parse({ serviceId: "check-up", date: "2026-12-15", time: "09:30", name: " Ayesha Khan ", email: "AYESHA@Example.com", phone: "+92 300 1234567" });
    expect(ok).toMatchObject({ name: "Ayesha Khan", email: "ayesha@example.com", note: "", website: "" });
    expect(publicBookingSchema.safeParse({ ...ok, phone: "call me" }).success).toBe(false);
    expect(publicBookingSchema.safeParse({ ...ok, time: "9:30" }).success).toBe(false);
  });

  it("labels the new notification type", () => {
    expect(NOTIFICATION_TYPES).toContain("booking.requested");
    expect(notificationLabel("booking.requested", NICHE_BLUEPRINTS.dental.terminology)).toBe("Someone books or cancels an appointment on the public booking page");
  });
});

describe("bookableDates", () => {
  it("lists open days from today up to maxDaysAhead", () => {
    const d = bookableDates(page({ maxDaysAhead: 7 }), TZ, NOW);
    expect(d).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21"]);
  });
  it("uses the workspace's date, not UTC's", () => {
    // 20:00Z Sunday = 01:00 Monday in Karachi.
    expect(bookableDates(page({ maxDaysAhead: 0 }), TZ, new Date("2026-12-13T20:00:00Z"))).toEqual(["2026-12-14"]);
  });
});

describe("computeSlots", () => {
  const base = { page: page(), service: svc(), date: "2026-12-15", tz: TZ, now: NOW, busy: [] };

  it("fills opening hours at the slot step, ending in time", () => {
    const s = computeSlots(base);
    expect(s[0]).toMatchObject({ time: "09:00", assigneeId: null });
    expect(s[0].startsAt.toISOString()).toBe("2026-12-15T04:00:00.000Z");
    expect(s.at(-1)?.time).toBe("16:30");
    expect(s).toHaveLength(16);
    expect(times(computeSlots({ ...base, service: svc({ durationMinutes: 60 }), page: page({ slotStepMinutes: 60 }) })).at(-1)).toBe("16:00");
  });

  it("respects minimum notice, closed days and the booking horizon", () => {
    const today = computeSlots({ ...base, date: "2026-12-14", page: page({ minNoticeHours: 3 }) }); // now 08:00 → from 11:00
    expect(today[0].time).toBe("11:00");
    expect(computeSlots({ ...base, date: "2026-12-19" })).toEqual([]); // Saturday
    expect(computeSlots({ ...base, date: "2027-02-01" })).toEqual([]); // beyond 30 days
    expect(computeSlots({ ...base, date: "2026-12-13" })).toEqual([]); // past
  });

  it("blocks a busy resource (with buffer) but ignores other resources", () => {
    const service = svc({ resource: "Chair 1" });
    const busy = [block("10:00", "11:00", { resource: "Chair 1", date: "2026-12-15" }), block("12:00", "13:00", { resource: "Chair 2", date: "2026-12-15" })];
    const s = times(computeSlots({ ...base, service, busy }));
    expect(s).not.toContain("10:00");
    expect(s).not.toContain("10:30");
    expect(s).toContain("09:30");
    expect(s).toContain("11:00");
    expect(s).toContain("12:00");
    const buffered = times(computeSlots({ ...base, service, busy, page: page({ bufferMinutes: 15 }) }));
    expect(buffered).toContain("09:00");
    expect(buffered).not.toContain("09:30"); // ends 10:00: inside the 15-minute gap
    expect(buffered).not.toContain("11:00");
    expect(buffered).toContain("11:30");
  });

  it("picks the least-busy free member, and drops a slot when none is free", () => {
    const service = svc({ memberIds: ["m1", "m2"] });
    const d = "2026-12-15";
    const busy = [block("09:00", "09:30", { assigneeId: "m1", date: d }), block("15:00", "16:00", { assigneeId: "m1", date: d }), block("09:00", "10:00", { assigneeId: "m2", date: d })];
    const s = computeSlots({ ...base, service, busy });
    expect(s.find((x) => x.time === "09:00")).toBeUndefined(); // both busy
    expect(s.find((x) => x.time === "09:30")?.assigneeId).toBe("m1"); // m2 still busy
    expect(s.find((x) => x.time === "11:00")?.assigneeId).toBe("m2"); // m2 has fewer bookings that day
    expect(s.find((x) => x.time === "15:00")?.assigneeId).toBe("m2");
  });

  it("treats any booking as busy when a service has neither resource nor members", () => {
    const busy = [block("10:00", "10:30", { resource: "Chair 3", date: "2026-12-15" })];
    expect(times(computeSlots({ ...base, busy }))).not.toContain("10:00");
    expect(times(computeSlots({ ...base, busy, service: svc({ resource: "Chair 1" }) }))).toContain("10:00");
  });

  it("never offers the same instant twice across a DST change", () => {
    const london = page({ hours: defaultBookingPage().hours.map(() => ({ open: true, start: "00:00", end: "04:00" })), maxDaysAhead: 90 });
    const s = computeSlots({ page: london, service: svc(), date: "2027-03-28", tz: "Europe/London", now: new Date("2027-03-01T00:00:00Z"), busy: [] });
    const instants = s.map((x) => x.startsAt.getTime());
    expect(new Set(instants).size).toBe(instants.length);
    expect(s.length).toBeGreaterThan(0);
  });
});
