import { can, ForbiddenError } from "@/lib/rbac";
import { ACTIVE_BOOKING_STATUSES } from "@/lib/validation/bookings";
import { bookingRepository } from "@/server/repositories/booking.repository";
import { withTransaction } from "@/server/repositories/transaction";
import { trashRepository, type TrashType } from "@/server/repositories/trash.repository";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { bookingPayload } from "./booking.service";
import { NotFoundError, ValidationError } from "./errors";
import { WebhookService } from "./webhook.service";
import { RETENTION_DAYS } from "./workspace-admin.service";

export const TRASH_TYPES: readonly TrashType[] = ["entity", "deal", "booking"];
export const isTrashType = (v: unknown): v is TrashType => typeof v === "string" && (TRASH_TYPES as readonly string[]).includes(v);

const RESOURCE: Record<TrashType, string> = { entity: "Entity", deal: "Deal", booking: "Booking" };
const DAY = 86_400_000;
const LIMIT = 200;

export type TrashItem = {
  type: TrashType;
  id: string;
  title: string;
  subtitle: string | null;
  /** Bookings: when it was scheduled. */
  startsAt: string | null;
  deletedAt: string;
  /** When the daily cron deletes it for good. */
  purgeAt: string;
  deletedBy: string | null;
  /** Its record is in the Trash too: restore that first. */
  blockedBy: string | null;
  /** What restoring a record brings back with it (they were hidden with it). */
  hides: { deals: number; bookings: number; invoices: number } | null;
};

/**
 * Trash (docs/02 §6e): soft-deleted records, restorable until the daily purge (RETENTION_DAYS).
 * Listing and restoring need `records.delete` (the same people who can delete); deleting forever
 * needs `trash.purge` (Admin+).
 */
export const TrashService = {
  async list(ctx: ServiceContext, params: { type?: string } = {}) {
    if (!can(ctx.role, "records.delete")) throw new ForbiddenError();
    const only = isTrashType(params.type) ? params.type : null;
    const want = (t: TrashType) => !only || only === t;
    const [entities, deals, bookings, counts] = await Promise.all([
      want("entity") ? trashRepository.entities(ctx.tenantId, LIMIT) : [],
      want("deal") ? trashRepository.deals(ctx.tenantId, LIMIT) : [],
      want("booking") ? trashRepository.bookings(ctx.tenantId, LIMIT) : [],
      trashRepository.counts(ctx.tenantId),
    ]);
    const purgeAt = (d: Date) => new Date(d.getTime() + RETENTION_DAYS * DAY).toISOString();
    const items: Omit<TrashItem, "deletedBy">[] = [
      ...entities.map((e) => ({
        type: "entity" as const, id: e.id, title: e.name, subtitle: e.email ?? e.phone ?? null, startsAt: null,
        deletedAt: (e.deletedAt as Date).toISOString(), purgeAt: purgeAt(e.deletedAt as Date), blockedBy: null,
        hides: { deals: e._count.deals, bookings: e._count.bookings, invoices: e._count.invoices },
      })),
      ...deals.map((d) => ({
        type: "deal" as const, id: d.id, title: d.title, subtitle: `${d.entity.name} · ${d.pipeline.name} → ${d.stage.name}`, startsAt: null,
        deletedAt: (d.deletedAt as Date).toISOString(), purgeAt: purgeAt(d.deletedAt as Date),
        blockedBy: d.entity.deletedAt ? d.entity.name : null, hides: null,
      })),
      ...bookings.map((b) => ({
        type: "booking" as const, id: b.id, title: b.title, subtitle: b.entity.name,
        startsAt: b.startsAt.toISOString(),
        deletedAt: (b.deletedAt as Date).toISOString(), purgeAt: purgeAt(b.deletedAt as Date),
        blockedBy: b.entity.deletedAt ? b.entity.name : null, hides: null,
      })),
    ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    const by = await trashRepository.deletedBy(ctx.tenantId, items.map((i) => i.id));
    return {
      type: only,
      counts,
      retentionDays: RETENTION_DAYS,
      items: items.map((i): TrashItem => ({ ...i, deletedBy: by.get(i.id) ?? null })),
    };
  },

  /** Put a record back. A deal or booking whose record is still deleted can't come back alone. */
  async restore(ctx: ServiceContext, type: string, id: string) {
    if (!can(ctx.role, "records.delete")) throw new ForbiddenError();
    if (!isTrashType(type)) throw new ValidationError("Unknown record type.");
    const noun = ctx.terminology[type].singular;
    return withTransaction(async (tx) => {
      const row = await trashRepository.find(tx, ctx.tenantId, type, String(id));
      if (!row) throw new NotFoundError(noun);
      if (row.parentDeleted) throw new ValidationError(`${row.parentDeleted} is in the Trash too. Restore that ${ctx.terminology.entity.singular.toLowerCase()} first.`);

      if (type === "booking") {
        // The slot may have been taken since: re-check like a new booking (same advisory lock).
        const b = await tx.booking.findFirst({ where: { id: row.id, tenantId: ctx.tenantId }, select: { startsAt: true, endsAt: true, resource: true, assigneeId: true, status: true } });
        if (b && ACTIVE_BOOKING_STATUSES.includes(b.status)) {
          await bookingRepository.lock(tx, ctx.tenantId);
          const clash = await bookingRepository.conflicts(tx, ctx.tenantId, { from: b.startsAt, to: b.endsAt, resource: b.resource, assigneeId: b.assigneeId, excludeId: row.id, statuses: ACTIVE_BOOKING_STATUSES });
          if (clash.length) throw new ValidationError(`That time is now taken by ${clash[0].title} (${clash[0].entity.name}). Move that ${noun.toLowerCase()} first, or recreate this one at another time.`);
        }
      }

      if (!(await trashRepository.restore(tx, ctx.tenantId, type, row.id))) throw new NotFoundError(noun);
      await AuditService.record(tx, ctx, { action: "restore", resourceType: RESOURCE[type], resourceId: row.id });

      if (type === "booking") {
        // Deleting announced appointment.cancelled; bringing an active booking back re-announces it.
        const after = await bookingRepository.findById(ctx.tenantId, row.id, tx);
        if (after && ACTIVE_BOOKING_STATUSES.includes(after.status)) {
          await WebhookService.emit(tx, ctx, "appointment.scheduled", { ...bookingPayload(after), reason: "restored" });
        }
      }
      return { type, id: row.id, title: row.title };
    });
  },

  /** Delete forever, before the 30 days are up. */
  async purge(ctx: ServiceContext, type: string, id: string) {
    if (!can(ctx.role, "trash.purge")) throw new ForbiddenError("Only admins can delete records forever.");
    if (!isTrashType(type)) throw new ValidationError("Unknown record type.");
    return withTransaction(async (tx) => {
      const row = await trashRepository.find(tx, ctx.tenantId, type, String(id));
      if (!row || !(await trashRepository.purge(tx, ctx.tenantId, type, row.id))) throw new NotFoundError(ctx.terminology[type].singular);
      await AuditService.record(tx, ctx, { action: "purge", resourceType: RESOURCE[type], resourceId: row.id, changes: { title: row.title } });
      return { type, id: row.id };
    });
  },
};

export type TrashList = Awaited<ReturnType<typeof TrashService.list>>;
