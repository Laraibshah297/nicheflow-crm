import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/** "Forgot password" tokens. Global like users; only the SHA-256 of a token is stored. */
export const passwordResetRepository = {
  /** One live link per user: issuing a new one drops any unused older ones. */
  async issue(tx: Tx, userId: string, tokenHash: string, expiresAt: Date) {
    await tx.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });
    return tx.passwordResetToken.create({ data: { userId, tokenHash, expiresAt }, select: { id: true } });
  },

  findLive(tokenHash: string, now: Date, db: Tx | typeof prisma = prisma) {
    return db.passwordResetToken.findFirst({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      select: { id: true, userId: true, expiresAt: true, user: { select: { email: true, name: true } } },
    });
  },

  /** Single use, race-safe: only the first caller gets count 1. */
  async consume(tx: Tx, id: string, now: Date) {
    const { count } = await tx.passwordResetToken.updateMany({ where: { id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    return count === 1;
  },

  /** Daily cron: used or expired tokens. */
  purge(before: Date) {
    return prisma.passwordResetToken.deleteMany({ where: { OR: [{ expiresAt: { lt: before } }, { usedAt: { lt: before } }] } });
  },
};
