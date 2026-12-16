import { describe, expect, it } from "vitest";
import { getBlueprint } from "@/config/niches";
import { dealMappingProblems, guessDealMapping, mapDealRow, matchStage } from "@/lib/deal-import";
import { buildDigest, digestPeriod, digestWindows, type DigestData } from "@/lib/digest";
import type { ImportField } from "@/lib/import";

const words = { deal: "Job Card", entity: "Vehicle" };
const fields: ImportField[] = [
  { key: "mileage", label: "Mileage", type: "number", options: [], required: false },
  { key: "service_type", label: "Service Type", type: "select", options: ["Oil change", "Brakes"], required: false },
];

describe("deal import mapping", () => {
  it("guesses columns, including the workspace's own words", () => {
    const m = guessDealMapping(
      ["Job Card", "Amount", "Status", "Customer", "Email", "Phone", "Close date", "Mileage", "Notes"],
      fields,
      { deal: ["Job Card", "Job Cards"], entity: ["Vehicle", "Vehicles"] },
    );
    expect(m).toEqual(["title", "value", "stage", "record_name", "record_email", "record_phone", "expected_close", "custom.mileage", ""]);
    expect(guessDealMapping(["Vehicle name", "Vehicle email"], [], { deal: [], entity: ["Vehicle"] })).toEqual(["record_name", "record_email"]);
  });

  it("needs a way to find the record and a title", () => {
    expect(dealMappingProblems(["title", "value"], fields, words)).toEqual(["Choose the column that says which vehicle each job card belongs to (name, email or phone)."]);
    expect(dealMappingProblems(["record_email"], fields, words)).toEqual(["Choose the column that holds the job card title."]);
    expect(dealMappingProblems(["record_name"], fields, words)).toEqual([]);
    expect(dealMappingProblems(["record_name", "value", "value"], fields, words)).toEqual(["Two columns are mapped to Value (amount)."]);
  });

  it("maps a row: title falls back to the record name, numbers and dates are parsed", () => {
    const mapping = ["record_name", "value", "expected_close", "custom.service_type", "custom.mileage"] as const;
    const r = mapDealRow(["Corolla 2019", "PKR 12,500.50", "31/01/2027", "brakes", "84 000"], [...mapping], fields, "dmy");
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ title: "Corolla 2019", value: 12500.5, expectedClose: "2027-01-31", customData: { service_type: "Brakes", mileage: 84000 } });
    const bad = mapDealRow(["", "-5", "soon", "tyres", ""], [...mapping], fields, "dmy");
    expect(bad.errors).toEqual(['Title is missing', "Value can't be negative", 'Expected close date: "soon" is not a date', 'Service Type: "tyres" isn\'t one of the options', "No name, email or phone to find the record by"]);
  });

  it("matches stages by name or key, defaulting to the first", () => {
    const stages = [{ key: "new", name: "New lead" }, { key: "quoted", name: "Quote sent" }];
    expect(matchStage(stages, "")?.key).toBe("new");
    expect(matchStage(stages, "quote SENT")?.key).toBe("quoted");
    expect(matchStage(stages, "Quoted")?.key).toBe("quoted");
    expect(matchStage(stages, "won")).toBeNull();
  });
});

describe("digest periods", () => {
  const tz = "Asia/Karachi"; // UTC+5, no DST
  it("daily from 07:00 local; weekly only on Mondays", () => {
    // 2027-01-04 is a Monday. 01:59 UTC = 06:59 local.
    expect(digestPeriod("daily", new Date("2027-01-04T01:59:00Z"), tz)).toBeNull();
    expect(digestPeriod("daily", new Date("2027-01-04T02:00:00Z"), tz)).toMatchObject({ key: "d:2027-01-04", first: "2027-01-04", last: "2027-01-04", prevFrom: "2027-01-03", prevTo: "2027-01-04" });
    expect(digestPeriod("weekly", new Date("2027-01-04T03:00:00Z"), tz)).toMatchObject({ key: "w:2027-01-04", last: "2027-01-10", prevFrom: "2026-12-28" });
    expect(digestPeriod("weekly", new Date("2027-01-05T03:00:00Z"), tz)).toBeNull();
    // After noon local a missed morning is skipped (07:00 UTC = 12:00 local), unless forced.
    expect(digestPeriod("daily", new Date("2027-01-04T07:00:00Z"), tz)).toBeNull();
    expect(digestPeriod("daily", new Date("2027-01-04T07:00:00Z"), tz, true)?.key).toBe("d:2027-01-04");
    expect(digestPeriod("weekly", new Date("2027-01-05T03:00:00Z"), tz, true)?.first).toBe("2027-01-05");
    expect(digestPeriod("off", new Date("2027-01-04T03:00:00Z"), tz, true)).toBeNull();
  });

  it("windows are local midnights in UTC", () => {
    const p = digestPeriod("daily", new Date("2027-01-04T03:00:00Z"), tz);
    if (!p) throw new Error("expected a period");
    const w = digestWindows(p, tz);
    expect(w.agendaFrom.toISOString()).toBe("2027-01-03T19:00:00.000Z");
    expect(w.agendaTo.toISOString()).toBe("2027-01-04T19:00:00.000Z");
    expect(w.prevFrom.toISOString()).toBe("2027-01-02T19:00:00.000Z");
  });
});

describe("notification labels", () => {
  it("use a / an correctly", async () => {
    const { notificationLabel } = await import("@/lib/notifications");
    const t = getBlueprint("dental").terminology;
    expect(notificationLabel("booking.assigned", t)).toBe("An appointment is assigned to me");
    expect(notificationLabel("quote.responded", t)).toBe("A client accepts or declines an estimate on my patients");
    expect(notificationLabel("entity.assigned", t)).toBe("A patient is assigned to me");
  });
});

describe("digest email", () => {
  const terms = getBlueprint("dental").terminology;
  const tenant = { name: "Smile <Dental>", slug: "smile", timezone: "Asia/Karachi", currency: "PKR" };
  const now = new Date("2027-01-04T03:00:00Z"); // Mon 08:00 local
  const period = digestPeriod("daily", now, tenant.timezone);
  if (!period) throw new Error("expected a period");
  const empty: DigestData = { tasks: [], bookings: [], unread: 0, workspace: null };

  it("is empty with nothing to say", () => {
    const zero = { newEntities: 0, newDeals: { count: 0, value: 0 }, won: { count: 0, value: 0 }, lost: 0, paid: { count: 0, total: 0 }, overdue: { count: 0, total: 0 } };
    expect(buildDigest({ data: { ...empty, workspace: zero }, period, tenant, terms, recipientName: null, now }).empty).toBe(true);
  });

  it("says what's in it when nothing is due", () => {
    const one = { newEntities: 1, newDeals: { count: 0, value: 0 }, won: { count: 0, value: 0 }, lost: 0, paid: { count: 0, total: 0 }, overdue: { count: 0, total: 0 } };
    expect(buildDigest({ data: { ...empty, workspace: one }, period, tenant, terms, recipientName: null, now }).content.subject).toBe("Today at Smile <Dental>: yesterday in numbers");
    expect(buildDigest({ data: { ...empty, unread: 1 }, period, tenant, terms, recipientName: null, now }).content.subject).toBe("Today at Smile <Dental>: 1 unread notification");
  });

  it("lists overdue first, then today's tasks and bookings in time order; escapes everything", () => {
    const d = buildDigest({
      data: {
        tasks: [
          { title: "Call <back>", dueAt: new Date("2027-01-04T12:00:00Z"), dueAllDay: true, entityName: "Ali" },
          { title: "Send x-rays", dueAt: new Date("2027-01-01T12:00:00Z"), dueAllDay: true, entityName: null },
          { title: "Next week", dueAt: new Date("2027-01-09T12:00:00Z"), dueAllDay: true, entityName: null },
        ],
        bookings: [{ title: "Cleaning", startsAt: new Date("2027-01-04T05:30:00Z"), resource: "Chair 1", entityName: "Sara" }],
        unread: 2,
        workspace: { newEntities: 3, newDeals: { count: 1, value: 50000 }, won: { count: 0, value: 0 }, lost: 1, paid: { count: 0, total: 0 }, overdue: { count: 0, total: 0 } },
      },
      period, tenant, terms, recipientName: "Dental Clinic Admin", now,
    });
    expect(d.empty).toBe(false);
    expect(d.counts).toEqual({ overdue: 1, due: 1, bookings: 1 });
    const text = d.content.text;
    expect(d.content.subject).toBe("Today at Smile <Dental>: 1 overdue, 1 task due today, 1 appointment");
    expect(text).toContain("Good morning, Dental");
    expect(text.indexOf("Overdue · Jan 1")).toBeLessThan(text.indexOf("10:30 | Appointment: Cleaning — Sara (Chair 1)"));
    expect(text.indexOf("10:30 | Appointment")).toBeLessThan(text.indexOf("Today | Task: Call <back> — Ali"));
    expect(text).not.toContain("Next week");
    expect(text).toContain("New patients: 3");
    expect(text).toContain("Lost: 1");
    expect(text).toContain("2 unread notifications");
    expect(d.content.html).toContain("Call &lt;back&gt;");
    expect(d.content.html).not.toContain("<back>");
  });
});
