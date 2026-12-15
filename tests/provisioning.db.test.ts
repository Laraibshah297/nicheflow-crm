/**
 * DB-backed integration test for onboarding provisioning. Requires DATABASE_URL (skipped otherwise).
 * Creates throwaway users/tenants with a unique suffix and removes them afterwards.
 */
import "dotenv/config";
import { afterAll, describe, expect, it } from "vitest";
import { getBlueprint } from "@/config/niches";
import { prisma } from "@/lib/prisma";
import { BlueprintService } from "@/server/services/blueprint.service";
import { TenantService } from "@/server/services/tenant.service";
import { withTransaction } from "@/server/repositories/transaction";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `t${Date.now().toString(36)}`;

run("TenantService.createWorkspace (db)", () => {
  const tenantIds: string[] = [];
  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("provisions a garage workspace and is idempotent on re-provision", async () => {
    const user = await prisma.user.create({ data: { email: `a@${suffix}.test` } });
    const { tenant, membership, summary } = await TenantService.createWorkspace(user.id, {
      name: `Garage ${suffix}`, nicheKey: "garage", demoData: true,
    });
    tenantIds.push(tenant.id);
    expect(membership.role).toBe("OWNER");
    expect(tenant.currency).toBe("PKR");
    expect((tenant.terminology as { entity: { plural: string } }).entity.plural).toBe("Vehicles");

    const count = async () => ({
      stages: await prisma.pipelineStage.count({ where: { tenantId: tenant.id } }),
      fields: await prisma.customFieldDefinition.count({ where: { tenantId: tenant.id } }),
      deals: await prisma.deal.count({ where: { tenantId: tenant.id } }),
    });
    const before = await count();
    expect(before).toEqual({ stages: summary.stages, fields: summary.fields, deals: summary.demo.deals });

    await withTransaction((tx) =>
      BlueprintService.provision(tx, tenant.id, getBlueprint("garage"), { demoData: true, ownerMembershipId: membership.id }),
    );
    expect(await count()).toEqual(before);
  });

  it("rolls back everything when provisioning fails (no orphan tenant)", async () => {
    const user = await prisma.user.create({ data: { email: `b@${suffix}.test` } });
    const bad = structuredClone(getBlueprint("custom"));
    bad.pipelines[0].stages = bad.pipelines[0].stages.filter((s) => !s.isWon);
    await expect(
      TenantService.createWorkspace(user.id, { name: `Broken ${suffix}`, nicheKey: "custom", customBlueprint: bad }),
    ).rejects.toThrow(/needs exactly one won stage/);
    expect(await prisma.membership.count({ where: { userId: user.id } })).toBe(0);
  });

  it("keeps tenants isolated: same keys, separate rows", async () => {
    const user = await prisma.user.create({ data: { email: `c@${suffix}.test` } });
    const a = await TenantService.createWorkspace(user.id, { name: `Dental A ${suffix}`, nicheKey: "dental", demoData: false });
    const b = await TenantService.createWorkspace(user.id, { name: `Dental B ${suffix}`, nicheKey: "dental", demoData: false });
    tenantIds.push(a.tenant.id, b.tenant.id);
    expect(a.tenant.slug).not.toBe(b.tenant.slug);
    const stagesA = await prisma.pipelineStage.findMany({ where: { tenantId: a.tenant.id } });
    expect(stagesA.every((s) => s.tenantId === a.tenant.id)).toBe(true);
    expect(await prisma.entity.count({ where: { tenantId: a.tenant.id } })).toBe(0);
  });
});
