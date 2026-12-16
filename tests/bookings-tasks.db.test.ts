/** BookingService + TaskService against a real DB: time zones, conflicts, events, task.due. Needs DATABASE_URL. */
import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { BookingService } from "@/server/services/booking.service";
import { EntityService } from "@/server/services/entity.service";
import { TaskService } from "@/server/services/task.service";
import { TenantService } from "@/server/services/tenant.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `b${Date.now().toString(36)}`;

run("Bookings & tasks (db)", () => {
  let dental: ServiceContext;
  let garage: ServiceContext;
  let staff: ServiceContext;
  let patientId: string;

  beforeAll(async () => {
    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    const s = await prisma.user.create({ data: { email: `s@${suffix}.test` } });
    const mk = async (nicheKey: "dental" | "garage") => {
      const { tenant, membership } = await TenantService.createWorkspace(u.id, { name: `${nicheKey} ${suffix}`, nicheKey, demoData: false });
      await prisma.tenant.update({ where: { id: tenant.id }, data: { timezone: "Asia/Karachi" } });
      return {
        tenantId: tenant.id, slug: tenant.slug, niche: nicheKey, terminology: tenant.terminology as ServiceContext["terminology"],
        membershipId: membership.id, role: "OWNER" as const, timezone: "Asia/Karachi",
      };
    };
    dental = await mk("dental");
    garage = await mk("garage");
    const sm = await prisma.membership.create({ data: { tenantId: dental.tenantId, userId: s.id, role: "STAFF" } });
    staff = { ...dental, membershipId: sm.id, role: "STAFF" };
    await prisma.webhookEndpoint.create({ data: { tenantId: dental.tenantId, url: "https://example.test/hook", events: ["*"], secretEnc: "x" } });
    patientId = (await EntityService.create(dental, { name: "Ayesha Calendar", customData: {} })).id;
  });

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: [dental.tenantId, garage.tenantId] } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  const events = (event: string) => prisma.webhookDelivery.findMany({ where: { tenantId: dental.tenantId, event }, orderBy: { createdAt: "asc" } });

  it("stores wall-clock times in the workspace zone and emits appointment.scheduled", async () => {
    const b = await BookingService.create(dental, { entityId: patientId, title: "Scaling", date: "2027-03-01", startTime: "10:00", durationMinutes: 45, resource: "Chair 1" });
    expect(b.startsAt).toBe("2027-03-01T05:00:00.000Z");
    expect(b.endTime).toBe("10:45");
    expect(b.assignee?.id).toBe(dental.membershipId);
    const [evt] = await events("appointment.scheduled");
    expect(evt.payload).toMatchObject({ data: { booking: { id: b.id, status: "SCHEDULED" }, entity: { id: patientId } } });
    expect(await prisma.activity.count({ where: { entityId: patientId, type: "SYSTEM", body: { contains: "Scaling" } } })).toBe(1);
  });

  it("rejects overlaps on the same resource or assignee, but not after cancellation", async () => {
    await expect(
      BookingService.create(dental, { entityId: patientId, title: "Clash", date: "2027-03-01", startTime: "10:30", durationMinutes: 30, resource: "Chair 1", assigneeId: staff.membershipId }),
    ).rejects.toThrow(/already booked 10:00–10:45/);
    // Back-to-back is fine.
    const next = await BookingService.create(dental, { entityId: patientId, title: "Polish", date: "2027-03-01", startTime: "10:45", durationMinutes: 15, resource: "Chair 1" });
    await BookingService.setStatus(dental, { id: next.id, status: "CANCELLED" });
    const again = await BookingService.create(dental, { entityId: patientId, title: "Polish again", date: "2027-03-01", startTime: "10:45", durationMinutes: 15, resource: "Chair 1" });
    // Restoring the cancelled one now clashes.
    await expect(BookingService.setStatus(dental, { id: next.id, status: "SCHEDULED" })).rejects.toThrow(/already booked/);
    expect((await events("appointment.cancelled")).some((d) => (d.payload as { data: { booking: { id: string } } }).data.booking.id === next.id)).toBe(true);
    await BookingService.remove(dental, again.id);
  });

  it("keeps bookings tenant-scoped and validates cross-tenant links", async () => {
    await expect(BookingService.create(garage, { entityId: patientId, title: "x", date: "2027-03-02", startTime: "09:00", durationMinutes: 30 })).rejects.toThrow(/not found/i);
    const week = await BookingService.week(garage, { week: "2027-03-01" });
    expect(week.bookings).toHaveLength(0);
    const mine = await BookingService.week(dental, { week: "2027-03-03" });
    expect(mine.weekStart).toBe("2027-03-01");
    expect(mine.bookings.map((b) => b.title)).toContain("Scaling");
  });

  it("emits appointment.updated with the moved times", async () => {
    const b = await BookingService.create(dental, { entityId: patientId, title: "Checkup", date: "2027-03-05", startTime: "15:00", durationMinutes: 30 });
    await BookingService.update(dental, b.id, { entityId: patientId, title: "Checkup", date: "2027-03-05", startTime: "16:00", durationMinutes: 30 });
    const upd = (await events("appointment.updated")).at(-1);
    expect(upd?.payload).toMatchObject({ data: { booking: { id: b.id, startsAt: "2027-03-05T11:00:00.000Z" } } });
  });

  it("stores all-day tasks at noon UTC and timed tasks at the exact instant", async () => {
    const allDay = await TaskService.create(dental, { title: "Recall", dueAt: "2027-01-05" });
    expect(allDay).toMatchObject({ dueAt: "2027-01-05T12:00:00.000Z", dueAllDay: true, dueDate: "2027-01-05", dueTime: null });
    const timed = await TaskService.create(dental, { title: "Call lab", dueAt: "2027-01-05", dueTime: "09:30" });
    expect(timed).toMatchObject({ dueAt: "2027-01-05T04:30:00.000Z", dueAllDay: false, dueDate: "2027-01-05", dueTime: "09:30" });
    await expect(TaskService.create(dental, { title: "Bad", dueTime: "09:30" })).rejects.toThrow();
  });

  it("lets staff complete visible tasks but not reassign or delete others'", async () => {
    const task = await TaskService.create(dental, { title: "Owner task", entityId: patientId });
    await expect(TaskService.update(staff, task.id, { title: "Owner task", assigneeId: "", entityId: patientId })).rejects.toThrow(/reassign/);
    // Taking a task yourself is allowed.
    const mine = await TaskService.create(dental, { title: "Take me", entityId: patientId });
    expect((await TaskService.update(staff, mine.id, { title: "Take me", assigneeId: staff.membershipId, entityId: patientId })).assignee?.id).toBe(staff.membershipId);
    await expect(TaskService.remove(staff, task.id)).rejects.toThrow(/delete/);
    await TaskService.setCompleted(staff, task.id, true);
    const done = await TaskService.list(dental, { view: "done" });
    expect(done.groups[0].tasks.map((t) => t.id)).toContain(task.id);
    await expect(TaskService.setCompleted(garage, task.id, false)).rejects.toThrow(/not found/i);
  });

  it("emits task.due once: timed an hour ahead, all-day at 09:00 local", async () => {
    const only = { tenantIds: [dental.tenantId] };
    const mk = (title: string, dueAt: string, dueAllDay: boolean) =>
      prisma.task.create({ data: { tenantId: dental.tenantId, title, dueAt: new Date(dueAt), dueAllDay, assigneeId: dental.membershipId } });
    // 2030-06-10 09:00 Karachi = 04:00 UTC.
    const a = await mk("Timed 10:30 local", "2030-06-10T05:30:00Z", false);
    const b = await mk("Timed 14:00 local", "2030-06-10T09:00:00Z", false);
    const c = await mk("All-day", "2030-06-10T12:00:00Z", true);
    const other = await prisma.task.create({ data: { tenantId: garage.tenantId, title: "Other tenant", dueAt: new Date("2030-06-10T05:00:00Z"), dueAllDay: false } });
    const mine = new Set([a.id, b.id, c.id]);
    const ids = async () => (await events("task.due")).map((d) => (d.payload as { data: { task: { id: string } } }).data.task.id).filter((id) => mine.has(id));

    await TaskService.emitDue(new Date("2030-06-10T03:59:00Z"), only);
    expect(await ids()).toEqual([]);
    await TaskService.emitDue(new Date("2030-06-10T04:31:00Z"), only);
    expect(new Set(await ids())).toEqual(new Set([a.id, c.id]));
    await TaskService.emitDue(new Date("2030-06-10T08:01:00Z"), only);
    const emitted = await ids();
    expect(emitted.filter((id) => id === a.id)).toHaveLength(1);
    expect(emitted).toContain(b.id);
    expect((await prisma.task.findUniqueOrThrow({ where: { id: other.id } })).dueNotifiedAt).toBeNull();
    const payload = (await events("task.due")).find((d) => (d.payload as { data: { task: { id: string } } }).data.task.id === a.id)?.payload;
    expect(payload).toMatchObject({ data: { task: { title: "Timed 10:30 local", allDay: false }, assignee: { id: dental.membershipId } } });

    // Moving the due date re-arms the notification.
    await TaskService.update(dental, a.id, { title: "Timed 10:30 local", dueAt: "2030-06-11", dueTime: "10:30", assigneeId: dental.membershipId });
    expect((await prisma.task.findFirstOrThrow({ where: { id: a.id, tenantId: dental.tenantId } })).dueNotifiedAt).toBeNull();
  });
});
