/** DealService against a real DB: board, moves, positions, tenancy, events, quick-add. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `d${Date.now().toString(36)}`;

run("DealService (db)", () => {
  let dental: ServiceContext;
  let garage: ServiceContext;
  let staff: ServiceContext;
  const stage: Record<string, string> = {};
  let entityId: string;

  const column = async (stageKey: string) =>
    (await prisma.deal.findMany({ where: { tenantId: dental.tenantId, stageId: stage[stageKey], deletedAt: null }, orderBy: { position: "asc" } })).map((d) => d.title);
  const newDeal = (title: string, stageKey = "new_enquiry") =>
    DealService.create(dental, { title, entityId, stageId: stage[stageKey], value: 1000, customData: { treatment_type: "Filling" } });

  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test` } });
    const mk = async (nicheKey: "dental" | "garage", demoData: boolean) => {
      const { tenant, membership } = await TenantService.createWorkspace(u.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData });
      return { tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER" as const };
    };
    dental = await mk("dental", false);
    garage = await mk("garage", true);
    const sm = await prisma.membership.create({ data: { tenantId: dental.tenantId, userId: s.id, role: "STAFF" } });
    staff = { ...dental, membershipId: sm.id, role: "STAFF" };
    for (const st of await prisma.pipelineStage.findMany({ where: { tenantId: dental.tenantId } })) {
      stage[st.key] = st.id;
    }
    entityId = (await EntityService.create(dental, { name: "Board Patient", phone: "+92 321 5550000", customData: {} })).id;
    await prisma.webhookEndpoint.create({
      data: { tenantId: dental.tenantId, url: "https://example.test/hook", events: ["deal.created", "stage.changed", "deal.won", "deal.lost"], secretEnc: "x" },
    });
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: [dental.tenantId, garage.tenantId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("creates deals at the bottom of their column, validates custom fields and emits deal.created", async () => {
    const a = await newDeal("A");
    const b = await newDeal("B");
    expect(b.position).toBeGreaterThan(a.position);
    expect(await column("new_enquiry")).toEqual(["A", "B"]);
    await expect(DealService.create(dental, { title: "No type", entityId, stageId: stage.new_enquiry, value: 1, customData: {} })).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ["customData", "treatment_type"] })],
    });
    const evt = await prisma.webhookDelivery.findFirstOrThrow({ where: { tenantId: dental.tenantId, event: "deal.created" }, orderBy: { createdAt: "asc" } });
    expect(evt.payload).toMatchObject({ data: { deal: { title: "A", value: "1000" }, entity: { name: "Board Patient" }, stage: { key: "new_enquiry" } } });
  });

  it("reorders within a column without a stage change", async () => {
    const c = await newDeal("C");
    const [a] = await prisma.deal.findMany({ where: { tenantId: dental.tenantId, title: "A" } });
    const r = await DealService.move(dental, { dealId: c.id, toStageId: stage.new_enquiry, beforeId: null, afterId: a.id });
    expect(r.stageChanged).toBe(false);
    expect(await column("new_enquiry")).toEqual(["C", "A", "B"]);
    expect(await prisma.activity.count({ where: { dealId: c.id, type: "STAGE_CHANGE" } })).toBe(0);
  });

  it("moves between stages: activity, audit, stage.changed, and won/lost status with closedAt", async () => {
    const [a] = await prisma.deal.findMany({ where: { tenantId: dental.tenantId, title: "A" } });
    const moved = await DealService.move(dental, { dealId: a.id, toStageId: stage.plan_accepted, beforeId: null, afterId: null });
    expect(moved.stageChanged).toBe(true);
    expect(await prisma.activity.findFirst({ where: { dealId: a.id, type: "STAGE_CHANGE" } })).toMatchObject({ body: "Moved from New Enquiry to Plan Accepted", entityId });
    expect(await prisma.auditLog.findFirst({ where: { resourceId: a.id, action: "stage_change" } })).toMatchObject({ changes: { stage: ["new_enquiry", "plan_accepted"] } });
    const changed = await prisma.webhookDelivery.findFirstOrThrow({ where: { tenantId: dental.tenantId, event: "stage.changed" } });
    expect(changed.payload).toMatchObject({ data: { fromStage: { key: "new_enquiry" }, toStage: { key: "plan_accepted" }, movedBy: { membershipId: dental.membershipId } } });

    const won = await DealService.move(dental, { dealId: a.id, toStageId: stage.completed, beforeId: null, afterId: null });
    expect(won.deal).toMatchObject({ status: "WON" });
    expect(won.deal.closedAt).toBeInstanceOf(Date);
    expect(await prisma.webhookDelivery.count({ where: { tenantId: dental.tenantId, event: "deal.won" } })).toBe(1);

    const reopened = await DealService.move(dental, { dealId: a.id, toStageId: stage.in_treatment, beforeId: null, afterId: null });
    expect(reopened.deal).toMatchObject({ status: "OPEN", closedAt: null });

    const lost = await DealService.move(dental, { dealId: a.id, toStageId: stage.declined, beforeId: null, afterId: null });
    expect(lost.deal.status).toBe("LOST");
    expect(await prisma.webhookDelivery.count({ where: { tenantId: dental.tenantId, event: "deal.lost" } })).toBe(1);
  });

  it("rejects moves to another pipeline, another tenant's stage, or another tenant's deal", async () => {
    const [b] = await prisma.deal.findMany({ where: { tenantId: dental.tenantId, title: "B" } });
    await expect(DealService.move(dental, { dealId: b.id, toStageId: stage.recall_due, beforeId: null, afterId: null })).rejects.toMatchObject({ code: "VALIDATION" });
    const garageStage = await prisma.pipelineStage.findFirstOrThrow({ where: { tenantId: garage.tenantId } });
    await expect(DealService.move(dental, { dealId: b.id, toStageId: garageStage.id, beforeId: null, afterId: null })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(DealService.move(garage, { dealId: b.id, toStageId: garageStage.id, beforeId: null, afterId: null })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await DealService.detail(garage, b.id)).toBeNull();
    expect((await prisma.deal.findUniqueOrThrow({ where: { id: b.id } })).stageId).toBe(stage.new_enquiry);
  });

  it("re-spaces a column when positions run out of room, keeping order", async () => {
    await prisma.deal.updateMany({ where: { tenantId: dental.tenantId, stageId: stage.new_enquiry }, data: { position: 1 } });
    const deals = await prisma.deal.findMany({ where: { tenantId: dental.tenantId, stageId: stage.new_enquiry }, orderBy: { createdAt: "asc" } });
    await prisma.deal.update({ where: { id: deals[0].id }, data: { position: 1 } });
    await prisma.deal.update({ where: { id: deals[1].id }, data: { position: 1 + 1e-9 } });
    const d = await newDeal("D", "consultation_booked");
    await DealService.move(dental, { dealId: d.id, toStageId: stage.new_enquiry, beforeId: deals[0].id, afterId: deals[1].id });
    const titles = await column("new_enquiry");
    expect(titles.indexOf("D")).toBe(titles.indexOf(deals[0].title) + 1);
    const positions = (await prisma.deal.findMany({ where: { tenantId: dental.tenantId, stageId: stage.new_enquiry }, orderBy: { position: "asc" } })).map((x) => x.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("serves the board with column order, card fields, incomplete flag and filters", async () => {
    await prisma.deal.create({
      data: { tenantId: dental.tenantId, pipelineId: (await prisma.pipelineStage.findUniqueOrThrow({ where: { id: stage.new_enquiry } })).pipelineId, stageId: stage.new_enquiry, entityId, title: "Bare", position: 9e6, customData: {} },
    });
    const board = await DealService.board(dental, {});
    expect(board?.pipeline.key).toBe("treatment");
    expect(board?.stages.map((s) => s.key)[0]).toBe("new_enquiry");
    const bare = board?.deals.find((d) => d.title === "Bare");
    expect(bare).toMatchObject({ incomplete: true, customData: {} });
    expect(board?.deals.find((d) => d.title === "B")).toMatchObject({ incomplete: false, customData: { treatment_type: "Filling" } });

    expect((await DealService.board(dental, { q: "bare" }))?.deals.map((d) => d.title)).toEqual(["Bare"]);
    expect((await DealService.board(dental, { "f.treatment_type": "Filling" }))?.deals.every((d) => d.customData.treatment_type === "Filling")).toBe(true);
    expect((await DealService.board(dental, { pipeline: "recall" }))?.deals).toEqual([]);
  });

  it("respects staffSeesAllRecords=false for board, detail and moves", async () => {
    await prisma.tenant.update({ where: { id: dental.tenantId }, data: { settings: { staffSeesAllRecords: false } } });
    try {
      expect((await DealService.board(staff, {}))?.deals).toEqual([]);
      const [b] = await prisma.deal.findMany({ where: { tenantId: dental.tenantId, title: "B" } });
      expect(await DealService.detail(staff, b.id)).toBeNull();
      await expect(DealService.move(staff, { dealId: b.id, toStageId: stage.plan_accepted, beforeId: null, afterId: null })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(await EntityService.detail(staff, entityId)).toBeNull();
    } finally {
      await prisma.tenant.update({ where: { id: dental.tenantId }, data: { settings: { staffSeesAllRecords: true } } });
    }
  });

  it("quick-adds a card, reusing a record whose phone matches in another format", async () => {
    const reused = await DealService.quickAdd(dental, { stageId: stage.consultation_booked, name: "Walk-in", phone: "+923215550000", value: "2500" });
    expect(reused).toMatchObject({ reusedEntity: true, entity: { id: entityId } });
    expect(Number(reused.deal.value)).toBe(2500);
    const fresh = await DealService.quickAdd(dental, { stageId: stage.consultation_booked, name: "New Caller", phone: "0300 111 2222" });
    expect(fresh.reusedEntity).toBe(false);
    expect(fresh.entity).toMatchObject({ name: "New Caller", phone: "03001112222", source: "quick_add" });
    expect(await column("consultation_booked")).toEqual(["Walk-in", "New Caller"]);
  });

  it("staff cannot delete or reassign; form stage change behaves like a move", async () => {
    const e = await newDeal("E");
    await expect(DealService.remove(staff, e.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const base = { title: "E", entityId, stageId: stage.new_enquiry, value: 1000, customData: { treatment_type: "Filling" } };
    await expect(DealService.update(staff, e.id, { ...base, ownerId: staff.membershipId })).rejects.toMatchObject({ code: "FORBIDDEN" });

    const updated = await DealService.update(dental, e.id, { ...base, value: "1500.50", stageId: stage.completed });
    expect(updated).toMatchObject({ stageId: stage.completed, status: "WON" });
    expect(Number(updated.value)).toBe(1500.5);
    expect(await prisma.activity.count({ where: { dealId: e.id, type: "STAGE_CHANGE" } })).toBe(1);
    await DealService.remove(dental, e.id);
    expect(await DealService.detail(dental, e.id)).toBeNull();
  });
});
