/** AnalyticsService against a real DB: every DSL feature, timezone bucketing, isolation. Needs DATABASE_URL. */
import "dotenv/config";
import type { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { AnalyticsService } from "@/server/services/analytics.service";
import { TenantService } from "@/server/services/tenant.service";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `a${Date.now().toString(36)}`;
// 10:00 UTC = 15:00 in Karachi (UTC+5) on Tue 15 Dec 2026.
const NOW = new Date("2026-12-15T10:00:00Z");
const TZ = "Asia/Karachi";
const at = (iso: string) => new Date(iso);

run("AnalyticsService (db)", () => {
  let tenantId: string;
  let otherTenantId: string;
  let membershipId: string;
  const stage: Record<string, { id: string; pipelineId: string }> = {};

  const kpi = (key: string, metric: unknown, format = "number") => ({ key, label: key, metric: metric as Prisma.InputJsonValue, format });

  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    const dental = await TenantService.createWorkspace(u.id, { name: `dental ${suffix}`, nicheKey: "dental", demoData: false, timezone: TZ });
    const garage = await TenantService.createWorkspace(u.id, { name: `garage ${suffix}`, nicheKey: "garage", demoData: true });
    tenantId = dental.tenant.id;
    otherTenantId = garage.tenant.id;
    membershipId = dental.membership.id;
    for (const s of await prisma.pipelineStage.findMany({ where: { tenantId }, include: { pipeline: true } })) {
      stage[`${s.pipeline.key}/${s.key}`] = { id: s.id, pipelineId: s.pipelineId };
    }

    // Entities: recall dates relative to Karachi "today" = 2026-12-15
    const mkEntity = (name: string, customData: Record<string, unknown>, createdAt: Date, deletedAt: Date | null = null) =>
      prisma.entity.create({ data: { tenantId, name, customData: customData as Prisma.InputJsonValue, createdAt, deletedAt } });
    const e1 = await mkEntity("Overdue", { next_recall_date: "2026-12-14", insurance_provider: "Jubilee", visits: 3 }, at("2026-12-10T20:00:00Z")); // Karachi Dec 11
    await mkEntity("Today", { next_recall_date: "2026-12-15", insurance_provider: "None", visits: 5 }, at("2026-12-14T10:00:00Z"));
    await mkEntity("Soon", { next_recall_date: "2026-12-20", visits: "n/a" }, at("2026-11-01T10:00:00Z"));
    await mkEntity("No date", { allergies: ["Latex", "Penicillin"] }, at("2026-12-15T09:00:00Z"));
    await mkEntity("Deleted", { next_recall_date: "2026-12-01" }, at("2026-12-15T09:00:00Z"), NOW);

    const mkDeal = (key: string, value: number, extra: Partial<Prisma.DealUncheckedCreateInput> = {}) =>
      prisma.deal.create({
        data: { tenantId, entityId: e1.id, title: key, value, pipelineId: stage[key].pipelineId, stageId: stage[key].id, createdAt: at("2026-12-01T10:00:00Z"), ...extra },
      });
    await mkDeal("treatment/new_enquiry", 1000); // 10%
    await mkDeal("treatment/plan_accepted", 2000); // 70%
    await mkDeal("treatment/completed", 5000, { status: "WON", closedAt: at("2026-12-10T10:00:00Z") }); // this month
    await mkDeal("treatment/completed", 7000, { status: "WON", closedAt: at("2026-11-30T20:00:00Z") }); // = Dec 1 01:00 Karachi → MTD
    await mkDeal("treatment/completed", 9000, { status: "WON", closedAt: at("2026-11-30T18:00:00Z") }); // = Nov 30 23:00 Karachi → not MTD
    await mkDeal("treatment/declined", 300, { status: "LOST", closedAt: at("2026-12-05T10:00:00Z") });
    await mkDeal("recall/recall_due", 50); // other pipeline: excluded by stageKeys default-pipeline rule
    await mkDeal("treatment/plan_accepted", 99999, { deletedAt: NOW }); // soft-deleted

    await prisma.booking.createMany({
      data: [
        { tenantId, entityId: e1.id, title: "in 2d", startsAt: at("2026-12-17T10:00:00Z"), endsAt: at("2026-12-17T11:00:00Z") },
        { tenantId, entityId: e1.id, title: "in 2d cancelled", startsAt: at("2026-12-17T10:00:00Z"), endsAt: at("2026-12-17T11:00:00Z"), status: "CANCELLED" },
        { tenantId, entityId: e1.id, title: "in 9d", startsAt: at("2026-12-24T10:00:00Z"), endsAt: at("2026-12-24T11:00:00Z") },
        { tenantId, entityId: e1.id, title: "past", startsAt: at("2026-12-14T10:00:00Z"), endsAt: at("2026-12-14T11:00:00Z") },
      ],
    });
    await prisma.invoice.createMany({
      data: [
        { tenantId, entityId: e1.id, number: "INV-1", total: 1500, status: "PAID", issuedAt: at("2026-12-03T10:00:00Z") },
        { tenantId, entityId: e1.id, number: "INV-2", total: 500, status: "DRAFT", issuedAt: at("2026-12-04T10:00:00Z") },
        { tenantId, entityId: e1.id, number: "Q-1", kind: "QUOTE", total: 9999, issuedAt: at("2026-12-04T10:00:00Z") },
        { tenantId, entityId: e1.id, number: "INV-0", total: 700, status: "PAID", issuedAt: at("2026-11-20T10:00:00Z") },
      ],
    });
    await prisma.task.createMany({
      data: [
        { tenantId, title: "Overdue call", assigneeId: membershipId, entityId: e1.id, dueAt: at("2026-12-13T07:00:00Z") },
        { tenantId, title: "Due today", assigneeId: membershipId, dueAt: at("2026-12-15T07:00:00Z") },
        { tenantId, title: "Due in 3d", assigneeId: membershipId, dueAt: at("2026-12-18T07:00:00Z") },
        { tenantId, title: "Due in 30d", assigneeId: membershipId, dueAt: at("2027-01-14T07:00:00Z") },
        { tenantId, title: "Done", assigneeId: membershipId, dueAt: at("2026-12-14T07:00:00Z"), completedAt: NOW },
      ],
    });

    await prisma.kpiDefinition.deleteMany({ where: { tenantId } });
    await prisma.kpiDefinition.createMany({
      data: [
        kpi("entities", { kind: "count", source: "entity" }),
        kpi("recall_overdue", { kind: "count", source: "entity", where: { custom: [{ key: "next_recall_date", op: "overdue" }] } }),
        kpi("recall_rate", { kind: "ratio", numerator: { kind: "count", source: "entity", where: { custom: [{ key: "next_recall_date", op: "not_overdue" }] } }, denominator: { kind: "count", source: "entity" } }, "percent"),
        kpi("due_5d", { kind: "count", source: "entity", where: { custom: [{ key: "next_recall_date", op: "due_within_days", value: 5 }] } }),
        kpi("jubilee", { kind: "count", source: "entity", where: { custom: [{ key: "insurance_provider", op: "eq", value: "Jubilee" }] } }),
        kpi("not_jubilee", { kind: "count", source: "entity", where: { custom: [{ key: "insurance_provider", op: "neq", value: "Jubilee" }] } }),
        kpi("insured_in", { kind: "count", source: "entity", where: { custom: [{ key: "insurance_provider", op: "in", value: ["Jubilee", "None"] }] } }),
        kpi("latex", { kind: "count", source: "entity", where: { custom: [{ key: "allergies", op: "eq", value: "Latex" }] } }),
        kpi("has_insurance", { kind: "count", source: "entity", where: { custom: [{ key: "insurance_provider", op: "exists" }] } }),
        kpi("visits_gte_4", { kind: "count", source: "entity", where: { custom: [{ key: "visits", op: "gte", value: 4 }] } }),
        kpi("avg_visits", { kind: "avg", source: "entity", field: "custom.visits" }),
        kpi("new_7d", { kind: "count", source: "entity", where: { period: "7d" } }),
        kpi("open_deals", { kind: "count", source: "deal", where: { status: "open" } }),
        kpi("accepted", { kind: "count", source: "deal", where: { stageKeys: ["plan_accepted"] } }),
        kpi("open_treatment_value", { kind: "sum", source: "deal", field: "value", where: { status: "open", pipelineKey: "treatment" } }, "currency"),
        kpi("weighted", { kind: "sum", source: "deal", field: "weighted_value", where: { status: "open", pipelineKey: "treatment" } }, "currency"),
        kpi("won_mtd", { kind: "sum", source: "deal", field: "value", where: { status: "won", period: "mtd", periodField: "closedAt" } }, "currency"),
        kpi("avg_won", { kind: "avg", source: "deal", field: "value", where: { status: "won" } }, "currency"),
        kpi("win_rate", { kind: "ratio", numerator: { kind: "count", source: "deal", where: { status: "won" } }, denominator: { kind: "count", source: "deal", where: { stageKeys: ["completed", "declined"] } } }, "percent"),
        kpi("zero_ratio", { kind: "ratio", numerator: { kind: "count", source: "deal" }, denominator: { kind: "count", source: "deal", where: { stageKeys: ["nope"] } } }, "percent"),
        kpi("bookings_7d", { kind: "count", source: "booking", where: { period: "next_7d", bookingStatus: ["SCHEDULED", "CONFIRMED"] } }),
        kpi("billed_mtd", { kind: "sum", source: "invoice", field: "total", where: { invoiceKind: "INVOICE", period: "mtd", invoiceStatus: ["SENT", "PAID"] } }, "currency"),
        kpi("open_tasks", { kind: "count", source: "task", where: { completed: false } }),
        kpi("bad_json", { kind: "count", source: "users" }),
        kpi("bad_filter", { kind: "count", source: "entity", where: { status: "won" } }),
        kpi("bad_period_field", { kind: "count", source: "entity", where: { period: "7d", periodField: "closedAt" } }),
      ].map((k, position) => ({ ...k, tenantId, position })),
    });
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantId, otherTenantId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("evaluates every DSL feature, scoped to the tenant and its timezone", async () => {
    const results = await AnalyticsService.kpis({ tenantId, timezone: TZ }, NOW);
    const v = Object.fromEntries(results.map((r) => [r.key, r.value]));
    expect(v).toMatchObject({
      entities: 4, // soft-deleted excluded; other tenant's demo data excluded
      recall_overdue: 1,
      recall_rate: 0.5, // Today + Soon of 4
      due_5d: 2, // Dec 15 and Dec 20
      jubilee: 1,
      not_jubilee: 3, // includes entities without the field
      insured_in: 2,
      latex: 1, // eq matches inside a multiselect array
      has_insurance: 2,
      visits_gte_4: 1, // non-numeric "n/a" ignored
      avg_visits: 4,
      new_7d: 3, // Dec 10 20:00Z, Dec 14, Dec 15 (Nov 1 is older)
      open_deals: 3, // incl. the recall pipeline deal; soft-deleted excluded
      accepted: 1, // default pipeline only, soft-deleted excluded
      open_treatment_value: 3000,
      weighted: 1000 * 0.1 + 2000 * 0.7,
      won_mtd: 12000, // 5000 + 7000 (Dec 1 01:00 Karachi); 9000 closed Nov 30 Karachi time
      avg_won: 7000,
      win_rate: 3 / 4,
      zero_ratio: null,
      bookings_7d: 1,
      billed_mtd: 1500,
      open_tasks: 4,
    });
    expect(v.weighted).toBeCloseTo(1500);
    const errors = Object.fromEntries(results.filter((r) => r.error).map((r) => [r.key, r.error]));
    expect(Object.keys(errors).sort()).toEqual(["bad_filter", "bad_json", "bad_period_field"]);
    expect(errors.bad_filter).toMatch(/only applies to deals/);
    expect(results.find((r) => r.key === "won_mtd")?.caption).toBe("Month to date");
  });

  it("builds the dashboard: stage breakdown and a 30-day trend bucketed in local days", async () => {
    const d = await AnalyticsService.dashboard({ tenantId, timezone: TZ }, NOW);
    expect(d.today).toBe("2026-12-15");
    expect(d.pipeline?.key).toBe("treatment");
    const plan = d.pipeline?.stages.find((s) => s.key === "plan_accepted");
    expect(plan).toMatchObject({ count: 1, value: 2000 });
    expect(plan?.weighted).toBeCloseTo(1400);
    expect(d.trend).toHaveLength(30);
    expect(d.trend[0].day).toBe("2026-11-16");
    expect(d.trend[29].day).toBe("2026-12-15");
    const day = (iso: string) => d.trend.find((p) => p.day === iso);
    expect(day("2026-12-11")?.entities).toBe(1); // created Dec 10 20:00 UTC = Dec 11 in Karachi
    expect(day("2026-12-10")?.entities).toBe(0);
    expect(day("2026-12-01")).toMatchObject({ deals: 7, won: 7000 }); // 7 live deals created Dec 1; 7000 won at 01:00 Dec 1 Karachi
    expect(day("2026-12-10")?.won).toBe(5000);
    expect(d.trend.reduce((s, p) => s + p.won, 0)).toBe(21000); // Nov 30 (Karachi) 9000 is still inside the 30-day window
  });

  it("lists my open tasks due within a week, classified in the tenant's timezone", async () => {
    const tasks = await AnalyticsService.myTasks({ tenantId, timezone: TZ, membershipId }, NOW);
    expect(tasks.map((t) => [t.title, t.when])).toEqual([
      ["Overdue call", "overdue"],
      ["Due today", "today"],
      ["Due in 3d", "soon"],
    ]);
    expect(tasks[0].entity?.name).toBe("Overdue");
  });

  it("reports onboarding checklist progress from real actions only", async () => {
    expect(await AnalyticsService.checklist({ tenantId, timezone: TZ })).toEqual({ record: false, move: false, field: false, webhook: false });
  });
});

run("Blueprint KPIs on demo data (db)", () => {
  const ids: string[] = [];
  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { email: `k@${suffix}.test` } });
    await prisma.$disconnect();
  });

  it("every niche's shipped KPIs evaluate without errors", async () => {
    const { NICHE_KEYS } = await import("@/types/blueprint");
    const u = await prisma.user.create({ data: { email: `k@${suffix}.test` } });
    for (const nicheKey of NICHE_KEYS) {
      const { tenant } = await TenantService.createWorkspace(u.id, { name: `${nicheKey} k${suffix}`, nicheKey, demoData: true });
      ids.push(tenant.id);
      const results = await AnalyticsService.kpis({ tenantId: tenant.id, timezone: "UTC" });
      expect(results.length, nicheKey).toBeGreaterThanOrEqual(4);
      for (const r of results) {
        expect(r.error, `${nicheKey}.${r.key}`).toBeNull();
        expect(r.value === null || Number.isFinite(r.value), `${nicheKey}.${r.key}`).toBe(true);
      }
      // Demo data should make most cards non-zero — a dashboard of zeros would hint at a broken filter.
      expect(results.filter((r) => (r.value ?? 0) > 0).length, nicheKey).toBeGreaterThanOrEqual(2);
    }
  }, 60_000);
});
