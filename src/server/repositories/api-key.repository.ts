import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const member = { select: { id: true, user: { select: { name: true, email: true } } } } as const;

export const apiKeyRepository = {
  list(tenantId: string) {
    return prisma.apiKey.findMany({
      where: { tenantId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true, membership: member },
    });
  },

  countActive(tenantId: string) {
    return prisma.apiKey.count({ where: { tenantId, revokedAt: null } });
  },

  create(tenantId: string, data: { name: string; prefix: string; keyHash: string; membershipId: string }) {
    return prisma.apiKey.create({ data: { ...data, tenantId }, select: { id: true, name: true, prefix: true, createdAt: true } });
  },

  async revoke(tenantId: string, id: string) {
    return (await prisma.apiKey.updateMany({ where: { id, tenantId, revokedAt: null }, data: { revokedAt: new Date() } })).count > 0;
  },

  /**
   * Auth lookup by hash. Not tenant-scoped by design: the key *is* the tenant credential. Everything
   * after this uses the tenant and member the key row points to.
   */
  findActiveByHash(keyHash: string) {
    return prisma.apiKey.findFirst({
      where: { keyHash, revokedAt: null, tenant: { deletedAt: null } },
      select: {
        id: true, name: true, prefix: true, tenantId: true, lastUsedAt: true,
        membership: { select: { id: true, role: true } },
        tenant: { select: { id: true, slug: true, name: true, nicheKey: true, terminology: true, timezone: true, currency: true } },
      },
    });
  },

  /** At most one write a minute per key. */
  touch(tenantId: string, id: string, now: Date) {
    return prisma.apiKey.updateMany({
      where: { id, tenantId, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(now.getTime() - 60_000) } }] },
      data: { lastUsedAt: now },
    });
  },

  // ── Idempotency (24 h) ──

  /** Insert an in-flight row, or return the existing one. Rows older than 24 h are replaced. */
  async claimIdempotency(tenantId: string, apiKeyId: string, key: string, requestHash: string) {
    await prisma.apiIdempotencyKey.deleteMany({ where: { apiKeyId, key, createdAt: { lt: new Date(Date.now() - 86_400_000) } } });
    try {
      const row = await prisma.apiIdempotencyKey.create({ data: { tenantId, apiKeyId, key, requestHash } });
      return { created: true as const, row };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const row = await prisma.apiIdempotencyKey.findFirst({ where: { tenantId, apiKeyId, key } });
        if (row) return { created: false as const, row };
      }
      throw e;
    }
  },

  completeIdempotency(tenantId: string, id: string, statusCode: number, response: Prisma.InputJsonValue) {
    return prisma.apiIdempotencyKey.updateMany({ where: { id, tenantId }, data: { statusCode, response } });
  },

  /** Failed requests (4xx/5xx before any write) release the key so the client can retry. */
  releaseIdempotency(tenantId: string, id: string) {
    return prisma.apiIdempotencyKey.deleteMany({ where: { id, tenantId, statusCode: null } });
  },

  purgeIdempotency(before: Date) {
    return prisma.apiIdempotencyKey.deleteMany({ where: { createdAt: { lt: before } } });
  },
};
