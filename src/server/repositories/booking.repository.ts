import { Prisma, type BookingStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

const include = {
  entity: { select: { id: true, name: true, phone: true, email: true, ownerId: true } },
  deal: { select: { id: true, title: true } },
  assignee: { select: { id: true, user: { select: { name: true, email: true } } } },
} as const;

export type BookingRow = Prisma.BookingGetPayload<{ include: typeof include }>;

export type BookingRangeParams = {
  from: Date;
  to: Date;
  resource?: string;
  assigneeId?: string;
  entityId?: string;
  /** staff visibility: only bookings assigned to, or on records owned by, this member */
  scope?: string;
  limit?: number;
};

const scopeWhere = (scope?: string): Prisma.BookingWhereInput =>
  scope ? { OR: [{ assigneeId: scope }, { entity: { ownerId: scope } }] } : {};

export const bookingRepository = {
  range(tenantId: string, p: BookingRangeParams) {
    return prisma.booking.findMany({
      where: {
        tenantId,
        deletedAt: null,
        entity: { deletedAt: null },
        startsAt: { lt: p.to },
        endsAt: { gt: p.from },
        ...(p.resource ? { resource: p.resource } : {}),
        ...(p.assigneeId ? { assigneeId: p.assigneeId } : {}),
        ...(p.entityId ? { entityId: p.entityId } : {}),
        ...scopeWhere(p.scope),
      },
      include,
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      take: p.limit ?? 500,
    });
  },

  findById(tenantId: string, id: string, tx: Tx = prisma, scope?: string) {
    return tx.booking.findFirst({ where: { id, tenantId, deletedAt: null, ...scopeWhere(scope) }, include });
  },

  /** Serialise booking writes per workspace so two people can't take the same slot at once. */
  async lock(tx: Tx, tenantId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"booking:" + tenantId}))`;
  },

  /** Active bookings overlapping [from, to) on the same resource or with the same assignee. */
  conflicts(tx: Tx, tenantId: string, p: { from: Date; to: Date; resource?: string | null; assigneeId?: string | null; excludeId?: string; statuses: BookingStatus[] }) {
    const or: Prisma.BookingWhereInput[] = [];
    if (p.resource) or.push({ resource: p.resource });
    if (p.assigneeId) or.push({ assigneeId: p.assigneeId });
    if (!or.length) return Promise.resolve([]);
    return tx.booking.findMany({
      where: {
        tenantId,
        deletedAt: null,
        status: { in: p.statuses },
        startsAt: { lt: p.to },
        endsAt: { gt: p.from },
        ...(p.excludeId ? { id: { not: p.excludeId } } : {}),
        OR: or,
      },
      include,
      orderBy: { startsAt: "asc" },
      take: 5,
    });
  },

  /** Live bookings of these records starting at one of these instants (import duplicate check). */
  forEntitiesAt(tx: Tx, tenantId: string, entityIds: string[], starts: Date[]) {
    if (!entityIds.length || !starts.length) return Promise.resolve([]);
    return tx.booking.findMany({
      where: { tenantId, deletedAt: null, entityId: { in: entityIds }, startsAt: { in: starts } },
      select: { id: true, entityId: true, startsAt: true, customData: true },
      orderBy: { createdAt: "asc" },
    });
  },

  /** Bulk insert without the include (imports). */
  async createPlain(tx: Tx, tenantId: string, data: Omit<Prisma.BookingUncheckedCreateInput, "tenantId">) {
    return tx.booking.create({ data: { ...data, tenantId }, select: { id: true } });
  },

  create(tx: Tx, tenantId: string, data: Omit<Prisma.BookingUncheckedCreateInput, "tenantId">) {
    return tx.booking.create({ data: { ...data, tenantId }, include });
  },

  async update(tx: Tx, tenantId: string, id: string, data: Prisma.BookingUncheckedUpdateManyInput) {
    const { count } = await tx.booking.updateMany({ where: { id, tenantId, deletedAt: null }, data });
    return count ? tx.booking.findFirst({ where: { id, tenantId }, include }) : null;
  },

  async softDelete(tx: Tx, tenantId: string, id: string) {
    const { count } = await tx.booking.updateMany({ where: { id, tenantId, deletedAt: null }, data: { deletedAt: new Date() } });
    return count > 0;
  },
};
export { scopeWhere as bookingScopeWhere, include as bookingInclude };
