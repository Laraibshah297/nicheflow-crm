import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

const ACTIVE_BOOKING = ["SCHEDULED", "CONFIRMED"] as const;
const num = (v: { toString(): string } | null | undefined) => (v ? Number(v.toString()) : 0);

/** Reads for digest emails (docs/02 §6f). Everything is scoped by tenantId; members by membership id. */
export const digestRepository = {
  liveTenants() {
    return prisma.tenant.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, slug: true, timezone: true, currency: true, terminology: true },
    });
  },

  tenant(tenantId: string) {
    return prisma.tenant.findFirst({
      where: { id: tenantId, deletedAt: null },
      select: { id: true, name: true, slug: true, timezone: true, currency: true, terminology: true },
    });
  },

  members(tenantId: string, membershipId?: string) {
    return prisma.membership.findMany({
      where: { tenantId, ...(membershipId ? { id: membershipId } : {}) },
      select: { id: true, role: true, notificationPrefs: true, digestSentKey: true, user: { select: { email: true, name: true } } },
    });
  },

  /** Claim this period for the member: true once, false if already sent (by another run too). */
  async claim(tx: Tx, tenantId: string, membershipId: string, key: string) {
    const { count } = await tx.membership.updateMany({
      where: { id: membershipId, tenantId, OR: [{ digestSentKey: null }, { digestSentKey: { not: key } }] },
      data: { digestSentKey: key },
    });
    return count === 1;
  },

  async personal(tenantId: string, membershipId: string, w: { agendaFrom: Date; agendaTo: Date; taskCutoff: Date }) {
    const [tasks, bookings, unread] = await Promise.all([
      prisma.task.findMany({
        where: { tenantId, assigneeId: membershipId, completedAt: null, dueAt: { not: null, lt: w.taskCutoff } },
        orderBy: { dueAt: "asc" },
        take: 300,
        select: { title: true, dueAt: true, dueAllDay: true, entity: { select: { name: true, deletedAt: true } } },
      }),
      prisma.booking.findMany({
        where: { tenantId, assigneeId: membershipId, deletedAt: null, status: { in: [...ACTIVE_BOOKING] }, startsAt: { gte: w.agendaFrom, lt: w.agendaTo } },
        orderBy: { startsAt: "asc" },
        take: 200,
        select: { title: true, startsAt: true, resource: true, entity: { select: { name: true, deletedAt: true } } },
      }),
      prisma.notification.count({ where: { tenantId, membershipId, readAt: null } }),
    ]);
    return {
      tasks: tasks.flatMap((t) => (t.dueAt ? [{ title: t.title, dueAt: t.dueAt, dueAllDay: t.dueAllDay, entityName: t.entity && !t.entity.deletedAt ? t.entity.name : null }] : [])),
      bookings: bookings.filter((b) => !b.entity?.deletedAt).map((b) => ({ title: b.title, startsAt: b.startsAt, resource: b.resource, entityName: b.entity?.name ?? null })),
      unread,
    };
  },

  async workspace(tenantId: string, from: Date, to: Date) {
    const range = { gte: from, lt: to };
    const [newEntities, newDeals, won, lost, paid, overdue] = await Promise.all([
      prisma.entity.count({ where: { tenantId, deletedAt: null, isDemo: false, createdAt: range } }),
      prisma.deal.aggregate({ where: { tenantId, deletedAt: null, createdAt: range }, _count: true, _sum: { value: true } }),
      prisma.deal.aggregate({ where: { tenantId, deletedAt: null, status: "WON", closedAt: range }, _count: true, _sum: { value: true } }),
      prisma.deal.count({ where: { tenantId, deletedAt: null, status: "LOST", closedAt: range } }),
      prisma.invoice.aggregate({ where: { tenantId, kind: "INVOICE", status: "PAID", paidAt: range, entity: { deletedAt: null } }, _count: true, _sum: { total: true } }),
      prisma.invoice.aggregate({ where: { tenantId, kind: "INVOICE", status: "OVERDUE", entity: { deletedAt: null } }, _count: true, _sum: { total: true } }),
    ]);
    return {
      newEntities,
      newDeals: { count: newDeals._count, value: num(newDeals._sum.value) },
      won: { count: won._count, value: num(won._sum.value) },
      lost,
      paid: { count: paid._count, total: num(paid._sum.total) },
      overdue: { count: overdue._count, total: num(overdue._sum.total) },
    };
  },
};
