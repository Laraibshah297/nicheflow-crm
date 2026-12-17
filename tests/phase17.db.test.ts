/** Plans and limits: trial, member/record/booking limits, paid features, expiry, operator, notices. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRIAL_DAYS } from "@/config/plans";
import { prisma } from "@/lib/prisma";
import { withTransaction } from "@/server/repositories/transaction";
import { ApiKeyService } from "@/server/services/api-key.service";
import { EntityService } from "@/server/services/entity.service";
import { ImportService } from "@/server/services/import.service";
import { MemberService } from "@/server/services/member.service";
import { OperatorService } from "@/server/services/operator.service";
import { PlanLimitError, PlanService } from "@/server/services/plan.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import { enqueueEvent } from "@/server/services/webhook-outbox";
import { WebhookService } from "@/server/services/webhook.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p17${Date.now().toString(36)}`;
const DAY = 86_400_000;

run("Phase 17 plans and limits (db)", () => {
  let ctx: ServiceContext;
  let ownerId: string;
  const tenants: string[] = [];
  const setPlan = (data: { plan: string; planUntil?: Date | null; planTrial?: boolean }) =>
    prisma.tenant.update({ where: { id: ctx.tenantId }, data: { planUntil: null, planTrial: false, planNoticeKey: null, ...data } });

  beforeAll(async () => {
    __setRateLimitStore(null);
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner", emailVerified: new Date() } });
    ownerId = o.id;
    const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `Plans ${suffix}`, nicheKey: "dental", demoData: true });
    tenants.push(tenant.id);
    ctx = { tenantId: tenant.id, slug: tenant.slug, niche: "dental", terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER", timezone: "UTC" };
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  it("starts a new workspace on a Pro trial", async () => {
    const p = await PlanService.current(ctx.tenantId);
    expect(p).toMatchObject({ status: "trial", assigned: "pro", daysLeft: TRIAL_DAYS });
    expect(p.plan.features.webhooks).toBe(true);
    // Sample data (demoData: true) doesn't count towards records.
    const o = await PlanService.overview(ctx.tenantId);
    expect(o.usage.records.used).toBe(0);
    expect(await prisma.entity.count({ where: { tenantId: ctx.tenantId, isDemo: true } })).toBeGreaterThan(0);
  });

  it("an ended trial behaves as Free and pauses paid features, without deleting anything", async () => {
    await setPlan({ plan: "pro", planTrial: true, planUntil: new Date(Date.now() - 1000) });
    const p = await PlanService.current(ctx.tenantId);
    expect(p).toMatchObject({ status: "trial_ended", assigned: "pro" });
    expect(p.plan.key).toBe("free");
    expect(await PlanService.featureBlock(undefined, ctx.tenantId, "api")).toContain("Free plan");
  });

  it("Free: one invite fills the second seat; the next is refused; accepting re-checks", async () => {
    await setPlan({ plan: "free" });
    await MemberService.invite(ctx, { email: `m1@${suffix}.test`, role: "STAFF" });
    await expect(MemberService.invite(ctx, { email: `m2@${suffix}.test`, role: "STAFF" })).rejects.toBeInstanceOf(PlanLimitError);
    // Re-inviting the same address replaces its invite, so it still fits.
    const again = await MemberService.invite(ctx, { email: `m1@${suffix}.test`, role: "ADMIN" });
    expect((await PlanService.overview(ctx.tenantId)).usage.members).toMatchObject({ used: 2, invites: 1, limit: 2 });

    // A member added some other way meanwhile: accepting would make three.
    const extra = await prisma.user.create({ data: { email: `x@${suffix}.test` } });
    await prisma.membership.create({ data: { tenantId: ctx.tenantId, userId: extra.id, role: "STAFF" } });
    const m1 = await prisma.user.create({ data: { email: `m1@${suffix}.test` } });
    await expect(MemberService.accept({ id: m1.id, email: m1.email }, again.token)).rejects.toThrow(/Free plan includes 2 team members/);
    await prisma.membership.deleteMany({ where: { tenantId: ctx.tenantId, userId: extra.id } });
    await expect(MemberService.accept({ id: m1.id, email: m1.email }, again.token)).resolves.toEqual({ slug: ctx.slug });
  });

  it("Free: records stop at 500 for manual creation and imports (dry run too)", async () => {
    await prisma.entity.createMany({ data: Array.from({ length: 498 }, (_, i) => ({ tenantId: ctx.tenantId, name: `Filler ${i}` })) });
    await EntityService.create(ctx, { kind: "PERSON", name: "Number 499", tags: [], customData: {} } as never);
    const chunk = { mapping: ["name"], rows: [["Fits"], ["Too many"]], firstRow: 2, mode: "create" as const };
    const dry = await ImportService.run(ctx, { ...chunk, dryRun: true });
    expect(dry.results.map((r) => r.status)).toEqual(["ready", "error"]);
    expect(dry.results[1]?.message).toMatch(/^Plan limit: The Free plan includes 500 records/);
    const real = await ImportService.run(ctx, { ...chunk, dryRun: false });
    expect(real.counts).toMatchObject({ created: 1, error: 1 });
    await expect(EntityService.create(ctx, { kind: "PERSON", name: "Number 501", tags: [], customData: {} } as never)).rejects.toBeInstanceOf(PlanLimitError);
    // Deleted records free their place.
    await prisma.entity.updateMany({ where: { tenantId: ctx.tenantId, name: "Filler 0" }, data: { deletedAt: new Date() } });
    await expect(EntityService.create(ctx, { kind: "PERSON", name: "Fits again", tags: [], customData: {} } as never)).resolves.toBeTruthy();
  });

  it("Free: 100 bookings a month, cancelled ones included", async () => {
    const e = await prisma.entity.findFirstOrThrow({ where: { tenantId: ctx.tenantId, isDemo: false } });
    const now = new Date();
    const before = await prisma.booking.count({ where: { tenantId: ctx.tenantId } });
    await prisma.booking.createMany({
      data: Array.from({ length: 100 - before }, (_, i) => ({ tenantId: ctx.tenantId, entityId: e.id, title: `B${i}`, startsAt: now, endsAt: now, status: i % 2 ? "CANCELLED" : "SCHEDULED" })),
    });
    await expect(withTransaction((tx) => PlanService.assertRoom(tx, ctx.tenantId, "bookingsPerMonth"))).rejects.toThrow(/100 bookings this month/);
    // Last month's bookings don't count.
    await prisma.booking.updateMany({ where: { tenantId: ctx.tenantId, title: "B0" }, data: { createdAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - DAY) } });
    await expect(withTransaction((tx) => PlanService.assertRoom(tx, ctx.tenantId, "bookingsPerMonth"))).resolves.toBeUndefined();
  });

  it("Free: no API keys, no new webhook endpoints, and events are not queued", async () => {
    await expect(ApiKeyService.create(ctx, { name: "n8n" })).rejects.toThrow(/REST API isn't included in the Free plan/);
    await expect(WebhookService.create(ctx, { url: "https://example.com/hook", events: ["*"] })).rejects.toThrow(/Webhooks aren't included/);
    await prisma.webhookEndpoint.create({ data: { tenantId: ctx.tenantId, url: "https://example.com/hook", events: ["*"], secretEnc: "x" } });
    expect(await withTransaction((tx) => enqueueEvent(tx, ctx, "entity.created", { id: "x" }))).toEqual({ queued: 0 });
    await setPlan({ plan: "business" });
    expect(await withTransaction((tx) => enqueueEvent(tx, ctx, "entity.created", { id: "x" }))).toEqual({ queued: 1 });
    await expect(ApiKeyService.create(ctx, { name: "n8n" })).resolves.toMatchObject({ name: "n8n" });
  });

  it("only listed, verified operators can set plans; changes are audited", async () => {
    const env = { PLATFORM_ADMIN_EMAILS: `o@${suffix}.test`, NODE_ENV: "test" };
    expect(await OperatorService.access(ownerId, env)).toEqual({ ok: true, email: `o@${suffix}.test` });
    expect(await OperatorService.access(ownerId, { PLATFORM_ADMIN_EMAILS: "someone@else.test" })).toMatchObject({ ok: false, reason: "none" });
    expect(await OperatorService.access(ownerId, { ...env, NODE_ENV: "production" })).toMatchObject({ ok: false, reason: "2fa" });

    const r = await PlanService.setPlan("ops@test", ctx.slug, { plan: "pro", until: "2099-01-31", trial: false, note: "INV-0042" });
    expect(r).toMatchObject({ plan: "pro", planTrial: false, planNote: "INV-0042" });
    expect(r.planUntil?.toISOString()).toBe("2099-01-31T23:59:59.999Z");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: ctx.tenantId, action: "plan_change" }, orderBy: { createdAt: "desc" } });
    expect(audit.changes).toMatchObject({ by: "ops@test", from: { plan: "business" }, to: { plan: "pro", trial: false } });
    // Free never keeps an end date or a trial flag.
    expect(await PlanService.setPlan("ops@test", ctx.slug, { plan: "free", until: "2099-01-31", trial: true })).toMatchObject({ planUntil: null, planTrial: false });
    await expect(PlanService.setPlan("ops@test", ctx.slug, { plan: "gold" })).rejects.toThrow();
    await expect(PlanService.setPlan("ops@test", `nope-${suffix}`, { plan: "pro" })).rejects.toThrow(/not found/);
  });

  it("emails owners once before the end and once after it", async () => {
    const now = new Date();
    await setPlan({ plan: "pro", planTrial: true, planUntil: new Date(now.getTime() + 2 * DAY) });
    await PlanService.runNotices(now);
    await PlanService.runNotices(now);
    const ending = await prisma.emailMessage.findMany({ where: { tenantId: ctx.tenantId, kind: "plan.ending" } });
    expect(ending).toHaveLength(1);
    expect(ending[0]).toMatchObject({ to: `o@${suffix}.test` });
    expect(ending[0]?.subject).toContain("trial");
    expect(ending[0]?.text).toContain(`/w/${ctx.slug}/settings/plan`);

    await PlanService.runNotices(new Date(now.getTime() + 3 * DAY));
    await PlanService.runNotices(new Date(now.getTime() + 3 * DAY));
    expect(await prisma.emailMessage.count({ where: { tenantId: ctx.tenantId, kind: "plan.ended" } })).toBe(1);

    // A renewal (operator sets a new date) resets the notice, so the next end is announced too.
    await PlanService.setPlan("ops@test", ctx.slug, { plan: "pro", until: new Date(now.getTime() + 2 * DAY).toISOString().slice(0, 10) });
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenantId } })).planNoticeKey).toBeNull();
  });
});
