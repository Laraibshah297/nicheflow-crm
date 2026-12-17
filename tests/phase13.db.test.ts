/** Client booking reminders, confirm from the link, calendar file. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encryptSecret, newToken, sha256Hex } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { BookingReminderService } from "@/server/services/booking-reminder.service";
import { BookingService } from "@/server/services/booking.service";
import { PublicBookingService } from "@/server/services/public-booking.service";
import { __setRateLimitStore } from "@/server/services/rate-limit.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `p13${Date.now().toString(36)}`;
const H = 3_600_000;
const NOW = new Date(Date.now() + 365 * 24 * H); // a year out: no other data is in the window
const at = (hours: number) => new Date(NOW.getTime() + hours * H);

run("Phase 13 booking reminders (db)", () => {
  let owner: ServiceContext;
  let other: ServiceContext;
  const tenants: string[] = [];
  let withEmail: string;
  let noEmail: string;

  const booking = (ctx: ServiceContext, o: { title: string; entityId?: string; startsIn: number; createdAgo?: number; status?: "SCHEDULED" | "CONFIRMED" | "CANCELLED"; source?: string; resource?: string }) =>
    prisma.booking.create({
      data: {
        tenantId: ctx.tenantId, entityId: o.entityId ?? withEmail, title: o.title, startsAt: at(o.startsIn), endsAt: at(o.startsIn + 0.5),
        status: o.status ?? "SCHEDULED", source: o.source ?? null, resource: o.resource ?? null, createdAt: at(-(o.createdAgo ?? 48)),
      },
    });

  beforeAll(async () => {
    __setRateLimitStore(null);
    const o = await prisma.user.create({ data: { email: `o@${suffix}.test`, name: "Olivia Owner" } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(o.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: false });
      tenants.push(tenant.id);
      // The test clock is a year out, past the 14-day trial: put both on a plan with reminders.
      await prisma.tenant.update({ where: { id: tenant.id }, data: { plan: "business", planTrial: false, planUntil: null } });
      return { tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER" as const, timezone: "UTC" };
    };
    owner = await mk("dental");
    other = await mk("garage");
    await BookingReminderService.save(owner, { enabled: true, hoursBefore: 24, note: "Call us to reschedule." });
    await prisma.webhookEndpoint.create({ data: { tenantId: owner.tenantId, url: "https://example.test/hook", events: ["appointment.reminder_due", "appointment.updated"], secretEnc: "x" } });
    withEmail = (await prisma.entity.create({ data: { tenantId: owner.tenantId, name: "Zara Khan", email: `zara@${suffix}.test`, phone: "+92 300 0000000" } })).id;
    noEmail = (await prisma.entity.create({ data: { tenantId: owner.tenantId, name: "Omar Phone", phone: "+92 300 1111111" } })).id;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: { contains: suffix } } });
    await prisma.$disconnect();
  });

  it("saves the config with an audit row", async () => {
    expect(await BookingReminderService.get(owner)).toEqual({ enabled: true, hoursBefore: 24, note: "Call us to reschedule." });
    expect(await prisma.auditLog.count({ where: { tenantId: owner.tenantId, resourceType: "BookingReminders", action: "settings_change" } })).toBe(1);
    await expect(BookingReminderService.save(owner, { enabled: true, hoursBefore: 500 })).rejects.toThrow();
  });

  it("reminds due bookings once: email + activity + webhook, and a webhook alone without an email", async () => {
    const due = await booking(owner, { title: "Due", startsIn: 10 });
    // Made by staff an hour ago, inside the window (source null): still reminded.
    const staffRecent = await booking(owner, { title: "Staff recent", startsIn: 5, createdAgo: 1 });
    const later = await booking(owner, { title: "Later", startsIn: 30 });
    const fresh = await booking(owner, { title: "Fresh", startsIn: 10, createdAgo: 0.1 });
    const onlineInside = await booking(owner, { title: "Online inside", startsIn: 10, createdAgo: 2, source: "booking_page" });
    const onlineBefore = await booking(owner, { title: "Online before", startsIn: 11, createdAgo: 72, source: "booking_page" });
    const cancelled = await booking(owner, { title: "Cancelled", startsIn: 10, status: "CANCELLED" });
    const past = await booking(owner, { title: "Past", startsIn: -1 });
    const phoneOnly = await booking(owner, { title: "Phone only", entityId: noEmail, startsIn: 12 });
    const otherEntity = await prisma.entity.create({ data: { tenantId: other.tenantId, name: "Not mine", email: `x@${suffix}.test` } });
    const off = await booking(other, { title: "Reminders off", entityId: otherEntity.id, startsIn: 10 });

    const r = await BookingReminderService.runDue(NOW, { tenantIds: tenants });
    expect(r).toEqual({ reminded: 4, emailed: 3 });
    const stamped = await prisma.booking.findMany({ where: { tenantId: { in: tenants }, reminderSentAt: { not: null } }, select: { id: true } });
    expect(stamped.map((s) => s.id).sort()).toEqual([due.id, staffRecent.id, onlineBefore.id, phoneOnly.id].sort());
    for (const b of [later, fresh, onlineInside, cancelled, past, off]) expect(stamped.map((s) => s.id)).not.toContain(b.id);

    const mails = await prisma.emailMessage.findMany({ where: { tenantId: owner.tenantId, kind: "booking.reminder" } });
    expect(mails).toHaveLength(3);
    expect(mails.every((m) => m.to === `zara@${suffix}.test`)).toBe(true);
    expect(mails[0].text).toContain("Call us to reschedule.");
    expect(await prisma.activity.count({ where: { tenantId: owner.tenantId, body: { contains: "reminder emailed" } } })).toBe(3);

    const events = await prisma.webhookDelivery.findMany({ where: { tenantId: owner.tenantId, event: "appointment.reminder_due" } });
    expect(events).toHaveLength(4);
    const phoneEvt = events.map((e) => e.payload as { data: { booking: { id: string }; reminder: { emailed: boolean; manageUrl: string; hoursBefore: number } } }).find((p) => p.data.booking.id === phoneOnly.id);
    expect(phoneEvt?.data.reminder).toMatchObject({ emailed: false, hoursBefore: 24 });
    expect(phoneEvt?.data.reminder.manageUrl).toMatch(/\/book\/[a-z0-9-]+\/manage\/[A-Za-z0-9_-]{43}$/);

    expect(await BookingReminderService.runDue(NOW, { tenantIds: tenants })).toEqual({ reminded: 0, emailed: 0 });
  });

  it("reuses an existing manage link, and the link lets the client confirm and download the calendar file", async () => {
    const token = newToken();
    const b = await booking(owner, { title: "Linked", startsIn: 20 });
    await prisma.booking.update({ where: { id: b.id }, data: { manageTokenHash: sha256Hex(token), manageTokenEnc: encryptSecret(token) } });
    await BookingReminderService.runDue(NOW, { tenantIds: tenants });
    const mail = await prisma.emailMessage.findFirstOrThrow({ where: { tenantId: owner.tenantId, kind: "booking.reminder", text: { contains: "Linked" } } });
    expect(mail.text).toContain(`/manage/${token}`);
    expect(mail.text).toContain("add it to your calendar");

    const ics = await PublicBookingService.calendar(token);
    expect(ics?.body).toContain("STATUS:TENTATIVE");
    expect(ics?.filename).toBe("linked.ics");

    // The manage page is checked against real time; use a far-future booking.
    expect((await PublicBookingService.manage(token, NOW))?.confirmable).toBe(true);
    expect(await PublicBookingService.confirm(token, `10.${suffix}.1`, NOW)).toEqual({ status: "CONFIRMED" });
    expect(await PublicBookingService.confirm(token, `10.${suffix}.1`, NOW)).toEqual({ status: "CONFIRMED" }); // idempotent
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).status).toBe("CONFIRMED");
    expect(await prisma.activity.count({ where: { tenantId: owner.tenantId, body: { contains: "confirmed online by the client" } } })).toBe(1);
    expect(await prisma.notification.count({ where: { tenantId: owner.tenantId, type: "booking.requested", title: { contains: "confirmed Linked" } } })).toBe(1);
    const upd = await prisma.webhookDelivery.findFirstOrThrow({ where: { tenantId: owner.tenantId, event: "appointment.updated" } });
    expect((upd.payload as { data: { source: string; changes: unknown } }).data).toMatchObject({ source: "client", changes: { status: ["SCHEDULED", "CONFIRMED"] } });
    expect((await PublicBookingService.calendar(token))?.body).toContain("STATUS:CONFIRMED");

    await PublicBookingService.cancel(token, {}, `10.${suffix}.2`, NOW);
    await expect(PublicBookingService.confirm(token, `10.${suffix}.3`, NOW)).rejects.toThrow(/can't be confirmed/);
    expect((await PublicBookingService.calendar(token))?.body).toContain("STATUS:CANCELLED");
  });

  it("moving a booking clears its reminder so the new time gets one", async () => {
    const created = await BookingService.create(owner, { entityId: withEmail, title: "Movable", date: "2031-01-06", startTime: "10:00", durationMinutes: 30 });
    await prisma.booking.update({ where: { id: created.id }, data: { reminderSentAt: new Date() } });
    await BookingService.update(owner, created.id, { entityId: withEmail, title: "Movable (renamed)", date: "2031-01-06", startTime: "10:00", durationMinutes: 30, status: "SCHEDULED" });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: created.id } })).reminderSentAt).not.toBeNull();
    await BookingService.update(owner, created.id, { entityId: withEmail, title: "Movable (renamed)", date: "2031-01-07", startTime: "11:00", durationMinutes: 30, status: "SCHEDULED" });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: created.id } })).reminderSentAt).toBeNull();
    expect((await BookingService.detail(owner, created.id))?.reminderSentAt).toBeNull();
  });
});
