import { prisma } from "@/lib/prisma";

/** Cross-tenant operational counters for /api/health (no tenant data, counts only). */
export const healthRepository = {
  async ping(): Promise<void> {
    await prisma.$queryRaw`SELECT 1`;
  },

  /** Outbox rows that should have gone out by `before` but have not: the cron is not running. */
  async backlog(before: Date) {
    const [email, webhooks] = await Promise.all([
      prisma.emailMessage.count({ where: { status: "PENDING", nextAttemptAt: { lt: before } } }),
      prisma.webhookDelivery.count({ where: { status: "PENDING", nextAttemptAt: { lt: before } } }),
    ]);
    return { email, webhooks };
  },
};
