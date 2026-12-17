import { Prisma } from "@prisma/client";
import { bookingInclude } from "./booking.repository";
import type { Tx } from "./transaction";

/**
 * A tenant's `bookingReminders.hoursBefore` as SQL (validated 1..168 on save; anything else → 24).
 * `alias` is a fixed table alias from this file, never input.
 */
const hoursSql = (alias: "tn" | "tn2") =>
  Prisma.raw(`(CASE WHEN (${alias}.settings->'bookingReminders'->>'hoursBefore') ~ '^[0-9]{1,3}$'
    THEN LEAST(GREATEST((${alias}.settings->'bookingReminders'->>'hoursBefore')::int, 1), 168) ELSE 24 END)`);

const ts = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * Cross-tenant cron reads for client reminders (docs/02 §6h). Claims are made in SQL with
 * `FOR UPDATE SKIP LOCKED` and stamp `reminderSentAt` in the same transaction that sends, so a
 * reminder is never doubled or lost. Each tenant's own `settings.bookingReminders` decides
 * whether, and how far ahead, its bookings are due. Skipped: bookings made in the last 15 minutes
 * (staff may still be editing) and booking-page bookings made inside the window (the client just
 * got their confirmation).
 */
export const bookingReminderRepository = {
  /** `plans`: plan keys that include reminders; a plan past its end date counts as Free. */
  claimDue(tx: Tx, now: Date, limit: number, plans: string[], tenantIds?: string[]) {
    if (!plans.length) return Promise.resolve([]);
    const only = tenantIds ? Prisma.sql`AND b2."tenantId" IN (${Prisma.join(tenantIds)})` : Prisma.empty;
    return tx.$queryRaw<Array<{ id: string; tenantId: string; hours: number }>>`
      UPDATE bookings b SET "reminderSentAt" = ${ts(now)}
      FROM tenants tn
      WHERE tn.id = b."tenantId" AND b.id IN (
        SELECT b2.id FROM bookings b2 JOIN tenants tn2 ON tn2.id = b2."tenantId"
        WHERE b2."reminderSentAt" IS NULL AND b2."deletedAt" IS NULL AND tn2."deletedAt" IS NULL
          AND b2.status IN ('SCHEDULED', 'CONFIRMED')
          AND (tn2.settings->'bookingReminders'->>'enabled') = 'true'
          AND tn2.plan IN (${Prisma.join(plans)}) AND (tn2."planUntil" IS NULL OR tn2."planUntil" > ${ts(now)})
          AND b2."startsAt" > ${ts(now)}
          AND b2."startsAt" <= ${ts(now)} + make_interval(hours => ${hoursSql("tn2")})
          AND b2."createdAt" <= ${ts(now)} - interval '15 minutes'
          AND (b2.source IS DISTINCT FROM 'booking_page' OR b2."createdAt" <= b2."startsAt" - make_interval(hours => ${hoursSql("tn2")}))
          ${only}
        ORDER BY b2."startsAt"
        LIMIT ${limit}
        FOR UPDATE OF b2 SKIP LOCKED
      )
      RETURNING b.id, b."tenantId", ${hoursSql("tn")} AS hours`;
  },

  loadMany(tx: Tx, ids: string[]) {
    return tx.booking.findMany({
      where: { id: { in: ids } },
      include: { ...bookingInclude, tenant: { select: { id: true, slug: true, name: true, nicheKey: true, terminology: true, timezone: true, settings: true } } },
    });
  },

  setManageToken(tx: Tx, tenantId: string, id: string, hash: string, enc: string) {
    return tx.booking.updateMany({ where: { id, tenantId }, data: { manageTokenHash: hash, manageTokenEnc: enc } });
  },
};
