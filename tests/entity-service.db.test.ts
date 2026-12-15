/** EntityService against a real DB: validation, tenancy, RBAC, JSONB filters, audit and outbox. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { EntityService } from "@/server/services/entity.service";
import { ActivityService, TaskService } from "@/server/services/activity.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `e${Date.now().toString(36)}`;

run("EntityService (db)", () => {
  let dental: ServiceContext;
  let garage: ServiceContext;
  let staff: ServiceContext;

  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test` } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(u.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: true });
      return { tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER" as const };
    };
    dental = await mk("dental");
    garage = await mk("garage");
    const sm = await prisma.membership.create({ data: { tenantId: dental.tenantId, userId: s.id, role: "STAFF" } });
    staff = { ...dental, membershipId: sm.id, role: "STAFF" };
    await prisma.webhookEndpoint.create({ data: { tenantId: dental.tenantId, url: "https://example.test/hook", events: ["entity.created"], secretEnc: "x" } });
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: [dental.tenantId, garage.tenantId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("creates a patient with validated custom data, timeline entry, audit row and outbox event", async () => {
    const e = await EntityService.create(dental, {
      name: "Zara Test", phone: "+92 300 0000000", tags: ["vip"],
      customData: { insurance_provider: "Jubilee", next_recall_date: "2027-02-01", recall_interval_months: "6", hacker: "x" },
    });
    expect(e.customData).toEqual({ insurance_provider: "Jubilee", next_recall_date: "2027-02-01", recall_interval_months: 6 });
    expect(e.ownerId).toBe(dental.membershipId);
    expect(await prisma.activity.count({ where: { entityId: e.id, type: "SYSTEM" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId: dental.tenantId, resourceId: e.id, action: "create" } })).toBe(1);
    const delivery = await prisma.webhookDelivery.findFirstOrThrow({ where: { tenantId: dental.tenantId, event: "entity.created" } });
    expect(delivery.payload).toMatchObject({ type: "entity.created", tenant: { slug: dental.slug }, meta: { terms: { entity: "Patient" } }, data: { entity: { name: "Zara Test" } } });
  });

  it("rejects invalid custom data with field paths", async () => {
    await expect(EntityService.create(dental, { name: "Bad", customData: { insurance_provider: "Nope", recall_interval_months: 99 } }))
      .rejects.toMatchObject({ issues: expect.arrayContaining([
        expect.objectContaining({ path: ["customData", "insurance_provider"] }),
        expect.objectContaining({ path: ["customData", "recall_interval_months"] }),
      ]) });
    // garage requires plate_number
    await expect(EntityService.create(garage, { name: "No plate", customData: {} })).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: ["customData", "plate_number"], message: "Plate Number is required" })],
    });
  });

  it("updates with a merge + per-key audit diff, and never touches another tenant's record", async () => {
    const e = await EntityService.create(dental, { name: "Merge Me", customData: { insurance_provider: "None" } });
    await prisma.entity.update({ where: { id: e.id }, data: { customData: { insurance_provider: "None", legacy_key: "keep" } } });
    const after = await EntityService.update(dental, e.id, { name: "Merged", customData: { insurance_provider: "Jubilee" } });
    expect(after.customData).toMatchObject({ insurance_provider: "Jubilee", legacy_key: "keep" });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: e.id, action: "update" } });
    expect(audit.changes).toMatchObject({ name: ["Merge Me", "Merged"], "customData.insurance_provider": ["None", "Jubilee"] });

    await expect(EntityService.update(garage, e.id, { name: "Hijack", customData: { plate_number: "X-1" } })).rejects.toThrow(/not found/i);
    expect(await EntityService.detail(garage, e.id)).toBeNull();
    await expect(EntityService.remove(garage, e.id)).rejects.toThrow(/not found/i);
  });

  it("enforces RBAC: staff can create but not delete or reassign", async () => {
    const e = await EntityService.create(staff, { name: "Staff Made", customData: {} });
    await expect(EntityService.remove(staff, e.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(EntityService.update(staff, e.id, { name: "x", ownerId: dental.membershipId, customData: {} })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await EntityService.remove(dental, e.id);
    expect(await EntityService.detail(dental, e.id)).toBeNull();
  });

  it("filters by JSONB custom fields, search and tags", async () => {
    const names = async (p: Record<string, string>) => (await EntityService.list(dental, p)).items.map((i) => i.name).sort();
    expect(await names({ "f.insurance_provider": "Jubilee" })).toEqual(expect.arrayContaining(["Ali Raza", "Zara Test"]));
    expect(await names({ "f.referral_source": "Referral" })).toEqual(["Ayesha Javed", "Hamza Siddiqui"]);
    // medical_alerts is not `filterable` in the dental blueprint → the filter is ignored, not applied
    expect((await EntityService.list(dental, { "f.medical_alerts": "Diabetes" })).activeFilters).toEqual([]);
    const overdue = await names({ "f.next_recall_date.lte": new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) });
    expect(overdue).toEqual(["Ayesha Javed", "Fatima Noor"]);
    expect(await names({ q: "ZARA" })).toEqual(["Zara Test"]);
    expect(await names({ tag: "vip" })).toEqual(["Zara Test"]);
    const gNames = (await EntityService.list(garage, { "f.make": "Toyota" })).items.map((i) => i.name);
    expect(gNames).toEqual(["Toyota Corolla – LEA-1234"]);
  });

  it("paginates with a stable cursor", async () => {
    const all = await EntityService.list(dental, {});
    expect(all.total).toBeGreaterThan(5);
    const ids = new Set<string>();
    let cursor: string | undefined;
    do {
      const res = await EntityService.list(dental, cursor ? { cursor } : {});
      res.items.forEach((i) => ids.add(i.id));
      cursor = res.nextCursor ?? undefined;
    } while (cursor);
    expect(ids.size).toBe(all.total);
  });

  it("logs activities and tasks only against records in the same tenant", async () => {
    const e = await EntityService.create(dental, { name: "Timeline", customData: {} });
    await ActivityService.log(dental, { type: "CALL", body: "Called, no answer", entityId: e.id });
    await expect(ActivityService.log(garage, { type: "NOTE", body: "x", entityId: e.id })).rejects.toThrow(/not found/i);
    const task = await TaskService.create(dental, { title: "Call back", dueAt: "2027-01-05", entityId: e.id });
    expect(task.dueAt?.toISOString()).toBe("2027-01-05T12:00:00.000Z");
    await expect(TaskService.setCompleted(garage, task.id, true)).rejects.toThrow(/not found/i);
    await TaskService.setCompleted(dental, task.id, true);
    const d = await EntityService.detail(dental, e.id);
    expect(d?.activities.map((a) => a.type)).toEqual(expect.arrayContaining(["CALL", "SYSTEM"]));
    expect(d?.tasks[0].completedAt).not.toBeNull();
  });
});
