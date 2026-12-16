import { describe, expect, it } from "vitest";
import { bookingRemindersSchema, defaultBookingReminders, leadTime, readBookingReminders } from "@/lib/booking-reminders";
import { buildIcs, foldLine, icsEscape } from "@/lib/ics";
import { NICHE_BLUEPRINTS } from "@/config/niches";
import { EVENT_DESCRIPTIONS } from "@/lib/webhook-events";
import { reminderEmail } from "@/server/services/booking-reminder.service";

describe("reminder config", () => {
  it("defaults off at 24 hours and reads stored settings defensively", () => {
    expect(defaultBookingReminders()).toEqual({ enabled: false, hoursBefore: 24, note: "" });
    expect(readBookingReminders(null)).toEqual(defaultBookingReminders());
    expect(readBookingReminders({ bookingReminders: { enabled: true, hoursBefore: 2 } })).toEqual({ enabled: true, hoursBefore: 2, note: "" });
    expect(readBookingReminders({ bookingReminders: { enabled: true, hoursBefore: 999 } })).toEqual(defaultBookingReminders());
  });
  it("bounds the lead time to 1 hour … 7 days", () => {
    expect(bookingRemindersSchema.safeParse({ hoursBefore: 0 }).success).toBe(false);
    expect(bookingRemindersSchema.safeParse({ hoursBefore: 169 }).success).toBe(false);
    expect(bookingRemindersSchema.parse({ hoursBefore: "48" }).hoursBefore).toBe(48);
  });
  it("words lead times", () => {
    expect([1, 2, 24, 48, 36].map(leadTime)).toEqual(["1 hour", "2 hours", "1 day", "2 days", "36 hours"]);
  });
  it("lists the reminder webhook event", () => {
    expect(EVENT_DESCRIPTIONS["appointment.reminder_due"]).toMatch(/WhatsApp/);
  });
});

describe("ics", () => {
  const start = new Date("2026-12-18T05:30:00Z");
  const ics = buildIcs({
    uid: "bk_1@nicheflow", start, end: new Date("2026-12-18T06:00:00Z"), stamp: new Date("2026-12-16T10:00:00Z"),
    summary: "Check-up — Smile Dental, Clinic; Ltd", description: "Line one\nManage: https://app.example.com/book/x/manage/" + "a".repeat(43),
    location: "Smile Dental", status: "TENTATIVE",
  });
  it("writes a valid single-event calendar in UTC with CRLF lines", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTART:20261218T053000Z\r\n");
    expect(ics).toContain("DTEND:20261218T060000Z\r\n");
    expect(ics).toContain("DTSTAMP:20261216T100000Z\r\n");
    expect(ics).toContain("STATUS:TENTATIVE");
    expect(ics).toContain("SUMMARY:Check-up — Smile Dental\\, Clinic\; Ltd");
  });
  it("escapes text and folds long lines at 75 octets", () => {
    expect(icsEscape("a,b;c\\d\ne")).toBe("a\\,b\;c\\\\d\\ne");
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("DESCRIPTION:Line one\\nManage: https://app.example.com/book/x/manage/" + "a".repeat(43));
    // Multi-byte characters are never split.
    const folded = foldLine("SUMMARY:" + "é".repeat(60));
    expect(folded.replace(/\r\n /g, "")).toBe("SUMMARY:" + "é".repeat(60));
  });
});

describe("reminder email", () => {
  const terms = NICHE_BLUEPRINTS.dental.terminology;
  const b = { title: "Check-up", startsAt: new Date("2026-12-18T05:30:00Z"), endsAt: new Date("2026-12-18T06:00:00Z"), status: "SCHEDULED" as const, resource: "Chair 1", entity: { name: "Zara <b>Khan</b>" } };
  const o = { workspace: "Smile Dental", timezone: "Asia/Karachi", terms, hoursBefore: 24, note: "Call to reschedule.", manageUrl: "https://app.example.com/book/s/manage/t" };
  it("asks unconfirmed clients to confirm and links the manage page", () => {
    const m = reminderEmail(b, o);
    expect(m.subject).toBe("Reminder: your appointment with Smile Dental — Dec 18, 2026, 10:30 AM");
    expect(m.text).toContain("in about 1 day");
    expect(m.text).toContain("Please confirm you can make it");
    expect(m.text).toContain("Call to reschedule.");
    expect(m.html).toContain("Confirm or cancel");
    expect(m.html).toContain('href="https://app.example.com/book/s/manage/t"');
    expect(m.html).toContain("Zara &lt;b&gt;Khan&lt;/b&gt;".split(" ")[0]);
    expect(m.html).not.toContain("<b>Khan");
  });
  it("only offers cancelling once confirmed", () => {
    const m = reminderEmail({ ...b, status: "CONFIRMED" }, { ...o, hoursBefore: 2, note: "" });
    expect(m.text).toContain("in about 2 hours");
    expect(m.text).not.toContain("Please confirm");
    expect(m.html).toContain("View or cancel");
  });
});
