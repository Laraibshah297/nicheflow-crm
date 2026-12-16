import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export type TrashType = "entity" | "deal" | "booking";
const deleted = { deletedAt: { not: null } } as const;

/**
 * Soft-deleted records (Trash). Tenant-scoped like every repository; rows here are only the ones
 * other repositories hide (`deletedAt != null`). The daily cron hard-deletes them after 30 days.
 */
export const trashRepository = {
  entities(tenantId: string, limit: number) {
    return prisma.entity.findMany({
      where: { tenantId, ...deleted },
      orderBy: { deletedAt: "desc" },
      take: limit,
      select: {
        id: true, name: true, email: true, phone: true, deletedAt: true,
        _count: { select: { deals: { where: { deletedAt: null } }, bookings: { where: { deletedAt: null } }, invoices: true } },
      },
    });
  },

  deals(tenantId: string, limit: number) {
    return prisma.deal.findMany({
      where: { tenantId, ...deleted },
      orderBy: { deletedAt: "desc" },
      take: limit,
      select: {
        id: true, title: true, value: true, deletedAt: true,
        stage: { select: { name: true } }, pipeline: { select: { name: true } },
        entity: { select: { id: true, name: true, deletedAt: true } },
      },
    });
  },

  bookings(tenantId: string, limit: number) {
    return prisma.booking.findMany({
      where: { tenantId, ...deleted },
      orderBy: { deletedAt: "desc" },
      take: limit,
      select: {
        id: true, title: true, startsAt: true, endsAt: true, status: true, resource: true, assigneeId: true, deletedAt: true,
        entity: { select: { id: true, name: true, deletedAt: true } },
      },
    });
  },

  counts(tenantId: string) {
    return Promise.all([
      prisma.entity.count({ where: { tenantId, ...deleted } }),
      prisma.deal.count({ where: { tenantId, ...deleted } }),
      prisma.booking.count({ where: { tenantId, ...deleted } }),
    ]).then(([entity, deal, booking]) => ({ entity, deal, booking }));
  },

  /** Who deleted each record: the latest `delete` audit row per id. */
  async deletedBy(tenantId: string, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await prisma.auditLog.findMany({
      where: { tenantId, action: "delete", resourceId: { in: ids }, actorId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { resourceId: true, actorId: true },
    });
    const actorOf = new Map<string, string>();
    for (const r of rows) if (r.actorId && !actorOf.has(r.resourceId)) actorOf.set(r.resourceId, r.actorId);
    const members = await prisma.membership.findMany({
      where: { tenantId, id: { in: [...new Set(actorOf.values())] } },
      select: { id: true, user: { select: { name: true, email: true } } },
    });
    const name = new Map(members.map((m) => [m.id, m.user.name ?? m.user.email]));
    return new Map([...actorOf].flatMap(([rid, aid]) => (name.has(aid) ? [[rid, name.get(aid) as string]] : [])));
  },

  /** One deleted record, for restore / purge checks. */
  find(tx: Tx, tenantId: string, type: TrashType, id: string) {
    switch (type) {
      case "entity":
        return tx.entity.findFirst({ where: { id, tenantId, ...deleted }, select: { id: true, name: true, deletedAt: true } }).then((r) => (r ? { ...r, title: r.name, parentDeleted: null } : null));
      case "deal":
        return tx.deal
          .findFirst({ where: { id, tenantId, ...deleted }, select: { id: true, title: true, deletedAt: true, entity: { select: { name: true, deletedAt: true } } } })
          .then((r) => (r ? { id: r.id, title: r.title, deletedAt: r.deletedAt, parentDeleted: r.entity.deletedAt ? r.entity.name : null } : null));
      case "booking":
        return tx.booking
          .findFirst({ where: { id, tenantId, ...deleted }, select: { id: true, title: true, deletedAt: true, entity: { select: { name: true, deletedAt: true } } } })
          .then((r) => (r ? { id: r.id, title: r.title, deletedAt: r.deletedAt, parentDeleted: r.entity.deletedAt ? r.entity.name : null } : null));
    }
  },

  async restore(tx: Tx, tenantId: string, type: TrashType, id: string) {
    const where = { id, tenantId, ...deleted };
    const data = { deletedAt: null };
    const { count } =
      type === "entity" ? await tx.entity.updateMany({ where, data })
      : type === "deal" ? await tx.deal.updateMany({ where, data })
      : await tx.booking.updateMany({ where, data });
    return count > 0;
  },

  /** Delete forever (cascades like the 30-day purge: a record takes its deals, bookings, invoices). */
  async purge(tx: Tx, tenantId: string, type: TrashType, id: string) {
    const where = { id, tenantId, ...deleted };
    const { count } =
      type === "entity" ? await tx.entity.deleteMany({ where })
      : type === "deal" ? await tx.deal.deleteMany({ where })
      : await tx.booking.deleteMany({ where });
    return count > 0;
  },
};
