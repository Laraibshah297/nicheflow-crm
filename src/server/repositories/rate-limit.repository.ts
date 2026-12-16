import { prisma } from "@/lib/prisma";

/**
 * Shared fixed-window counters (docs/06 §3). One row per key; a hit in a new window resets it.
 * Not tenant data: keys are `api:<apiKeyId>`, `login:<email>`, `ip:<address>`, …
 */
export const rateLimitRepository = {
  async hit(key: string, windowStart: Date): Promise<number> {
    const rows = await prisma.$queryRaw<Array<{ count: number }>>`
      INSERT INTO rate_limit_buckets (key, "windowStart", count) VALUES (${key}, (${windowStart.toISOString()}::timestamptz AT TIME ZONE 'UTC'), 1)
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN rate_limit_buckets."windowStart" = EXCLUDED."windowStart" THEN rate_limit_buckets.count + 1 ELSE 1 END,
        "windowStart" = EXCLUDED."windowStart"
      RETURNING count`;
    return Number(rows[0]?.count ?? 1);
  },

  /** Current count in this window without counting a hit. */
  async peek(key: string, windowStart: Date): Promise<number> {
    const row = await prisma.rateLimitBucket.findUnique({ where: { key }, select: { windowStart: true, count: true } });
    return row && row.windowStart.getTime() === windowStart.getTime() ? row.count : 0;
  },

  reset(key: string) {
    return prisma.rateLimitBucket.deleteMany({ where: { key } });
  },

  purge(before: Date) {
    return prisma.rateLimitBucket.deleteMany({ where: { windowStart: { lt: before } } });
  },
};
