import type { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export const memberRepository = {
  list(tenantId: string) {
    return prisma.membership.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
      select: { id: true, role: true, createdAt: true, userId: true, user: { select: { name: true, email: true } } },
    });
  },
  find(tx: Tx, tenantId: string, membershipId: string) {
    return tx.membership.findFirst({ where: { id: membershipId, tenantId }, include: { user: { select: { email: true, name: true } } } });
  },
  findByEmail(tx: Tx, tenantId: string, email: string) {
    return tx.membership.findFirst({ where: { tenantId, user: { email: { equals: email, mode: "insensitive" } } }, select: { id: true } });
  },
  countOwners(tx: Tx, tenantId: string) {
    return tx.membership.count({ where: { tenantId, role: "OWNER" } });
  },
  setRole(tx: Tx, tenantId: string, membershipId: string, role: Role) {
    return tx.membership.updateMany({ where: { id: membershipId, tenantId }, data: { role } });
  },
  remove(tx: Tx, tenantId: string, membershipId: string) {
    return tx.membership.deleteMany({ where: { id: membershipId, tenantId } });
  },

  // ── Invitations ───────────────────────────────────────────────────────────
  pendingInvitations(tenantId: string, now: Date) {
    return prisma.invitation.findMany({
      where: { tenantId, acceptedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true, tokenEnc: true },
    });
  },
  invitation(tx: Tx, tenantId: string, id: string) {
    return tx.invitation.findFirst({ where: { id, tenantId } });
  },
  /** Replace any open invitation for the same email (re-invite = fresh link). */
  deleteOpenInvitations(tx: Tx, tenantId: string, email: string) {
    return tx.invitation.deleteMany({ where: { tenantId, email: { equals: email, mode: "insensitive" }, acceptedAt: null } });
  },
  createInvitation(tx: Tx, tenantId: string, data: { email: string; role: Role; tokenHash: string; tokenEnc: string; invitedById: string; expiresAt: Date }) {
    return tx.invitation.create({ data: { ...data, tenantId } });
  },
  deleteInvitation(tx: Tx, tenantId: string, id: string) {
    return tx.invitation.deleteMany({ where: { id, tenantId, acceptedAt: null } });
  },
  /**
   * Token lookup for the accept page. The only cross-tenant read here: the random token *is* the
   * capability, and only its SHA-256 hash is indexed.
   */
  invitationByTokenHash(tx: Tx, tokenHash: string) {
    return tx.invitation.findUnique({ where: { tokenHash }, include: { tenant: { select: { id: true, slug: true, name: true, deletedAt: true } } } });
  },
  markAccepted(tx: Tx, tenantId: string, id: string, at: Date) {
    return tx.invitation.updateMany({ where: { id, tenantId, acceptedAt: null }, data: { acceptedAt: at, tokenEnc: null } });
  },
  membershipOf(tx: Tx, tenantId: string, userId: string) {
    return tx.membership.findFirst({ where: { tenantId, userId } });
  },
  addMembership(tx: Tx, tenantId: string, userId: string, role: Role) {
    return tx.membership.create({ data: { tenantId, userId, role } });
  },
};
