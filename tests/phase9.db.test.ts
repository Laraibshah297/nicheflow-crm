/** Notifications + email outbox, invoice sending/sharing, CSV import and the shared rate limiter. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import type { MailSender } from "@/server/email/transport";
import { AuthService } from "@/server/services/auth.service";
import { EmailDispatcher, EMAIL_MAX_ATTEMPTS } from "@/server/services/email-dispatcher";
import { EntityService } from "@/server/services/entity.service";
import { ImportService } from "@/server/services/import.service";
import { InvoiceService } from "@/server/services/invoice.service";
import { MaintenanceService } from "@/server/services/maintenance.service";
import { MemberService } from "@/server/services/member.service";
import { NotificationService } from "@/server/services/notification.service";
import { RateLimiter, __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TaskService } from "@/server/services/task.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p9${Date.now().toString(36)}`;

run("Phase 9 (db)", () => {
  let owner: ServiceContext;
  let manager: ServiceContext;
  let staff: ServiceContext;
  let other: ServiceContext;
  const tenants: string[] = [];

  beforeAll(async () => {
    __setRateLimitStore(null); // real Postgres store
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner" } });
    const m = await prisma.user.create({ data: { email: `m@${suffix}.test`, name: "Max Manager" } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test`, name: "Sam Staff" } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: nicheKey === "dental" });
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
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: suffix } } });
    await prisma.$disconnect();
  });

  const emails = (tenantId: string, kind?: string) => prisma.emailMessage.findMany({ where: { tenantId, ...(kind ? { kind } : {}) }, orderBy: { createdAt: "asc" } });

  it("notifies the assignee (in-app + email) but never the actor, and respects email opt-out", async () => {
    const before = await emails(owner.tenantId, "task.assigned");
    const task = await TaskService.create(owner, { title: "Call back Ana", priority: "HIGH", assigneeId: staff.membershipId, dueAt: "2027-01-05" });
    await TaskService.create(owner, { title: "Own task", priority: "LOW" }); // self-assigned: nothing

    const feed = await NotificationService.list(staff);
    expect(feed.unread).toBe(1);
    expect(feed.items[0]).toMatchObject({ type: "task.assigned", title: expect.stringContaining("Call back Ana"), path: `/w/${owner.slug}/tasks?open=${task.id}`, read: false });
    expect((await NotificationService.list(owner)).items).toHaveLength(0);

    const after = await emails(owner.tenantId, "task.assigned");
    expect(after).toHaveLength(before.length + 1);
    const mail = after[after.length - 1]!;
    expect(mail).toMatchObject({ to: `s@${suffix}.test`, status: "PENDING" });
    expect(mail.html).toContain(`/w/${owner.slug}/tasks?open=${task.id}`);
    expect(mail.text).toContain("Priority: High");

    // Opt out of task.assigned emails → still notified in-app, no email.
    await NotificationService.setPrefs(staff, { email: { "task.assigned": false } });
    expect((await NotificationService.prefs(staff))["task.assigned"]).toBe(false);
    await TaskService.update(owner, task.id, { title: "Call back Ana", priority: "HIGH", assigneeId: manager.membershipId });
    await TaskService.create(owner, { title: "Second", priority: "LOW", assigneeId: staff.membershipId });
    expect((await NotificationService.list(staff)).unread).toBe(2);
    expect(await emails(owner.tenantId, "task.assigned")).toHaveLength(before.length + 2); // only the manager's
    await expect(NotificationService.setPrefs(staff, { email: { "made.up": true } })).rejects.toThrow();

    // Mark read is scoped to the caller.
    const mine = (await NotificationService.list(staff)).items.map((i) => i.id);
    expect((await NotificationService.markRead(manager, mine)).updated).toBe(0);
    expect((await NotificationService.markRead(staff, mine.slice(0, 1))).updated).toBe(1);
    expect((await NotificationService.markRead(staff)).updated).toBe(1);
    expect((await NotificationService.list(staff)).unread).toBe(0);
  });

  it("notifies new owners of records and deals, and the assignee when a task falls due", async () => {
    const e = await EntityService.create(owner, { kind: "PERSON", name: "Hamza Ali", phone: "+92 300 7654321", ownerId: manager.membershipId, tags: [], customData: {} } as never);
    const mgr = await NotificationService.list(manager);
    expect(mgr.items.find((n) => n.type === "entity.assigned")?.path).toBe(`/w/${owner.slug}/entities?open=${e.id}`);

    const t = await TaskService.create(owner, { title: "Due soon", priority: "MEDIUM", assigneeId: manager.membershipId, dueAt: "2026-01-01" });
    await TaskService.emitDue(new Date(), { tenantIds: [owner.tenantId] });
    const due = (await NotificationService.list(manager)).items.find((n) => n.type === "task.due");
    expect(due?.path).toBe(`/w/${owner.slug}/tasks?open=${t.id}`);
    expect(await emails(owner.tenantId, "task.due")).toEqual(expect.arrayContaining([expect.objectContaining({ to: `m@${suffix}.test` })]));
  });

  it("emails invitations with the accept link", async () => {
    const inv = await MemberService.invite(owner, { email: `new@${suffix}.test`, role: "STAFF" });
    const mail = (await emails(owner.tenantId, "invite")).find((m) => m.to === `new@${suffix}.test`);
    expect(mail?.html).toContain(`/invite/${inv.token}`);
    expect(mail?.replyTo).toBe(`o@${suffix}.test`);
    expect(mail?.subject).toContain("Olivia Owner invited you");
  });

  it("dispatches the outbox: sent, retried, hard-bounced, workspace deleted", async () => {
    const sent: string[] = [];
    const ok: MailSender = async (m) => (sent.push(m.to), { ok: true, id: "<id@test>" });
    const s1 = await EmailDispatcher.run({ tenantId: owner.tenantId, send: ok, maxBatches: 10 });
    expect(s1.sent).toBeGreaterThan(0);
    expect(await prisma.emailMessage.count({ where: { tenantId: owner.tenantId, status: "PENDING" } })).toBe(0);
    expect((await emails(owner.tenantId))[0]).toMatchObject({ status: "SENT", providerId: "<id@test>", attempt: 1 });

    // transient failure → retry later; permanent → failed at once
    const retry = await prisma.emailMessage.create({ data: { tenantId: owner.tenantId, kind: "test", to: "a@b.test", subject: "x", html: "x", text: "x" } });
    const bounce = await prisma.emailMessage.create({ data: { tenantId: owner.tenantId, kind: "test", to: "bounce@b.test", subject: "x", html: "x", text: "x" } });
    const t0 = new Date(Date.now() + 5_000); // after the rows above were queued
    const flaky: MailSender = async (m) => (m.to.startsWith("bounce") ? { ok: false, error: "550 no such user", permanent: true } : { ok: false, error: "421 try later", permanent: false });
    await EmailDispatcher.run({ tenantId: owner.tenantId, send: flaky, now: () => t0 });
    const r = await prisma.emailMessage.findUniqueOrThrow({ where: { id: retry.id } });
    expect(r).toMatchObject({ status: "PENDING", attempt: 1, lastError: "421 try later" });
    expect(r.nextAttemptAt.getTime()).toBe(t0.getTime() + 60_000);
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: bounce.id } })).toMatchObject({ status: "FAILED", attempt: 1 });

    // retries run out after EMAIL_MAX_ATTEMPTS
    let clock = t0.getTime();
    for (let i = 1; i < EMAIL_MAX_ATTEMPTS; i++) {
      clock += 24 * 3_600_000;
      await EmailDispatcher.run({ tenantId: owner.tenantId, send: flaky, now: () => new Date(clock) });
    }
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: retry.id } })).toMatchObject({ status: "FAILED", attempt: EMAIL_MAX_ATTEMPTS });

    // deleted workspace: not sent
    const gone = await prisma.emailMessage.create({ data: { tenantId: other.tenantId, kind: "test", to: "x@y.test", subject: "x", html: "x", text: "x" } });
    await prisma.tenant.update({ where: { id: other.tenantId }, data: { deletedAt: new Date() } });
    await EmailDispatcher.run({ tenantId: other.tenantId, send: ok });
    expect(await prisma.emailMessage.findUniqueOrThrow({ where: { id: gone.id } })).toMatchObject({ status: "FAILED", lastError: expect.stringContaining("deleted") });
    expect(sent).not.toContain("x@y.test");
    await prisma.tenant.update({ where: { id: other.tenantId }, data: { deletedAt: null } });

    // housekeeping removes old delivered mail only
    const pruned = await MaintenanceService.prune(new Date(Date.now() + 31 * 86_400_000));
    expect(pruned.emails).toBeGreaterThan(0);
  });

  it("sends an invoice: draft → sent, email with share link, public view, void blocked", async () => {
    const entity = await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, deletedAt: null } });
    await prisma.entity.update({ where: { id: entity.id }, data: { email: null } });
    const inv = await InvoiceService.create(owner, { kind: "INVOICE", entityId: entity.id, issuedAt: "2026-12-01", dueAt: "2026-12-15", taxRate: 10, lineItems: [{ description: "Scaling <b>", quantity: 2, unitPrice: 1500 }] });

    await expect(InvoiceService.send(owner, { id: inv.id })).rejects.toThrow(/no email address/);
    const sent = await InvoiceService.send(owner, { id: inv.id, to: "Client@Example.com", message: "Thanks for visiting!" });
    expect(sent).toMatchObject({ status: "SENT", to: "client@example.com", shared: true });

    const mail = (await emails(owner.tenantId, "invoice.sent")).at(-1)!;
    expect(mail).toMatchObject({ to: "client@example.com", replyTo: `o@${suffix}.test` });
    expect(mail.subject).toBe(`Bill ${inv.number} from dental ${suffix}`);
    expect(mail.html).toContain("Scaling &lt;b&gt;");
    expect(mail.html).toContain("Thanks for visiting!");
    const token = mail.text.match(/\/share\/invoices\/([A-Za-z0-9_-]+)/)?.[1];
    expect(token).toBeTruthy();

    // same link every time, also from "Copy link"
    const link = await InvoiceService.shareLink(owner, inv.id);
    expect(link.url).toContain(`/share/invoices/${token}`);
    await expect(InvoiceService.shareLink(other, inv.id)).rejects.toThrow(); // another tenant

    const pub = await InvoiceService.publicView(token!);
    expect(pub).toMatchObject({ title: "Bill", workspace: { name: `dental ${suffix}` }, invoice: { number: inv.number, total: 3300 } });
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).viewedAt).not.toBeNull();
    expect(await InvoiceService.publicView("x".repeat(43))).toBeNull();
    expect(await InvoiceService.publicView("../etc")).toBeNull();

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: "send", resourceId: inv.id } });
    expect(audit?.changes).toMatchObject({ to: "client@example.com", status: { from: "DRAFT", to: "SENT" } });

    await InvoiceService.setStatus(owner, { id: inv.id, status: "VOID" });
    await expect(InvoiceService.send(owner, { id: inv.id, to: "client@example.com" })).rejects.toThrow(/void/i);
    expect((await InvoiceService.publicView(token!))?.invoice.status).toBe("VOID");

    // deleted record → link stops working
    await prisma.entity.update({ where: { id: entity.id }, data: { deletedAt: new Date() } });
    expect(await InvoiceService.publicView(token!)).toBeNull();
    await prisma.entity.update({ where: { id: entity.id }, data: { deletedAt: null } });
  });

  it("imports records: dry run, duplicates (skip/update), errors, staff forbidden, audit", async () => {
    await EntityService.create(owner, { kind: "PERSON", name: "Existing Person", email: "dup@clinic.test", phone: "+92 321 0000001", tags: ["old"], customData: {} } as never);
    const mapping = ["name", "email", "phone", "tags", "custom.gender", "custom.date_of_birth", "owner"];
    const rows = [
      ["Ayesha Raza", "ayesha@clinic.test", "+92 300 1111111", "vip", "female", "31/01/1990", `m@${suffix}.test`],
      ["Existing Again", "DUP@clinic.test", "", "", "", "", ""],
      ["Phone Dupe", "", "+923210000001", "", "", "", ""],
      ["", "noname@clinic.test", "", "", "", "", ""],
      ["Bad Gender", "", "", "", "Robot", "", ""],
      ["Ayesha Twin", "ayesha@clinic.test", "", "", "", "", ""],
      ["Unknown Owner", "", "", "", "", "", "ghost@nowhere.test"],
    ];
    const base = { mapping, rows, firstRow: 2, dateFormat: "dmy" as const, tag: "batch-1" };

    await expect(ImportService.run(staff, { ...base, mode: "skip", dryRun: true })).rejects.toThrow(/managers/i);
    await expect(ImportService.run(manager, { ...base, mapping: ["email"], mode: "skip", dryRun: true })).rejects.toThrow(/name/i);

    const dry = await ImportService.run(manager, { ...base, mode: "skip", dryRun: true });
    expect(dry.counts).toMatchObject({ ready: 1, duplicate: 3, error: 3 });
    expect(dry.results.map((r) => r.status)).toEqual(["ready", "duplicate", "duplicate", "error", "error", "duplicate", "error"]);
    expect(dry.results[3]?.message).toContain("Name is missing");
    expect(dry.results[4]?.message).toContain("Gender");
    expect(dry.results[5]?.message).toMatch(/earlier row/);
    expect(dry.results[6]?.message).toContain("ghost@nowhere.test");
    expect(await prisma.entity.count({ where: { tenantId: owner.tenantId, source: "import" } })).toBe(0);

    const real = await ImportService.run(manager, { ...base, mode: "update", dryRun: false });
    expect(real.counts).toMatchObject({ created: 1, updated: 2, error: 3, duplicate: 1 });
    const ayesha = await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, email: "ayesha@clinic.test" } });
    expect(ayesha).toMatchObject({ source: "import", ownerId: manager.membershipId, tags: ["vip", "batch-1"], customData: { gender: "Female", date_of_birth: "1990-01-31" } });
    const existing = await prisma.entity.findFirstOrThrow({ where: { tenantId: owner.tenantId, email: "dup@clinic.test" } });
    expect(existing.name).toBe("Phone Dupe"); // matched twice (email row, then phone row): last write wins
    expect(existing.tags).toEqual(["old", "batch-1"]);
    expect(await prisma.notification.count({ where: { tenantId: owner.tenantId, type: "entity.assigned", title: { contains: "Ayesha" } } })).toBe(0); // imports don't notify

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: "import" }, orderBy: { createdAt: "desc" } });
    expect(audit?.changes).toMatchObject({ created: 1, updated: 2, mode: "update", tag: "batch-1", rows: "2-8" });

    // required custom field must be mapped and filled
    await prisma.customFieldDefinition.updateMany({ where: { tenantId: owner.tenantId, key: "insurance_policy_no" }, data: { required: true } });
    await expect(ImportService.run(manager, { ...base, mode: "create", dryRun: true })).rejects.toThrow(/Policy Number is required/);
    const req = await ImportService.run(manager, { mapping: ["name", "custom.insurance_policy_no"], rows: [["A", ""], ["B", "P-9"]], firstRow: 2, mode: "create", dryRun: true });
    expect(req.results.map((r) => r.status)).toEqual(["error", "ready"]);
    await prisma.customFieldDefinition.updateMany({ where: { tenantId: owner.tenantId, key: "insurance_policy_no" }, data: { required: false } });
  });

  it("rate-limits with a shared Postgres window, and locks sign-in after repeated failures", async () => {
    const key = `test:${suffix}`;
    const now = Date.UTC(2026, 11, 16, 10, 0, 30);
    for (let i = 1; i <= 3; i++) expect((await RateLimiter.hit(key, 3, 60_000, now)).ok).toBe(true);
    const over = await RateLimiter.hit(key, 3, 60_000, now);
    expect(over).toMatchObject({ ok: false, count: 4, remaining: 0, resetSec: 30 });
    expect((await RateLimiter.check(key, 3, 60_000, now)).ok).toBe(false);
    expect((await RateLimiter.hit(key, 3, 60_000, now + 60_000)).count).toBe(1); // next window
    await RateLimiter.reset(key);
    expect((await RateLimiter.check(key, 3, 60_000, now + 60_000)).count).toBe(0);

    const email = `lock-${suffix}@x.test`;
    const ip = `ip-${suffix}`;
    expect(await AuthService.loginBlocked(email, ip)).toBe(false);
    for (let i = 0; i < 10; i++) await AuthService.recordLoginFailure(email, ip);
    expect(await AuthService.loginBlocked(email, ip)).toBe(true);
    expect(await AuthService.loginBlocked(`other-${suffix}@x.test`, `ip2-${suffix}`)).toBe(false);
    await AuthService.clearLoginFailures(email);
    expect(await AuthService.loginBlocked(email, ip)).toBe(false);
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: suffix } } });
  });
});
