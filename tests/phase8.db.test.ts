/** CSV export, global search, deals list view, custom niches and workspace admin against a real DB. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getBlueprint } from "@/config/niches";
import { buildBlueprint, draftFromBlueprint } from "@/lib/custom-builder";
import { prisma } from "@/lib/prisma";
import { validateBlueprint } from "@/lib/validation/blueprint";
import { ApiKeyService } from "@/server/services/api-key.service";
import { BlueprintService } from "@/server/services/blueprint.service";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";
import { ExportService } from "@/server/services/export.service";
import { SearchService } from "@/server/services/search.service";
import { TenantService } from "@/server/services/tenant.service";
import { WorkspaceService } from "@/server/services/workspace.service";
import { RETENTION_DAYS, WorkspaceAdminService } from "@/server/services/workspace-admin.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p8${Date.now().toString(36)}`;

type Ctx = ServiceContext & { name: string; currency: string };

async function collect(gen: AsyncGenerator<string>) {
  let out = "";
  for await (const chunk of gen) out += chunk;
  return out;
}

run("Phase 8 (db)", () => {
  let userId: string;
  let owner: Ctx;
  let other: Ctx;
  let staff: Ctx;
  const tenants: string[] = [];

  const ctxFor = (tenant: { id: string; slug: string; name: string; currency: string; terminology: unknown; nicheKey: string }, membershipId: string, role: ServiceContext["role"]): Ctx => ({
    tenantId: tenant.id, slug: tenant.slug, name: tenant.name, currency: tenant.currency, niche: tenant.nicheKey as ServiceContext["niche"],
    terminology: tenant.terminology as ServiceContext["terminology"], membershipId, role, timezone: "UTC",
  });

  beforeAll(async () => {
    userId = (await prisma.user.create({ data: { email: `o@${suffix}.test` } })).id;
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test`, name: "Sam Staff" } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(userId, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: true });
      tenants.push(tenant.id);
      return ctxFor(tenant, membership.id, "OWNER");
    };
    owner = await mk("dental");
    other = await mk("garage");
    const sm = await prisma.membership.create({ data: { tenantId: owner.tenantId, userId: s.id, role: "STAFF" } });
    staff = { ...owner, membershipId: sm.id, role: "STAFF" };
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("exports entities as CSV with filters, custom columns, formula guard and an audit row", async () => {
    await EntityService.create(owner, { kind: "PERSON", name: "=cmd|' /C calc'!A0", phone: "+923001112233", tags: ["export-test"], customData: {} } as never);
    await expect(ExportService.prepare(staff, "entities", {})).rejects.toThrow(/managers/i);

    const { rows } = await ExportService.prepare({ ...owner, role: "MANAGER" }, "entities", { tag: "export-test" });
    const csv = await collect(rows);
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toMatch(/^ID,Name,Kind,Email,Phone,Tags,Owner,Open treatment plans,Created/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`,'=cmd|' /C calc'!A0,`);
    expect(lines[1]).toContain("'+923001112233");

    const all = (await collect((await ExportService.prepare(owner, "entities", {})).rows)).trim().split("\r\n");
    const total = await prisma.entity.count({ where: { tenantId: owner.tenantId, deletedAt: null } });
    expect(all).toHaveLength(total + 1);

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: "export" }, orderBy: { createdAt: "desc" } });
    expect(audit?.changes).toMatchObject({ rows: total, truncated: false });
  });

  it("exports deals, invoices and bookings, and rejects a too-long booking range", async () => {
    const deals = await collect((await ExportService.prepare(owner, "deals", { status: "OPEN" })).rows);
    const open = await prisma.deal.count({ where: { tenantId: owner.tenantId, deletedAt: null, status: "OPEN" } });
    expect(deals.trim().split("\r\n")).toHaveLength(open + 1);
    const invoices = await collect((await ExportService.prepare(owner, "invoices", {})).rows);
    expect(invoices).toContain("Number,Status,Currency");
    const bookings = await collect((await ExportService.prepare(owner, "bookings", { from: "2026-07-01", to: "2027-06-30" })).rows);
    expect(bookings.split("\r\n")[0]).toContain("Date,Start,End,Minutes");
    await expect(ExportService.prepare(owner, "bookings", { from: "2020-01-01", to: "2027-01-01" })).rejects.toThrow(/366 days/);
  });

  it("searches across record types within the tenant and the caller's visibility", async () => {
    const e = await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, isDemo: true } });
    const r = await SearchService.search(owner, e.name.slice(0, 6));
    expect(r.hits.some((h) => h.type === "entity" && h.id === e.id && h.path === `/entities?open=${e.id}`)).toBe(true);

    const inv = await prisma.invoice.findFirstOrThrow({ where: { tenantId: owner.tenantId } });
    expect((await SearchService.search(owner, inv.number)).hits.some((h) => h.id === inv.id)).toBe(true);
    expect((await SearchService.search(other, e.name.slice(0, 6))).hits.some((h) => h.id === e.id)).toBe(false);
    expect((await SearchService.search(owner, "a")).hits).toEqual([]);

    await prisma.tenant.update({ where: { id: owner.tenantId }, data: { settings: { staffSeesAllRecords: false } } });
    try {
      expect((await SearchService.search(staff, e.name.slice(0, 6))).hits.some((h) => h.id === e.id)).toBe(false);
    } finally {
      await prisma.tenant.update({ where: { id: owner.tenantId }, data: { settings: { staffSeesAllRecords: true } } });
    }
  });

  it("lists deals with totals for the filtered set", async () => {
    const view = await DealService.listView(owner, { status: "OPEN" });
    expect(view).not.toBeNull();
    const expected = await prisma.deal.aggregate({
      where: { tenantId: owner.tenantId, deletedAt: null, status: "OPEN", pipeline: { key: view!.pipeline.key } },
      _count: { _all: true }, _sum: { value: true },
    });
    expect(view!.totals.count).toBe(expected._count._all);
    expect(view!.totals.value).toBeCloseTo(Number(expected._sum.value ?? 0));
    expect(view!.items.every((d) => d.status === "OPEN" && d.pipeline.key === view!.pipeline.key)).toBe(true);
  });

  it("creates a workspace from a builder draft and refuses an invalid custom niche", async () => {
    const base = getBlueprint("dental");
    const d = draftFromBlueprint(base);
    d.name = "Yoga Studio";
    d.terminology.entity = { singular: "Member", plural: "Members" };
    d.stages = d.stages.filter((s, i) => s.outcome || i < 2);
    d.fields.push({ key: "membership_tier", label: "Membership tier", type: "select", target: "ENTITY", required: false, options: ["Gold", "Silver"] });
    const built = buildBlueprint(d, base);
    expect(built.errors).toEqual([]);
    const { tenant } = await TenantService.createWorkspace(userId, { name: `yoga ${suffix}`, nicheKey: "custom", demoData: true, customBlueprint: built.blueprint });
    tenants.push(tenant.id);
    expect(tenant.nicheKey).toBe("custom");
    expect((tenant.terminology as ServiceContext["terminology"]).entity.plural).toBe("Members");
    expect(await prisma.customFieldDefinition.count({ where: { tenantId: tenant.id, key: "membership_tier" } })).toBe(1);
    expect(await prisma.pipelineStage.count({ where: { tenantId: tenant.id, pipeline: { isDefault: true } } })).toBe(d.stages.length);

    await expect(
      TenantService.createWorkspace(userId, { name: `bad ${suffix}`, nicheKey: "custom", demoData: false, customBlueprint: { ...built.blueprint, pipelines: [] } }),
    ).rejects.toThrow(/custom niche is invalid/);
  });

  it("exports a workspace's configuration as a valid, re-importable niche", async () => {
    await expect(BlueprintService.exportFromTenant(staff)).rejects.toThrow();
    const { blueprint } = await BlueprintService.exportFromTenant(other);
    expect(validateBlueprint(blueprint)).toEqual([]);
    expect(blueprint.demo.entities).toEqual([]);
    const cfg = await WorkspaceService.getConfig(other);
    expect(blueprint.fields.length).toBe(cfg.fields.length);
    const { tenant } = await TenantService.createWorkspace(userId, { name: `clone ${suffix}`, nicheKey: "custom", demoData: false, customBlueprint: blueprint });
    tenants.push(tenant.id);
    expect(await prisma.customFieldDefinition.count({ where: { tenantId: tenant.id } })).toBe(blueprint.fields.length);
  });

  it("clears only sample data", async () => {
    const mine = await EntityService.create(owner, { kind: "PERSON", name: `Keep me ${suffix}`, tags: [], customData: {} } as never);
    await expect(WorkspaceAdminService.clearDemo({ ...owner, role: "MANAGER" })).rejects.toThrow();
    const before = await WorkspaceAdminService.demoCounts(owner);
    expect(before.entities).toBeGreaterThan(0);
    const cleared = await WorkspaceAdminService.clearDemo({ ...owner, role: "ADMIN" });
    expect(cleared).toEqual(before);
    expect(await WorkspaceAdminService.demoCounts(owner)).toEqual({ entities: 0, deals: 0, bookings: 0, invoices: 0 });
    expect(await prisma.entity.count({ where: { tenantId: owner.tenantId, id: mine.id } })).toBe(1);
    expect(await prisma.entity.count({ where: { tenantId: other.tenantId, isDemo: true } })).toBeGreaterThan(0);
  });

  it("streams a full data export as one JSON document (owner only)", async () => {
    await expect(collect(WorkspaceAdminService.exportAll({ ...other, role: "ADMIN" }))).rejects.toThrow(/owner/i);
    const doc = JSON.parse(await collect(WorkspaceAdminService.exportAll(other)));
    expect(doc.format).toBe("nicheflow.workspace-export");
    expect(doc.workspace.id).toBe(other.tenantId);
    expect(doc.entities.length).toBe(await prisma.entity.count({ where: { tenantId: other.tenantId } }));
    expect(JSON.stringify(doc)).not.toMatch(/secretEnc|passwordHash|keyHash/);
  });

  it("deletes a workspace (owner + typed slug), cuts access, and purges after the retention window", async () => {
    const key = await ApiKeyService.create(other, { name: "bye" });
    await expect(WorkspaceAdminService.deleteWorkspace({ ...other, role: "ADMIN" }, other.slug)).rejects.toThrow(/owner/i);
    await expect(WorkspaceAdminService.deleteWorkspace(other, "nope")).rejects.toThrow(/to confirm/);
    await WorkspaceAdminService.deleteWorkspace(other, other.slug);
    expect((await WorkspaceService.listForUser(userId)).some((w) => w.slug === other.slug)).toBe(false);
    expect(await ApiKeyService.authenticate(key.key)).toBeNull();
    expect(await prisma.webhookEndpoint.count({ where: { tenantId: other.tenantId, enabled: true } })).toBe(0);

    const only = { tenantIds: [other.tenantId] };
    expect((await WorkspaceAdminService.purgeExpired(new Date(), only)).tenants).toBe(0);
    expect((await WorkspaceAdminService.purgeExpired(new Date(Date.now() + (RETENTION_DAYS + 1) * 86_400_000), only)).tenants).toBe(1);
    expect(await prisma.tenant.count({ where: { id: other.tenantId } })).toBe(0);
    expect(await prisma.entity.count({ where: { tenantId: other.tenantId } })).toBe(0);
  });
});
