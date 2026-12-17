/** Booking CSV import. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { localParts } from "@/lib/time";
import { BookingImportService } from "@/server/services/booking-import.service";
import { PlanService } from "@/server/services/plan.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p18${Date.now().toString(36)}`;
const TZ = "Asia/Karachi";
const NOW = new Date("2027-03-10T06:00:00Z"); // 11:00 in Karachi

run("Phase 18 booking import (db)", () => {
  let ctx: ServiceContext;
  let staff: ServiceContext;
  let dentistId: string;
  let ayeshaId: string;
  const tenants: string[] = [];

  beforeAll(async () => {
    __setRateLimitStore(null);
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner" } });
    const d = await prisma.user.create({ data: { email: `dr@${suffix}.test`, name: "Dr Dani" } });
    const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `Import ${suffix}`, nicheKey: "dental", timezone: TZ, demoData: false });
    tenants.push(tenant.id);
    await prisma.tenant.update({ where: { id: tenant.id }, data: { plan: "business", planTrial: false, planUntil: null } });
    const dm = await prisma.membership.create({ data: { tenantId: tenant.id, userId: d.id, role: "STAFF" } });
    dentistId = dm.id;
    ctx = { tenantId: tenant.id, slug: tenant.slug, niche: "dental", terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER", timezone: TZ };
    staff = { ...ctx, membershipId: dm.id, role: "STAFF" };
    ayeshaId = (await prisma.entity.create({ data: { tenantId: tenant.id, name: "Ayesha Khan", email: `ayesha@${suffix}.test` } })).id;
    // Dr Dani is busy 15:00–16:00 Karachi on 2027-03-12.
    await prisma.booking.create({ data: { tenantId: tenant.id, entityId: ayeshaId, title: "Existing", startsAt: new Date("2027-03-12T10:00:00Z"), endsAt: new Date("2027-03-12T11:00:00Z"), assigneeId: dm.id } });
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  const mapping = ["date", "start_time", "end_time", "record_name", "record_email", "status", "assignee", "resource", "custom.procedure"];
  const rows = [
    ["2027-03-12", "09:00", "09:45", "Ayesha Khan", `ayesha@${suffix}.test`, "confirmed", `dr@${suffix}.test`, "chair 1", "Cleaning"], // 2: existing record, future
    ["2027-03-12", "15:30", "16:00", "Bilal Ahmed", `bilal@${suffix}.test`, "", `dr@${suffix}.test`, "", ""], // 3: clashes with Dr Dani
    ["2026-11-02", "10:00", "10:30", "Cara Old", "", "attended", `dr@${suffix}.test`, "", "Filling"], // 4: history, new record by name
    ["2027-03-12", "09:00", "09:45", "Ayesha Khan", `ayesha@${suffix}.test`, "", "", "", ""], // 5: same record + start as row 2
    ["2027-03-13", "10:00", "10:30", "Dan", "", "", `ghost@${suffix}.test`, "Chair 9", ""], // 6: unknown member and resource
    ["2026-11-03", "11:00", "11:30", "Cara Old", "", "no show", "", "", ""], // 7: same new record as row 4
  ];
  const base = { mapping, rows, firstRow: 2, mode: "skip" as const, dateFormat: "ymd" as const, tag: "old-system" };

  it("is for managers and above", async () => {
    await expect(BookingImportService.run(staff, { ...base, dryRun: true }, NOW)).rejects.toThrow(/managers/);
  });

  it("checks rows without writing anything", async () => {
    const dry = await BookingImportService.run(ctx, { ...base, dryRun: true }, NOW);
    expect(dry.results.map((r) => r.status)).toEqual(["ready", "error", "ready", "duplicate", "error", "ready"]);
    expect(dry.results[1]?.message).toBe("Dr Dani is already booked 15:00–16:00 (Existing · Ayesha Khan)");
    expect(dry.results[4]?.message).toContain(`No workspace member with the email ghost@${suffix}.test`);
    expect(dry.results[4]?.message).toContain('Unknown resource "Chair 9"');
    expect(dry.counts).toMatchObject({ ready: 3, error: 2, duplicate: 1, newRecords: 1 });
    expect(await prisma.booking.count({ where: { tenantId: ctx.tenantId, source: "import" } })).toBe(0);
  });

  it("imports in the workspace time zone, links or creates records, and audits", async () => {
    const real = await BookingImportService.run(ctx, { ...base, dryRun: false }, NOW);
    expect(real.counts).toMatchObject({ created: 3, error: 2, duplicate: 1, newRecords: 1 });
    const imported = await prisma.booking.findMany({ where: { tenantId: ctx.tenantId, source: "import" }, orderBy: { startsAt: "asc" }, include: { entity: true } });
    expect(imported.map((b) => [b.entity.name, b.status, localParts(b.startsAt, TZ).time, (b.endsAt.getTime() - b.startsAt.getTime()) / 60_000])).toEqual([
      ["Cara Old", "COMPLETED", "10:00", 30],
      ["Cara Old", "NO_SHOW", "11:00", 30],
      ["Ayesha Khan", "CONFIRMED", "09:00", 45],
    ]);
    const ayesha = imported[2];
    expect(ayesha).toMatchObject({ entityId: ayeshaId, assigneeId: dentistId, resource: "Chair 1", customData: { procedure: "Cleaning" }, title: "Appointment" });
    expect(ayesha?.startsAt.toISOString()).toBe("2027-03-12T04:00:00.000Z");
    expect(imported[0]?.entityId).toBe(imported[1]?.entityId);
    expect(imported[0]?.entity).toMatchObject({ source: "import", tags: ["old-system"] });
    expect(await prisma.auditLog.count({ where: { tenantId: ctx.tenantId, resourceType: "Booking", action: "import" } })).toBe(1);
    // No events or emails.
    expect(await prisma.webhookDelivery.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect(await prisma.emailMessage.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
  });

  it("skips what's already there, or updates it", async () => {
    const again = await BookingImportService.run(ctx, { ...base, dryRun: true }, NOW);
    expect(again.results.map((r) => r.status)).toEqual(["duplicate", "error", "duplicate", "duplicate", "error", "duplicate"]);
    const upd = await BookingImportService.run(ctx, { ...base, rows: [["2027-03-12", "09:00", "10:00", "Ayesha Khan", `ayesha@${suffix}.test`, "cancelled", "", "", "Whitening"]], mode: "update", dryRun: false }, NOW);
    expect(upd.counts).toMatchObject({ updated: 1 });
    const b = await prisma.booking.findFirstOrThrow({ where: { tenantId: ctx.tenantId, entityId: ayeshaId, source: "import" } });
    expect(b).toMatchObject({ status: "CANCELLED", assigneeId: dentistId, customData: { procedure: "Whitening" } });
    expect((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000).toBe(60);
  });

  it("history doesn't use the monthly allowance; future rows do", async () => {
    // The real clock: imported rows were created now, and the past ones start before that.
    const used = (await PlanService.overview(ctx.tenantId)).usage.bookingsPerMonth.used;
    expect(used).toBe(2); // the existing booking + the future import, not the two from 2026
    await prisma.tenant.update({ where: { id: ctx.tenantId }, data: { plan: "free" } });
    await prisma.booking.createMany({ data: Array.from({ length: 98 }, (_, i) => ({ tenantId: ctx.tenantId, entityId: ayeshaId, title: `F${i}`, startsAt: NOW, endsAt: NOW })) });
    const r = await BookingImportService.run(ctx, { ...base, rows: [["2026-01-05", "09:00", "", "Eve", "", "", "", "", ""], ["2099-01-05", "09:00", "", "Eve", "", "", "", "", ""]], dryRun: true }, new Date());
    expect(r.results.map((x) => x.status)).toEqual(["ready", "error"]);
    expect(r.results[1]?.message).toMatch(/^Plan limit: The Free plan includes 100 bookings this month/);
  });
});
