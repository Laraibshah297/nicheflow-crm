import { prisma } from "@/lib/prisma";

/** Lightweight counts for the workspace overview (Phase 5 replaces this with KPI DSL analytics). */
export const overviewRepository = {
  async counts(tenantId: string, now = new Date()) {
    const in7d = new Date(now.getTime() + 7 * 86_400_000);
    const [entities, openDeals, upcomingBookings, openTasks] = await Promise.all([
      prisma.entity.count({ where: { tenantId, deletedAt: null } }),
      prisma.deal.count({ where: { tenantId, deletedAt: null, status: "OPEN" } }),
      prisma.booking.count({
        where: { tenantId, deletedAt: null, startsAt: { gte: now, lte: in7d }, status: { in: ["SCHEDULED", "CONFIRMED"] } },
      }),
      prisma.task.count({ where: { tenantId, completedAt: null } }),
    ]);
    return { entities, openDeals, upcomingBookings, openTasks };
  },

  stageTotals(tenantId: string) {
    return prisma.deal.groupBy({
      by: ["stageId"],
      where: { tenantId, deletedAt: null },
      _count: { _all: true },
      _sum: { value: true },
    });
  },
};
