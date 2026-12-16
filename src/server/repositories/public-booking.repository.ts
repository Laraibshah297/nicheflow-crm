import { prisma } from "@/lib/prisma";
import { ACTIVE_BOOKING_STATUSES } from "@/lib/validation/bookings";
import { bookingInclude } from "./booking.repository";
import type { Tx } from "./transaction";

/**
 * Reads for the public booking page (docs/02 §6g). The tenant is resolved from its slug (public
 * URL); everything after that is scoped by its id.
 */
export const publicBookingRepository = {
  tenantBySlug(slug: string) {
    return prisma.tenant.findFirst({
      where: { slug, deletedAt: null },
      select: { id: true, slug: true, name: true, timezone: true, currency: true, nicheKey: true, settings: true, terminology: true },
    });
  },

  /** Active bookings overlapping [from, to): what makes a slot busy. */
  busy(tenantId: string, from: Date, to: Date, db: Tx | typeof prisma = prisma) {
    return db.booking.findMany({
      where: { tenantId, deletedAt: null, status: { in: ACTIVE_BOOKING_STATUSES }, startsAt: { lt: to }, endsAt: { gt: from } },
      select: { startsAt: true, endsAt: true, resource: true, assigneeId: true },
      take: 2000,
    });
  },

  findByManageHash(hash: string, db: Tx | typeof prisma = prisma) {
    return db.booking.findFirst({
      where: { manageTokenHash: hash, deletedAt: null, tenant: { deletedAt: null } },
      include: { ...bookingInclude, tenant: { select: { id: true, slug: true, name: true, timezone: true, nicheKey: true, terminology: true, settings: true } } },
    });
  },
};
