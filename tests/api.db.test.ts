/** API keys + REST adapters against a real DB (the HTTP layer is covered by the e2e run). Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { ApiKeyService, MAX_API_KEYS } from "@/server/services/api-key.service";
import { RestService, translateCustomParams } from "@/server/services/rest.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `a${Date.now().toString(36)}`;

run("API keys & REST (db)", () => {
  let owner: ServiceContext;
  let other: ServiceContext;
  let adminMembershipId: string;

  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    const a = await prisma.user.create({ data: { email: `a@${suffix}.test` } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(u.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: true });
      return { tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER" as const, timezone: "UTC" };
    };
    owner = await mk("dental");
    other = await mk("garage");
    adminMembershipId = (await prisma.membership.create({ data: { tenantId: owner.tenantId, userId: a.id, role: "ADMIN" } })).id;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: [owner.tenantId, other.tenantId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("issues a key once, stores only its hash, authenticates and revokes", async () => {
    const k = await ApiKeyService.create(owner, { name: "Zapier" });
    expect(k.key).toMatch(/^nf_live_[A-Za-z0-9_-]{32}$/);
    const row = await prisma.apiKey.findFirstOrThrow({ where: { id: k.id, tenantId: owner.tenantId } });
    expect(row.keyHash).not.toContain(k.key.slice(8));
    expect(row.prefix).toBe(k.key.slice(0, 12));
    const ctx = await ApiKeyService.authenticate(k.key);
    expect(ctx).toMatchObject({ tenantId: owner.tenantId, membershipId: owner.membershipId, role: "OWNER", apiKey: { id: k.id } });
    expect(await ApiKeyService.authenticate(`${k.key.slice(0, -1)}x`)).toBeNull();
    expect(await ApiKeyService.authenticate("Bearer nonsense")).toBeNull();
    await expect(ApiKeyService.revoke(other, k.id)).rejects.toThrow(/not found/i);
    await ApiKeyService.revoke(owner, k.id);
    expect(await ApiKeyService.authenticate(k.key)).toBeNull();
  });

  it("acts with the creator's current role and dies with their membership", async () => {
    const adminCtx = { ...owner, membershipId: adminMembershipId, role: "ADMIN" as const };
    const k = await ApiKeyService.create(adminCtx, { name: "Website" });
    await prisma.membership.updateMany({ where: { id: adminMembershipId, tenantId: owner.tenantId }, data: { role: "STAFF" } });
    expect((await ApiKeyService.authenticate(k.key))?.role).toBe("STAFF");
    await prisma.membership.deleteMany({ where: { id: adminMembershipId, tenantId: owner.tenantId } });
    expect(await ApiKeyService.authenticate(k.key)).toBeNull();
  });

  it(`caps active keys at ${MAX_API_KEYS}`, async () => {
    const active = await prisma.apiKey.count({ where: { tenantId: owner.tenantId, revokedAt: null } });
    for (let i = active; i < MAX_API_KEYS; i++) await ApiKeyService.create(owner, { name: `k${i}` });
    await expect(ApiKeyService.create(owner, { name: "one too many" })).rejects.toThrow(/at most/);
  });

  it("replays idempotency keys per API key", async () => {
    const key = await prisma.apiKey.findFirstOrThrow({ where: { tenantId: owner.tenantId, revokedAt: null } });
    const first = await ApiKeyService.claimIdempotency(owner.tenantId, key.id, "abc", "h1");
    expect(first.created).toBe(true);
    const again = await ApiKeyService.claimIdempotency(owner.tenantId, key.id, "abc", "h1");
    expect(again).toMatchObject({ created: false, row: { statusCode: null } });
    await ApiKeyService.completeIdempotency(owner.tenantId, first.row.id, 201, { id: "x" });
    expect((await ApiKeyService.claimIdempotency(owner.tenantId, key.id, "abc", "h1")).row).toMatchObject({ statusCode: 201, response: { id: "x" } });
  });

  it("translates custom[...] query params and pages entities", async () => {
    expect(translateCustomParams(new URLSearchParams("custom[insurance_provider]=Jubilee&custom[next_recall_date][gte]=2027-01-01&q=a"))).toEqual({
      "f.insurance_provider": "Jubilee", "f.next_recall_date.gte": "2027-01-01", q: "a",
    });
    const api = (await ApiKeyService.authenticate((await ApiKeyService.create(other, { name: "list" })).key))!;
    const page = await RestService.listEntities(api, {}, 2);
    expect(page.data).toHaveLength(2);
    expect(page.nextCursor).toBeTruthy();
    const next = await RestService.listEntities(api, { cursor: page.nextCursor! }, 2);
    expect(next.data[0].id).not.toBe(page.data[0].id);
  });

  it("PATCH merges entity fields and moves deals by stage key with events", async () => {
    const api = (await ApiKeyService.authenticate((await ApiKeyService.create(other, { name: "patch" })).key))!;
    const e = await RestService.createEntity(api, { name: "Rest Car", phone: "+92 300 1112223", customData: { plate_number: "LEA-1234" } });
    const patched = await RestService.patchEntity(api, e.id, { email: "rest@example.com" });
    expect(patched).toMatchObject({ name: "Rest Car", phone: "+92 300 1112223", email: "rest@example.com" });
    expect(patched.customData).toMatchObject({ plate_number: "LEA-1234" });

    const [pipeline] = await RestService.pipelines(api);
    const d = await RestService.createDeal(api, { title: "Brake job", entityId: e.id, value: "450.5", customData: { job_type: "Brakes" } });
    expect(d).toMatchObject({ value: "450.50", stage: { id: pipeline.stages[0].id } });
    const won = pipeline.stages.find((s) => s.isWon)!;
    const moved = await RestService.patchDeal(api, d.id, { stageKey: won.key });
    expect(moved).toMatchObject({ status: "WON", title: "Brake job", value: "450.50" });
    expect(await prisma.activity.count({ where: { dealId: d.id, type: "STAGE_CHANGE" } })).toBe(1);
    await expect(RestService.patchDeal(api, d.id, { stageKey: "nope" })).rejects.toThrow(/Unknown stage/);
    await expect(RestService.getDeal({ ...api, tenantId: owner.tenantId }, d.id)).rejects.toThrow(/not found/i);
  });
});
