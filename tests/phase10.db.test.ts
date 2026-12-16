/** Password reset, quote acceptance from the share link, and the Trash. Needs DATABASE_URL. */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { fromHeader } from "@/server/email/transport";
import { AuthService, InvalidResetLinkError } from "@/server/services/auth.service";
import { AutomationService } from "@/server/services/automation.service";
import { EntityService } from "@/server/services/entity.service";
import { DealService } from "@/server/services/deal.service";
import { InvoiceService, quoteExpired } from "@/server/services/invoice.service";
import { NotificationService } from "@/server/services/notification.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import { TrashService } from "@/server/services/trash.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p10${Date.now().toString(36)}`;
const ip = (n: string) => `10.${suffix}.${n}`;

run("Phase 10 (db)", () => {
  let owner: ServiceContext;
  let manager: ServiceContext;
  let staff: ServiceContext;
  let other: ServiceContext;
  const tenants: string[] = [];

  beforeAll(async () => {
    __setRateLimitStore(null);
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner" } });
    const m = await prisma.user.create({ data: { email: `m@${suffix}.test`, name: "Max Manager" } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test`, name: "Sam Staff" } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: true });
      tenants.push(tenant.id);
      return {
        tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"],
        membershipId: membership.id, role: "OWNER" as const, timezone: "UTC",
      };
    };
    owner = await mk("dental");
    other = await mk("garage");
    const mm = await prisma.membership.create({ data: { tenantId: owner.tenantId, userId: m.id, role: "MANAGER" } });
    const sm = await prisma.membership.create({ data: { tenantId: owner.tenantId, userId: s.id, role: "STAFF" } });
    manager = { ...owner, membershipId: mm.id, role: "MANAGER" };
    staff = { ...owner, membershipId: sm.id, role: "STAFF" };
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.emailMessage.deleteMany({ where: { tenantId: null, to: { endsWith: `@${suffix}.test` } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: suffix } } });
    await prisma.$disconnect();
  });

  // ── Password reset ─────────────────────────────────────────────────────────
  it("resets a password once, ends other sessions, and never reveals who has an account", async () => {
    const email = `reset@${suffix}.test`;
    const user = await prisma.user.create({ data: { email, name: "Rita Reset", passwordHash: await bcrypt.hash("old-password-1", 4) } });
    expect(await AuthService.sessionValid(user.id, 0)).toBe(true);

    // Unknown address: same outcome for the caller, nothing queued.
    expect(await AuthService.requestPasswordReset({ email: `nobody@${suffix}.test` }, ip("1"))).toEqual({ queued: false });
    expect(await AuthService.requestPasswordReset({ email: email.toUpperCase() }, ip("1"))).toEqual({ queued: true });

    const mail = await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: null, to: email, kind: "password.reset" }, orderBy: { createdAt: "desc" } });
    expect(mail.subject).toBe("Reset your NicheFlow password");
    const token = mail.text.match(/\/reset-password\/([A-Za-z0-9_-]{43})/)?.[1] as string;
    expect(token).toBeTruthy();
    expect(await AuthService.resetLinkFor(token)).toEqual({ email });
    expect(await AuthService.resetLinkFor("x".repeat(43))).toBeNull();
    expect(await AuthService.resetLinkFor("../../etc")).toBeNull();
    // Only the hash is stored.
    expect(await prisma.passwordResetToken.count({ where: { tokenHash: token } })).toBe(0);

    // A newer link replaces the older one.
    await AuthService.requestPasswordReset({ email }, ip("1"));
    expect(await AuthService.resetLinkFor(token)).toBeNull();
    const latest = (await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: null, to: email, kind: "password.reset" }, orderBy: { createdAt: "desc" } })).text.match(/\/reset-password\/([A-Za-z0-9_-]{43})/)?.[1] as string;

    await expect(AuthService.resetPassword(latest, { password: "new-password-1", confirm: "different" })).rejects.toThrow();
    await expect(AuthService.resetPassword(latest, { password: "short", confirm: "short" })).rejects.toThrow();
    expect(await AuthService.resetPassword(latest, { password: "new-password-1", confirm: "new-password-1" })).toEqual({ email });

    expect(await AuthService.verifyCredentials(email, "old-password-1")).toBeNull();
    expect(await AuthService.verifyCredentials(email, "new-password-1")).toMatchObject({ id: user.id });
    expect(await AuthService.sessionValid(user.id, 0)).toBe(false); // old sessions end
    expect(await AuthService.sessionValid(user.id, 1)).toBe(true);
    await expect(AuthService.resetPassword(latest, { password: "again-password", confirm: "again-password" })).rejects.toBeInstanceOf(InvalidResetLinkError);
    expect(await prisma.emailMessage.count({ where: { tenantId: null, to: email, kind: "password.changed" } })).toBe(1);

    // Expired links don't work.
    await AuthService.requestPasswordReset({ email }, ip("2"), new Date(Date.now() - 2 * 3_600_000));
    const stale = (await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: null, to: email, kind: "password.reset" }, orderBy: { createdAt: "desc" } })).text.match(/\/reset-password\/([A-Za-z0-9_-]{43})/)?.[1] as string;
    expect(await AuthService.resetLinkFor(stale)).toBeNull();

    // Rate limited: three per address per hour (the fourth is silently dropped).
    const rl = `limit@${suffix}.test`;
    await prisma.user.create({ data: { email: rl, passwordHash: "x" } });
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await AuthService.requestPasswordReset({ email: rl }, ip("3"))).queued);
    expect(results).toEqual([true, true, true, false]);

    // System mail is sent as plain "NicheFlow".
    expect(fromHeader(null).name).toBe("NicheFlow");
    expect(fromHeader("Smile Dental").name).toBe("Smile Dental via NicheFlow");
  });

  // ── Quotes ─────────────────────────────────────────────────────────────────
  const shareToken = async (ctx: ServiceContext, id: string) => (await InvoiceService.shareLink(ctx, id)).url.split("/share/invoices/")[1] as string;

  it("lets the client accept a quote once: timeline, audit, automations, owner notified", async () => {
    const entity = await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, deletedAt: null } });
    await prisma.entity.update({ where: { id: entity.id }, data: { ownerId: staff.membershipId } });
    await AutomationService.upsert(owner, { name: "Book treatment", trigger: { type: "event", event: "quote.accepted" }, action: { type: "create_task", title: "Book the treatment", dueInDays: 1, priority: "HIGH" } });

    const q = await InvoiceService.create(owner, { kind: "QUOTE", entityId: entity.id, issuedAt: "2026-12-01", dueAt: "2099-01-31", taxRate: 0, lineItems: [{ description: "Implant", quantity: 1, unitPrice: 90000 }] });
    const token = await shareToken(owner, q.id);
    expect(await InvoiceService.publicView(token)).toMatchObject({ canRespond: true, expired: false });

    await expect(InvoiceService.respond(token, { decision: "accept", name: "A" }, ip("q"))).rejects.toThrow(); // name too short
    await expect(InvoiceService.respond("short", { decision: "accept", name: "Ana Client" }, ip("q"))).rejects.toThrow(/not found/i);

    const r = await InvoiceService.respond(token, { decision: "accept", name: "Ana Client", note: "Tuesdays work best" }, ip("q"));
    expect(r).toEqual({ status: "ACCEPTED", number: q.number });
    const view = await InvoiceService.detail(owner, q.id);
    expect(view).toMatchObject({ status: "ACCEPTED", response: { name: "Ana Client", note: "Tuesdays work best" } });
    expect(view?.sentAt).not.toBeNull(); // accepted from a never-sent draft link

    await expect(InvoiceService.respond(token, { decision: "decline", name: "Ana Client" }, ip("q"))).rejects.toThrow(/already accepted/);
    expect(await InvoiceService.publicView(token)).toMatchObject({ canRespond: false });

    const act = await prisma.activity.findFirst({ where: { tenantId: owner.tenantId, entityId: entity.id, body: { contains: `${q.number} accepted by Ana Client` } } });
    expect(act?.authorId).toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: owner.tenantId, resourceId: q.id, action: "update" }, orderBy: { createdAt: "desc" } });
    expect(audit).toMatchObject({ actorId: null, changes: { status: { from: "DRAFT", to: "ACCEPTED" }, respondedBy: "Ana Client", via: "share_link" } });
    expect(await prisma.task.findFirst({ where: { tenantId: owner.tenantId, title: "Book the treatment", entityId: entity.id } })).toMatchObject({ assigneeId: staff.membershipId, priority: "HIGH" });

    const feed = await NotificationService.list(staff);
    expect(feed.items[0]).toMatchObject({ type: "quote.responded", title: `${entity.name} accepted estimate ${q.number}`, path: `/w/${owner.slug}/invoices?tab=quotes&open=${q.id}` });
    expect(await prisma.emailMessage.count({ where: { tenantId: owner.tenantId, kind: "quote.responded", to: `s@${suffix}.test` } })).toBe(1);
    await prisma.entity.update({ where: { id: entity.id }, data: { ownerId: null } });
  });

  it("handles declines, expiry, invoices and staff-marked answers", async () => {
    const entity = await prisma.entity.update({
      where: { id: (await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, deletedAt: null } })).id },
      data: { ownerId: null },
    });
    const quote = (dueAt: string) => InvoiceService.create(owner, { kind: "QUOTE", entityId: entity.id, issuedAt: "2026-01-01", dueAt, taxRate: 0, lineItems: [{ description: "Cleaning", quantity: 1, unitPrice: 5000 }] });

    // Decline, no record owner → workspace owners/admins hear about it.
    const d = await quote("2099-01-01");
    await InvoiceService.send(owner, { id: d.id, to: "c@example.com" });
    const before = (await NotificationService.list(owner)).unread;
    await InvoiceService.respond(await shareToken(owner, d.id), { decision: "decline", name: "Carl Client" }, ip("d"));
    expect((await InvoiceService.detail(owner, d.id))?.status).toBe("DECLINED");
    expect((await NotificationService.list(owner)).unread).toBe(before + 1);
    // Staff can reopen a declined quote by sending it again.
    expect((await InvoiceService.setStatus(owner, { id: d.id, status: "SENT" })).status).toBe("SENT");

    // Expired: past its valid-until date in the workspace zone.
    const e = await quote("2026-01-10");
    const token = await shareToken(owner, e.id);
    expect(await InvoiceService.publicView(token)).toMatchObject({ canRespond: false, expired: true });
    await expect(InvoiceService.respond(token, { decision: "accept", name: "Late Client" }, ip("e"))).rejects.toThrow(/expired on 2026-01-10/);
    expect(quoteExpired(new Date("2026-01-10T12:00:00Z"), "UTC", new Date("2026-01-10T23:59:00Z"))).toBe(false);
    expect(quoteExpired(new Date("2026-01-10T12:00:00Z"), "Asia/Karachi", new Date("2026-01-10T20:00:00Z"))).toBe(true); // already the 11th there

    // An invoice's share link can't be "accepted".
    const inv = await InvoiceService.create(owner, { kind: "INVOICE", entityId: entity.id, issuedAt: "2026-01-01", dueAt: "2099-01-01", taxRate: 0, lineItems: [{ description: "X", quantity: 1, unitPrice: 1 }] });
    await expect(InvoiceService.respond(await shareToken(owner, inv.id), { decision: "accept", name: "Ivy Client" }, ip("i"))).rejects.toThrow(/not found/i);

    // Staff mark declined (no response details), then VOID.
    const s = await quote("2099-01-01");
    await InvoiceService.setStatus(staff, { id: s.id, status: "SENT" });
    expect((await InvoiceService.setStatus(staff, { id: s.id, status: "DECLINED" })).status).toBe("DECLINED");
    expect((await InvoiceService.detail(owner, s.id))?.response).toBeNull();
  });

  // ── Trash ──────────────────────────────────────────────────────────────────
  it("lists, restores (record before its deals) and purges deleted records", async () => {
    const deal = await prisma.deal.findFirstOrThrow({ where: { tenantId: owner.tenantId, deletedAt: null }, include: { entity: true } });
    await DealService.remove(manager, deal.id);
    await EntityService.remove(manager, deal.entityId);

    await expect(TrashService.list(staff)).rejects.toThrow();
    const list = await TrashService.list(manager);
    const e = list.items.find((i) => i.id === deal.entityId);
    const d = list.items.find((i) => i.id === deal.id);
    expect(e).toMatchObject({ type: "entity", title: deal.entity.name, deletedBy: "Max Manager", blockedBy: null });
    expect(d).toMatchObject({ type: "deal", title: deal.title, blockedBy: deal.entity.name });
    expect(new Date(e!.purgeAt).getTime() - new Date(e!.deletedAt).getTime()).toBe(30 * 86_400_000);
    expect(list.counts.entity).toBeGreaterThanOrEqual(1);
    expect((await TrashService.list(manager, { type: "deal" })).items.every((i) => i.type === "deal")).toBe(true);
    expect((await TrashService.list(other)).items.find((i) => i.id === deal.id)).toBeUndefined(); // other tenant

    await expect(TrashService.restore(manager, "deal", deal.id)).rejects.toThrow(/Restore that patient first/);
    await expect(TrashService.restore(other, "entity", deal.entityId)).rejects.toThrow(/not found/i);
    await expect(TrashService.restore(manager, "invoice", deal.entityId)).rejects.toThrow(/Unknown/);
    await TrashService.restore(manager, "entity", deal.entityId);
    await TrashService.restore(manager, "deal", deal.id);
    expect(await prisma.deal.findFirst({ where: { id: deal.id, deletedAt: null } })).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { tenantId: owner.tenantId, action: "restore", resourceId: { in: [deal.id, deal.entityId] } } })).toBe(2);
    await expect(TrashService.restore(manager, "deal", deal.id)).rejects.toThrow(/not found/i); // not in the Trash any more

    // Delete forever: admin+ only.
    await DealService.remove(manager, deal.id);
    await expect(TrashService.purge(manager, "deal", deal.id)).rejects.toThrow(/Only admins/);
    await TrashService.purge(owner, "deal", deal.id);
    expect(await prisma.deal.findUnique({ where: { id: deal.id } })).toBeNull();
    expect(await prisma.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: "purge", resourceId: deal.id } })).toMatchObject({ changes: { title: deal.title } });
  });

  it("won't restore a booking into a slot that was taken meanwhile", async () => {
    const entity = await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, deletedAt: null } });
    const slot = { startsAt: new Date("2099-03-03T09:00:00Z"), endsAt: new Date("2099-03-03T10:00:00Z"), assigneeId: owner.membershipId };
    const gone = await prisma.booking.create({ data: { tenantId: owner.tenantId, entityId: entity.id, title: "Old slot", ...slot, deletedAt: new Date() } });
    const taken = await prisma.booking.create({ data: { tenantId: owner.tenantId, entityId: entity.id, title: "New slot", ...slot } });
    await expect(TrashService.restore(owner, "booking", gone.id)).rejects.toThrow(/now taken by New slot/);
    await prisma.booking.update({ where: { id: taken.id }, data: { status: "CANCELLED" } });
    await TrashService.restore(owner, "booking", gone.id);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: gone.id } })).deletedAt).toBeNull();
  });
});
