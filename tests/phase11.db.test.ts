/** Deal CSV import and digest emails. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { DealImportService } from "@/server/services/deal-import.service";
import { DigestService } from "@/server/services/digest.service";
import { NotificationService } from "@/server/services/notification.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p11${Date.now().toString(36)}`;
const ZONE = "Asia/Karachi"; // UTC+5, no DST

run("Phase 11 (db)", () => {
  let owner: ServiceContext;
  let manager: ServiceContext;
  let staff: ServiceContext;
  let pipelineKey: string;
  let stages: Array<{ id: string; key: string; name: string; isWon: boolean }>;
  const tenants: string[] = [];

  beforeAll(async () => {
    __setRateLimitStore(null);
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner" } });
    const m = await prisma.user.create({ data: { email: `m@${suffix}.test`, name: "Max Manager" } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test`, name: "Sam Staff" } });
    const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `garage ${suffix}`, nicheKey: "garage", demoData: false });
    tenants.push(tenant.id);
    await prisma.tenant.update({ where: { id: tenant.id }, data: { timezone: ZONE } });
    owner = {
      tenantId: tenant.id, slug: tenant.slug, niche: "garage", terminology: tenant.terminology as ServiceContext["terminology"],
      membershipId: membership.id, role: "OWNER", timezone: ZONE,
    };
    const mm = await prisma.membership.create({ data: { tenantId: tenant.id, userId: m.id, role: "MANAGER" } });
    const sm = await prisma.membership.create({ data: { tenantId: tenant.id, userId: s.id, role: "STAFF" } });
    manager = { ...owner, membershipId: mm.id, role: "MANAGER" };
    staff = { ...owner, membershipId: sm.id, role: "STAFF" };
    const p = await prisma.pipeline.findFirstOrThrow({ where: { tenantId: tenant.id, isDefault: true }, include: { stages: { orderBy: { position: "asc" } } } });
    pipelineKey = p.key;
    // Required deal fields are covered by the lib tests; keep these rows short.
    await prisma.customFieldDefinition.updateMany({ where: { tenantId: tenant.id, target: "DEAL" }, data: { required: false } });
    stages = p.stages;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { in: [manager?.membershipId, staff?.membershipId].map((id) => `digest-preview:${id}`) } } });
    await prisma.$disconnect();
  });

  // ── Deal import ─────────────────────────────────────────────────────────────
  it("imports deals: links records by email, creates missing ones, places cards, skips repeats", async () => {
    const existing = await prisma.entity.create({ data: { tenantId: owner.tenantId, name: "Ayaan Khan", email: `ayaan@${suffix}.test`, customData: {} } });
    const first = stages[0];
    const second = stages[1];
    const won = stages.find((s) => s.isWon);
    if (!first || !second || !won) throw new Error("garage pipeline needs stages");
    const mapping = ["title", "value", "stage", "record_name", "record_email", "record_phone", "owner"];
    const rows = [
      ["Brake job", "15,000", "", "Ayaan Khan", `AYAAN@${suffix}.test`, "", ""],
      ["Oil change", "4500", second.name, "Bina Aziz", `bina@${suffix}.test`, "", `m@${suffix}.test`],
      ["Tyres", "20000", second.key, "Bina Aziz", `bina@${suffix}.test`, "", ""], // same new record, reused
      ["Oil change", "1", "", "Bina Aziz", `bina@${suffix}.test`, "", ""], // repeat in the file
      ["Paint", "x", "Nowhere", "", "", "", `ghost@${suffix}.test`],
    ];
    const base = { pipelineKey, mapping, rows, firstRow: 2, mode: "skip" as const, tag: `imp-${suffix}` };

    await expect(DealImportService.run(staff, { ...base, dryRun: true })).rejects.toThrow(/managers/);

    const dry = await DealImportService.run(manager, { ...base, dryRun: true });
    expect(dry.counts).toMatchObject({ ready: 3, duplicate: 1, error: 1, newRecords: 1 });
    expect(dry.results[4]?.message).toMatch(/Value: "x" is not a number.*No stage called "Nowhere".*No workspace member with the email ghost@/);
    expect(await prisma.deal.count({ where: { tenantId: owner.tenantId } })).toBe(0);

    const firstPos = (await prisma.deal.findFirst({ where: { stageId: second.id }, orderBy: { position: "desc" } }))?.position ?? 0;
    const real = await DealImportService.run(manager, { ...base, dryRun: false });
    expect(real.counts).toMatchObject({ created: 3, duplicate: 1, error: 1, newRecords: 1 });

    const deals = await prisma.deal.findMany({ where: { tenantId: owner.tenantId }, orderBy: { createdAt: "asc" }, include: { entity: true } });
    expect(deals.map((d) => [d.title, Number(d.value), d.stageId, d.entity.name])).toEqual([
      ["Brake job", 15000, first.id, "Ayaan Khan"],
      ["Oil change", 4500, second.id, "Bina Aziz"],
      ["Tyres", 20000, second.id, "Bina Aziz"],
    ]);
    expect(deals[0]?.entityId).toBe(existing.id);
    expect(deals[1]?.entityId).toBe(deals[2]?.entityId);
    expect(deals[1]?.ownerId).toBe(manager.membershipId);
    expect(deals[0]?.ownerId).toBe(manager.membershipId);
    expect((deals[2]?.position ?? 0) > (deals[1]?.position ?? 0) && (deals[1]?.position ?? 0) > firstPos).toBe(true);
    const bina = deals[1]?.entity;
    expect(bina).toMatchObject({ source: "import", tags: [`imp-${suffix}`], email: `bina@${suffix}.test` });
    expect(await prisma.auditLog.count({ where: { tenantId: owner.tenantId, action: "import", resourceType: "Deal" } })).toBe(1);
    // No events or activities from imports.
    expect(await prisma.webhookDelivery.count({ where: { tenantId: owner.tenantId } })).toBe(0);

    // Same file again: everything is a duplicate now.
    const again = await DealImportService.run(manager, { ...base, rows: rows.slice(0, 3), dryRun: true });
    expect(again.counts).toMatchObject({ duplicate: 3, ready: 0, newRecords: 0 });

    // Update mode: value and stage change; moving into the won stage closes the deal.
    const upd = await DealImportService.run(manager, { ...base, rows: [["Brake job", "17,500", won.name, "", `ayaan@${suffix}.test`, "", ""]], mode: "update", dryRun: false });
    expect(upd.counts).toMatchObject({ updated: 1 });
    const brake = await prisma.deal.findFirstOrThrow({ where: { id: deals[0]?.id } });
    expect([Number(brake.value), brake.stageId, brake.status, brake.closedAt !== null]).toEqual([17500, won.id, "WON", true]);
  });

  it("links by name only when unambiguous, and can refuse to create records", async () => {
    await prisma.entity.createMany({ data: [1, 2].map(() => ({ tenantId: owner.tenantId, name: `Twin ${suffix}`, customData: {} })) });
    await prisma.entity.create({ data: { tenantId: owner.tenantId, name: `Solo ${suffix}`, customData: {} } });
    const r = await DealImportService.run(manager, {
      pipelineKey, mapping: ["record_name", "value"], firstRow: 2, dryRun: true, createRecords: false,
      rows: [[`twin ${suffix}`, "1"], [`SOLO ${suffix}`, "2"], [`Nobody ${suffix}`, "3"]],
    });
    expect(r.results.map((x) => x.status)).toEqual(["error", "ready", "error"]);
    expect(r.results[0]?.message).toMatch(/2 vehicles are called/i);
    expect(r.results[2]?.message).toBe("No matching vehicle (by name)");
    await expect(DealImportService.run(manager, { pipelineKey: "nope", mapping: ["record_name"], rows: [["x"]], firstRow: 2 })).rejects.toThrow(/Pipeline/);
  });

  // ── Digests ─────────────────────────────────────────────────────────────────
  it("sends each member's digest once per period from 07:00 local, skipping empty ones", async () => {
    // Mon 2027-01-04. 01:30 UTC = 06:30 local; 02:30 UTC = 07:30 local.
    const before = new Date("2027-01-04T01:30:00Z");
    const after = new Date("2027-01-04T02:30:00Z");
    // Created in last week's window, so the manager's weekly digest has a number to report.
    const ent = await prisma.entity.create({ data: { tenantId: owner.tenantId, name: "Digest Dana", customData: {}, createdAt: new Date("2027-01-02T10:00:00Z") } });
    await prisma.task.createMany({
      data: [
        { tenantId: owner.tenantId, title: "Overdue thing", dueAt: new Date("2027-01-02T12:00:00Z"), dueAllDay: true, assigneeId: staff.membershipId, entityId: ent.id },
        { tenantId: owner.tenantId, title: "Today thing", dueAt: new Date("2027-01-04T12:00:00Z"), dueAllDay: true, assigneeId: staff.membershipId },
        { tenantId: owner.tenantId, title: "Done thing", dueAt: new Date("2027-01-04T12:00:00Z"), dueAllDay: true, assigneeId: staff.membershipId, completedAt: new Date() },
      ],
    });
    await prisma.booking.create({
      data: { tenantId: owner.tenantId, entityId: ent.id, title: "Inspection", startsAt: new Date("2027-01-04T05:00:00Z"), endsAt: new Date("2027-01-04T06:00:00Z"), assigneeId: staff.membershipId, customData: {} },
    });
    await NotificationService.setPrefs(owner, { digest: "off" });
    await NotificationService.setPrefs(manager, { digest: "weekly", email: { "task.due": false } });
    expect((await prisma.membership.findFirstOrThrow({ where: { id: manager.membershipId } })).notificationPrefs).toEqual({ email: { "task.due": false }, digest: "weekly" });

    const opts = { tenantIds: [owner.tenantId] };
    expect(await DigestService.runDue(before, opts)).toEqual({ sent: 0, skippedEmpty: 0, failed: 0 });

    const r1 = await DigestService.runDue(after, opts);
    // Staff: daily (default) with content. Manager: weekly on a Monday — sees last week's import numbers. Owner: off.
    expect(r1).toEqual({ sent: 2, skippedEmpty: 0, failed: 0 });
    const staffMail = await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: owner.tenantId, to: `s@${suffix}.test`, kind: "digest.daily" } });
    expect(staffMail.subject).toBe(`Today at garage ${suffix}: 1 overdue, 1 task due today, 1 appointment`.replace("task", owner.terminology.task.singular.toLowerCase()).replace("appointment", owner.terminology.booking.singular.toLowerCase()));
    expect(staffMail.text).toContain("Overdue thing — Digest Dana");
    expect(staffMail.text).toContain("10:00 |");
    expect(staffMail.text).not.toContain("Done thing");
    expect(staffMail.text).not.toContain("YESTERDAY"); // staff get no workspace numbers
    const mgrMail = await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: owner.tenantId, to: `m@${suffix}.test`, kind: "digest.weekly" } });
    expect(mgrMail.subject).toMatch(/^This week at /);
    expect(mgrMail.text).toContain("LAST 7 DAYS");
    expect(mgrMail.text).toMatch(/New vehicles: 1\b/i);
    expect(await prisma.emailMessage.count({ where: { tenantId: owner.tenantId, to: `o@${suffix}.test`, kind: { startsWith: "digest" } } })).toBe(0);

    // A second run in the same period sends nothing.
    expect(await DigestService.runDue(new Date("2027-01-04T05:00:00Z"), opts)).toEqual({ sent: 0, skippedEmpty: 0, failed: 0 });
    // Tuesday: the daily goes again, the weekly doesn't.
    await prisma.task.updateMany({ where: { tenantId: owner.tenantId }, data: { completedAt: new Date() } });
    await prisma.booking.deleteMany({ where: { tenantId: owner.tenantId } });
    await prisma.notification.updateMany({ where: { tenantId: owner.tenantId }, data: { readAt: new Date() } });
    const r2 = await DigestService.runDue(new Date("2027-01-05T02:30:00Z"), opts);
    expect(r2).toEqual({ sent: 0, skippedEmpty: 1, failed: 0 }); // staff: nothing to report → claimed, not sent
    expect((await prisma.membership.findFirstOrThrow({ where: { id: staff.membershipId } })).digestSentKey).toBe("d:2027-01-05");
  });

  it("'Email me one now' sends even when empty, without touching the schedule; 5 per hour", async () => {
    const before = (await prisma.membership.findFirstOrThrow({ where: { id: staff.membershipId } })).digestSentKey;
    const r = await DigestService.sendNow(staff);
    expect(r).toMatchObject({ to: `s@${suffix}.test`, frequency: "daily" });
    expect((await prisma.membership.findFirstOrThrow({ where: { id: staff.membershipId } })).digestSentKey).toBe(before);
    for (let i = 0; i < 4; i++) await DigestService.sendNow(staff);
    await expect(DigestService.sendNow(staff)).rejects.toThrow(/several digests/);
  });
});
