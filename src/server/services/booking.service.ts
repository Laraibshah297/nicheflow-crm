import type { BookingStatus } from "@prisma/client";
import { formatDate } from "@/lib/format";
import { can, ForbiddenError } from "@/lib/rbac";
import { addDaysIso, isIsoDate, localParts, todayIn, weekStart, zonedToUtc } from "@/lib/time";
import { ACTIVE_BOOKING_STATUSES, BOOKING_STATUS_LABEL, bookingStatusSchema, buildBookingFormSchema, type BookingInput } from "@/lib/validation/bookings";
import { activityRepository } from "@/server/repositories/activity.repository";
import { bookingRepository, type BookingRow } from "@/server/repositories/booking.repository";
import { configRepository } from "@/server/repositories/config.repository";
import { dealRepository } from "@/server/repositories/deal.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { PlanService } from "./plan.service";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { ownerScope } from "./visibility";
import { toJson, WebhookService } from "./webhook.service";
import { NotificationService } from "./notification.service";

const memberName = (m: { user: { name: string | null; email: string } } | null | undefined) => (m ? (m.user.name ?? m.user.email) : null);
const tz = (ctx: ServiceContext) => ctx.timezone ?? "UTC";

async function bookingDefs(tenantId: string) {
  return (await configRepository.fieldDefinitions(tenantId)).filter((d) => d.target === "BOOKING");
}

/** Public shape in webhook payloads (docs/05 §5). */
export function bookingPayload(b: BookingRow) {
  return {
    booking: {
      id: b.id,
      title: b.title,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      resource: b.resource,
      status: b.status,
      notes: b.notes,
      source: b.source,
      dealId: b.dealId,
      customData: b.customData,
    },
    entity: { id: b.entity.id, name: b.entity.name, phone: b.entity.phone, email: b.entity.email, ownerId: b.entity.ownerId },
    deal: b.deal ? { id: b.deal.id, title: b.deal.title } : null,
    assignee: b.assignee ? { id: b.assignee.id, name: memberName(b.assignee) } : null,
  };
}

/** Client DTO: instants as ISO strings plus wall-clock parts in the workspace zone. */
function view(b: BookingRow, zone: string) {
  const start = localParts(b.startsAt, zone);
  const end = localParts(b.endsAt, zone);
  return {
    id: b.id,
    title: b.title,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    date: start.date,
    startTime: start.time,
    endTime: end.time,
    startMinutes: start.minutes,
    durationMinutes: Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000),
    resource: b.resource,
    status: b.status,
    notes: b.notes,
    source: b.source,
    reminderSentAt: b.reminderSentAt?.toISOString() ?? null,
    customData: (b.customData ?? {}) as Record<string, unknown>,
    entity: { id: b.entity.id, name: b.entity.name, phone: b.entity.phone },
    deal: b.deal,
    assignee: b.assignee ? { id: b.assignee.id, name: memberName(b.assignee) } : null,
  };
}
export type BookingView = ReturnType<typeof view>;

/** Tell a booking's new assignee (not when you assign it to yourself). */
async function notifyAssignee(tx: Tx, ctx: ServiceContext, b: BookingRow) {
  if (!b.assigneeId) return;
  const t = ctx.terminology;
  const facts: Array<[string, string]> = [["When", describeSlot(b, tz(ctx))], [t.entity.singular, b.entity.name]];
  if (b.entity.phone) facts.push(["Phone", b.entity.phone]);
  await NotificationService.notify(tx, {
    tenantId: ctx.tenantId, actorMembershipId: ctx.membershipId, membershipId: b.assigneeId, type: "booking.assigned",
    title: `${t.booking.singular} with ${b.entity.name}: ${b.title}`,
    path: `/w/${ctx.slug}/bookings?week=${localParts(b.startsAt, tz(ctx)).date}&open=${b.id}`,
    facts,
    ctaLabel: `Open ${t.booking.singular.toLowerCase()}`,
  });
}

export function describeSlot(b: { startsAt: Date; resource: string | null }, zone: string) {
  return `${formatDate(b.startsAt, { timezone: zone }, true)}${b.resource ? ` · ${b.resource}` : ""}`;
}

type Resolved = { entityId: string; dealId: string | null; assigneeId: string | null; resource: string | null; startsAt: Date; endsAt: Date };

/** Validate references (same tenant, visible, consistent) and the slot itself. */
async function resolve(
  tx: Tx,
  ctx: ServiceContext,
  input: { entityId: string; dealId?: string; assigneeId?: string; resource?: string; date: string; startTime: string; durationMinutes: number; status: BookingStatus },
  before?: BookingRow,
): Promise<Resolved> {
  const scope = await ownerScope(ctx);
  const entity = await entityRepository.findById(ctx.tenantId, input.entityId, tx);
  if (!entity || (scope && entity.ownerId !== scope && before?.entityId !== entity.id)) throw new NotFoundError(ctx.terminology.entity.singular);
  let dealId: string | null = null;
  if (input.dealId) {
    const deal = await dealRepository.findById(ctx.tenantId, input.dealId, tx);
    if (!deal) throw new NotFoundError(ctx.terminology.deal.singular);
    if (deal.entityId !== entity.id) throw new ValidationError(`That ${ctx.terminology.deal.singular.toLowerCase()} belongs to another ${ctx.terminology.entity.singular.toLowerCase()}.`);
    dealId = deal.id;
  }
  const assigneeId = input.assigneeId || null;
  if (assigneeId && !(await tenantRepository.isMember(tx, ctx.tenantId, assigneeId))) throw new ValidationError("Assignee must be a workspace member.");

  const resource = input.resource?.trim() || null;
  if (resource && resource !== before?.resource) {
    const known = await configRepository.bookingResources(ctx.tenantId);
    if (known.length && !known.includes(resource)) throw new ValidationError(`Unknown resource "${resource}". Add it in Settings → General.`);
  }

  const startsAt = zonedToUtc(input.date, input.startTime, tz(ctx));
  const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);

  if (ACTIVE_BOOKING_STATUSES.includes(input.status)) {
    await bookingRepository.lock(tx, ctx.tenantId);
    const clashes = await bookingRepository.conflicts(tx, ctx.tenantId, {
      from: startsAt, to: endsAt, resource, assigneeId, excludeId: before?.id, statuses: ACTIVE_BOOKING_STATUSES,
    });
    if (clashes.length) {
      const c = clashes[0];
      const who = c.resource && c.resource === resource ? c.resource : (memberName(c.assignee) ?? "That person");
      const when = `${localParts(c.startsAt, tz(ctx)).time}–${localParts(c.endsAt, tz(ctx)).time}`;
      throw new ValidationError(`${who} is already booked ${when} (${c.title} · ${c.entity.name}).`);
    }
  }
  return { entityId: entity.id, dealId, assigneeId, resource, startsAt, endsAt };
}

export const BookingService = {
  /** Week view: Monday-based, in the workspace time zone. `week` is any date in the week. */
  async week(ctx: ServiceContext, params: { week?: string; resource?: string; assignee?: string }) {
    const zone = tz(ctx);
    const today = todayIn(zone);
    const start = weekStart(isIsoDate(params.week) ? params.week : today);
    const days = Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
    const scope = await ownerScope(ctx);
    const rows = await bookingRepository.range(ctx.tenantId, {
      from: zonedToUtc(start, "00:00", zone),
      to: zonedToUtc(addDaysIso(start, 7), "00:00", zone),
      resource: params.resource?.slice(0, 60) || undefined,
      assigneeId: params.assignee === "me" ? ctx.membershipId : params.assignee?.slice(0, 40) || undefined,
      scope,
    });
    return { weekStart: start, days, today, prevWeek: addDaysIso(start, -7), nextWeek: addDaysIso(start, 7), bookings: rows.map((b) => view(b, zone)) };
  },

  /** Plain range for the REST API (max 62 days). */
  async range(ctx: ServiceContext, p: { from: Date; to: Date; entityId?: string }, o: { maxDays?: number; limit?: number } = {}) {
    const maxDays = o.maxDays ?? 62;
    if (!(p.to > p.from) || p.to.getTime() - p.from.getTime() > maxDays * 86_400_000) throw new ValidationError(`Range must be positive and at most ${maxDays} days.`);
    const rows = await bookingRepository.range(ctx.tenantId, { ...p, scope: await ownerScope(ctx), limit: o.limit ?? 1000 });
    return rows.map((b) => view(b, tz(ctx)));
  },

  async detail(ctx: ServiceContext, id: string) {
    const b = await bookingRepository.findById(ctx.tenantId, id, undefined, await ownerScope(ctx));
    return b ? view(b, tz(ctx)) : null;
  },

  async create(ctx: ServiceContext, raw: BookingInput) {
    const input = buildBookingFormSchema(await bookingDefs(ctx.tenantId)).parse(raw);
    return withTransaction(async (tx) => {
      await PlanService.assertRoom(tx, ctx.tenantId, "bookingsPerMonth");
      const r = await resolve(tx, ctx, { ...input, dealId: input.dealId || undefined, assigneeId: input.assigneeId || ctx.membershipId, resource: input.resource || undefined });
      const b = await bookingRepository.create(tx, ctx.tenantId, {
        ...r,
        title: input.title,
        status: input.status,
        notes: input.notes || null,
        customData: toJson(input.customData),
      });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM",
        entityId: b.entityId,
        dealId: b.dealId,
        authorId: ctx.membershipId,
        body: `${ctx.terminology.booking.singular} scheduled: ${b.title} — ${describeSlot(b, tz(ctx))}`,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Booking", resourceId: b.id });
      await WebhookService.emit(tx, ctx, "appointment.scheduled", bookingPayload(b));
      if (b.assigneeId) await notifyAssignee(tx, ctx, b);
      return view(b, tz(ctx));
    });
  },

  async update(ctx: ServiceContext, id: string, raw: BookingInput) {
    const input = buildBookingFormSchema(await bookingDefs(ctx.tenantId)).parse(raw);
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await bookingRepository.findById(ctx.tenantId, id, tx, scope);
      if (!before) throw new NotFoundError(ctx.terminology.booking.singular);
      const r = await resolve(tx, ctx, { ...input, dealId: input.dealId || undefined, assigneeId: input.assigneeId || undefined, resource: input.resource || undefined }, before);
      const customData = { ...((before.customData ?? {}) as Record<string, unknown>), ...input.customData };
      const after = await bookingRepository.update(tx, ctx.tenantId, id, {
        ...r, title: input.title, status: input.status, notes: input.notes || null, customData: toJson(customData),
        // A moved booking gets a fresh client reminder for its new time.
        ...(r.startsAt.getTime() !== before.startsAt.getTime() ? { reminderSentAt: null } : {}),
      });
      if (!after) throw new NotFoundError(ctx.terminology.booking.singular);
      await recordChange(tx, ctx, before, after, customData);
      if (after.assigneeId && after.assigneeId !== before.assigneeId) await notifyAssignee(tx, ctx, after);
      return view(after, tz(ctx));
    });
  },

  /** Quick status buttons (Confirm, Complete, No-show, Cancel, Restore). */
  async setStatus(ctx: ServiceContext, raw: { id: string; status: string }) {
    const { id, status } = bookingStatusSchema.parse(raw);
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await bookingRepository.findById(ctx.tenantId, id, tx, scope);
      if (!before) throw new NotFoundError(ctx.terminology.booking.singular);
      if (before.status === status) return view(before, tz(ctx));
      if (!ACTIVE_BOOKING_STATUSES.includes(before.status) && ACTIVE_BOOKING_STATUSES.includes(status)) {
        // Re-activating a cancelled/no-show slot: the slot may have been taken since.
        const p = localParts(before.startsAt, tz(ctx));
        await resolve(tx, ctx, {
          entityId: before.entityId, dealId: before.dealId ?? undefined, assigneeId: before.assigneeId ?? undefined, resource: before.resource ?? undefined,
          date: p.date, startTime: p.time, durationMinutes: Math.round((before.endsAt.getTime() - before.startsAt.getTime()) / 60_000), status,
        }, before);
      }
      const after = await bookingRepository.update(tx, ctx.tenantId, id, { status });
      if (!after) throw new NotFoundError(ctx.terminology.booking.singular);
      await recordChange(tx, ctx, before, after, (before.customData ?? {}) as Record<string, unknown>);
      return view(after, tz(ctx));
    });
  },

  async remove(ctx: ServiceContext, id: string) {
    if (!can(ctx.role, "records.delete")) throw new ForbiddenError();
    return withTransaction(async (tx) => {
      const before = await bookingRepository.findById(ctx.tenantId, id, tx);
      if (!before || !(await bookingRepository.softDelete(tx, ctx.tenantId, id))) throw new NotFoundError(ctx.terminology.booking.singular);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Booking", resourceId: id });
      if (before.status !== "CANCELLED") {
        await WebhookService.emit(tx, ctx, "appointment.cancelled", { ...bookingPayload({ ...before, status: "CANCELLED" }), reason: "deleted" });
      }
    });
  },
};

/** Audit + timeline + webhook for an update. Cancelling emits appointment.cancelled; anything else appointment.updated. */
async function recordChange(tx: Tx, ctx: ServiceContext, before: BookingRow, after: BookingRow, customData: Record<string, unknown>) {
  const pick = (b: BookingRow) => ({
    title: b.title, startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(), resource: b.resource,
    status: b.status, assigneeId: b.assigneeId, dealId: b.dealId, entityId: b.entityId, notes: b.notes,
  });
  const changes = {
    ...diff(pick(before), pick(after)),
    ...Object.fromEntries(Object.entries(diff(before.customData as Record<string, unknown>, customData)).map(([k, v]) => [`customData.${k}`, v])),
  };
  if (!Object.keys(changes).length) return;
  await AuditService.record(tx, ctx, { action: "update", resourceType: "Booking", resourceId: after.id, changes });
  const term = ctx.terminology.booking.singular;
  if (before.status !== after.status) {
    await activityRepository.create(tx, ctx.tenantId, {
      type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: ctx.membershipId,
      body: `${term} ${BOOKING_STATUS_LABEL[after.status].toLowerCase()}: ${after.title} — ${describeSlot(after, tz(ctx))}`,
    });
  } else if (changes.startsAt || changes.resource) {
    await activityRepository.create(tx, ctx.tenantId, {
      type: "SYSTEM", entityId: after.entityId, dealId: after.dealId, authorId: ctx.membershipId,
      body: `${term} moved: ${after.title} — ${describeSlot(after, tz(ctx))}`,
    });
  }
  const event = after.status === "CANCELLED" && before.status !== "CANCELLED" ? "appointment.cancelled" : "appointment.updated";
  await WebhookService.emit(tx, ctx, event, { ...bookingPayload(after), changes });
}
