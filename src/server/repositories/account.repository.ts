import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/**
 * A person's own account (global, like users): profile, two-factor, recovery codes, email
 * verification, deletion. Every method takes the userId of the signed-in user (never client input).
 */
export const accountRepository = {
  profile(userId: string) {
    return prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        emailVerified: true,
        createdAt: true,
        passwordHash: true,
        totpEnabledAt: true,
        accounts: { select: { provider: true } },
        _count: { select: { recoveryCodes: { where: { usedAt: null } } } },
      },
    });
  },

  /** What two-factor checks need at sign-in. */
  secondFactor(userId: string) {
    return prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, totpSecretEnc: true, totpEnabledAt: true, totpLastStep: true } });
  },

  updateName(userId: string, name: string) {
    return prisma.user.update({ where: { id: userId }, data: { name }, select: { id: true } });
  },

  /** Ends every session, this one included (the JWT's stamp no longer matches). */
  bumpSessionVersion(userId: string) {
    return prisma.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } }, select: { sessionVersion: true } });
  },

  // ── Two-factor ────────────────────────────────────────────────────────────
  /** A fresh secret waiting for its first code. Refused (count 0) while 2FA is on. */
  async setPendingTotp(userId: string, secretEnc: string) {
    const { count } = await prisma.user.updateMany({ where: { id: userId, totpEnabledAt: null }, data: { totpSecretEnc: secretEnc, totpLastStep: null } });
    return count === 1;
  },

  async enableTotp(tx: Tx, userId: string, step: number, now: Date) {
    const { count } = await tx.user.updateMany({
      where: { id: userId, totpEnabledAt: null, totpSecretEnc: { not: null } },
      data: { totpEnabledAt: now, totpLastStep: step },
    });
    return count === 1;
  },

  async disableTotp(tx: Tx, userId: string) {
    await tx.recoveryCode.deleteMany({ where: { userId } });
    return tx.user.update({ where: { id: userId }, data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null }, select: { email: true, name: true } });
  },

  /** Race-safe: only one request can use a given 30-second step. */
  async claimTotpStep(userId: string, step: number) {
    const { count } = await prisma.user.updateMany({
      where: { id: userId, totpEnabledAt: { not: null }, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  },

  async replaceRecoveryCodes(tx: Tx, userId: string, hashes: string[]) {
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.recoveryCode.createMany({ data: hashes.map((codeHash) => ({ userId, codeHash })) });
  },

  /** Single use: only the first caller gets true. */
  async consumeRecoveryCode(userId: string, codeHash: string, now: Date) {
    const { count } = await prisma.recoveryCode.updateMany({ where: { userId, codeHash, usedAt: null }, data: { usedAt: now } });
    return count === 1;
  },

  remainingRecoveryCodes(userId: string) {
    return prisma.recoveryCode.count({ where: { userId, usedAt: null } });
  },

  // ── Email verification ────────────────────────────────────────────────────
  async issueVerification(tx: Tx, userId: string, tokenHash: string, expiresAt: Date) {
    await tx.emailVerificationToken.deleteMany({ where: { userId, usedAt: null } });
    return tx.emailVerificationToken.create({ data: { userId, tokenHash, expiresAt }, select: { id: true } });
  },

  liveVerification(tx: Tx, tokenHash: string, now: Date) {
    return tx.emailVerificationToken.findFirst({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      select: { id: true, userId: true, user: { select: { email: true, emailVerified: true } } },
    });
  },

  async consumeVerification(tx: Tx, id: string, userId: string, now: Date) {
    const { count } = await tx.emailVerificationToken.updateMany({ where: { id, usedAt: null }, data: { usedAt: now } });
    if (count !== 1) return false;
    await tx.user.updateMany({ where: { id: userId, emailVerified: null }, data: { emailVerified: now } });
    return true;
  },

  /** Google accounts arrive verified. */
  markVerified(userId: string, now: Date) {
    return prisma.user.updateMany({ where: { id: userId, emailVerified: null }, data: { emailVerified: now } });
  },

  purgeVerifications(before: Date) {
    return prisma.emailVerificationToken.deleteMany({ where: { OR: [{ expiresAt: { lt: before } }, { usedAt: { lt: before } }] } });
  },

  // ── Deletion ──────────────────────────────────────────────────────────────
  /** Live workspaces this user owns, with how many owners each has. */
  async ownedWorkspaces(tx: Tx, userId: string) {
    const rows = await tx.membership.findMany({
      where: { userId, role: "OWNER", tenant: { deletedAt: null } },
      select: { tenantId: true, tenant: { select: { name: true, slug: true, _count: { select: { memberships: { where: { role: "OWNER" } } } } } } },
    });
    return rows.map((r) => ({ tenantId: r.tenantId, name: r.tenant.name, slug: r.tenant.slug, owners: r.tenant._count.memberships }));
  },

  memberships(tx: Tx, userId: string) {
    return tx.membership.findMany({ where: { userId }, select: { id: true, tenantId: true, role: true } });
  },

  /** Cascades to memberships, sign-in links, codes and tokens; records keep their data, unassigned. */
  deleteUser(tx: Tx, userId: string) {
    return tx.user.delete({ where: { id: userId }, select: { email: true, name: true } });
  },
};
