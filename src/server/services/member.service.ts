import { decryptSecret, encryptSecret, newToken, sha256Hex } from "@/lib/crypto";
import { ForbiddenError, ROLE_RANK, canAssignRole, type Role } from "@/lib/rbac";
import { changeRoleSchema, inviteSchema, type InviteInput } from "@/lib/validation/settings";
import { appLink, renderEmail } from "@/lib/email";
import { auditRepository } from "@/server/repositories/audit.repository";
import { emailRepository } from "@/server/repositories/email.repository";
import { memberRepository } from "@/server/repositories/member.repository";
import { notificationRepository } from "@/server/repositories/notification.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { PlanService } from "./plan.service";
import { AuditService } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";

export const INVITE_TTL_DAYS = 7;

/** Admins can act on members strictly below Owner; only Owners touch Owners (PRD §5 footnote 2). */
function assertCanManage(actor: Role, targetCurrent: Role, targetNext?: Role) {
  if (!canAssignRole(actor, targetCurrent) || (targetNext && !canAssignRole(actor, targetNext)))
    throw new ForbiddenError(targetCurrent === "OWNER" || targetNext === "OWNER" ? "Only an Owner can manage Owners." : "You don't have permission to do that.");
}

function tokenFrom(enc: string | null): string | null {
  if (!enc) return null;
  try {
    return decryptSecret(enc);
  } catch {
    return null; // key rotated: the admin can re-invite for a fresh link
  }
}

function inviteEmail(inviter: { user: { name: string | null; email: string }; tenant: { name: string } }, role: Role, token: string) {
  const who = inviter.user.name ?? inviter.user.email;
  return renderEmail(`${who} invited you to ${inviter.tenant.name} on NicheFlow`, {
    eyebrow: inviter.tenant.name,
    heading: `Join ${inviter.tenant.name}`,
    paragraphs: [`${who} invited you to join ${inviter.tenant.name} on NicheFlow as ${role === "ADMIN" ? "an" : "a"} ${role.toLowerCase()}.`],
    cta: { label: "Accept invitation", url: appLink(`/invite/${token}`) },
    footer: `This invitation expires in ${INVITE_TTL_DAYS} days. If you weren't expecting it, you can ignore this email.`,
  });
}

/**
 * Members & invitations. The token is random, only its hash is indexed, and an encrypted copy lets
 * admins copy the link again until accepted. The invitee is also emailed the link (Phase 9).
 */
export const MemberService = {
  async list(ctx: ServiceContext, now = new Date()) {
    const [members, invites] = await Promise.all([memberRepository.list(ctx.tenantId), memberRepository.pendingInvitations(ctx.tenantId, now)]);
    return {
      members: members
        .map((m) => ({ id: m.id, role: m.role as Role, name: m.user.name, email: m.user.email, joinedAt: m.createdAt.toISOString(), isYou: m.id === ctx.membershipId }))
        .sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.joinedAt.localeCompare(b.joinedAt)),
      invitations: invites.map((i) => ({ id: i.id, email: i.email, role: i.role as Role, expiresAt: i.expiresAt.toISOString(), token: tokenFrom(i.tokenEnc) })),
    };
  },

  async invite(ctx: ServiceContext, raw: InviteInput, now = new Date()) {
    const input = inviteSchema.parse(raw);
    assertCanManage(ctx.role, input.role);
    const token = newToken();
    const invitation = await withTransaction(async (tx) => {
      if (await memberRepository.findByEmail(tx, ctx.tenantId, input.email)) throw new ValidationError(`${input.email} is already a member.`);
      await memberRepository.deleteOpenInvitations(tx, ctx.tenantId, input.email);
      await PlanService.assertRoom(tx, ctx.tenantId, "members", 1, now);
      const inv = await memberRepository.createInvitation(tx, ctx.tenantId, {
        email: input.email,
        role: input.role,
        tokenHash: sha256Hex(token),
        tokenEnc: encryptSecret(token),
        invitedById: ctx.membershipId,
        expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000),
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Invitation", resourceId: inv.id, changes: { email: input.email, role: input.role } });
      const inviter = await notificationRepository.recipient(tx, ctx.tenantId, ctx.membershipId);
      if (inviter) await emailRepository.enqueue(tx, ctx.tenantId, { kind: "invite", to: input.email, replyTo: inviter.user.email, ...inviteEmail(inviter, input.role, token) });
      return inv;
    });
    return { id: invitation.id, email: invitation.email, role: invitation.role as Role, token, expiresAt: invitation.expiresAt.toISOString() };
  },

  async revokeInvitation(ctx: ServiceContext, id: string) {
    return withTransaction(async (tx) => {
      const inv = await memberRepository.invitation(tx, ctx.tenantId, id);
      if (!inv || inv.acceptedAt) throw new NotFoundError("Invitation");
      assertCanManage(ctx.role, inv.role);
      await memberRepository.deleteInvitation(tx, ctx.tenantId, id);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Invitation", resourceId: id, changes: { email: inv.email } });
    });
  },

  async changeRole(ctx: ServiceContext, raw: { membershipId: string; role: Role }) {
    const input = changeRoleSchema.parse(raw);
    return withTransaction(async (tx) => {
      const m = await memberRepository.find(tx, ctx.tenantId, input.membershipId);
      if (!m) throw new NotFoundError("Member");
      if (m.id === ctx.membershipId) throw new ValidationError("You can't change your own role. Ask another Owner or Admin.");
      assertCanManage(ctx.role, m.role, input.role);
      if (m.role === input.role) return;
      if (m.role === "OWNER" && (await memberRepository.countOwners(tx, ctx.tenantId)) <= 1) throw new ValidationError("A workspace needs at least one Owner.");
      await memberRepository.setRole(tx, ctx.tenantId, m.id, input.role);
      await AuditService.record(tx, ctx, { action: "update", resourceType: "Membership", resourceId: m.id, changes: { role: [m.role, input.role], email: m.user.email } });
    });
  },

  /** Records owned by the member stay; their owner/assignee is cleared (FK ON DELETE SET NULL). */
  async remove(ctx: ServiceContext, membershipId: string) {
    return withTransaction(async (tx) => {
      const m = await memberRepository.find(tx, ctx.tenantId, membershipId);
      if (!m) throw new NotFoundError("Member");
      if (m.id === ctx.membershipId) throw new ValidationError("You can't remove yourself.");
      assertCanManage(ctx.role, m.role);
      if (m.role === "OWNER" && (await memberRepository.countOwners(tx, ctx.tenantId)) <= 1) throw new ValidationError("A workspace needs at least one Owner.");
      await memberRepository.remove(tx, ctx.tenantId, m.id);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Membership", resourceId: m.id, changes: { email: m.user.email, role: m.role } });
    });
  },

  /** What the accept page shows. Never reveals anything without a valid token. */
  async preview(token: string, now = new Date()) {
    return withTransaction(async (tx) => {
      const inv = await memberRepository.invitationByTokenHash(tx, sha256Hex(token));
      if (!inv || inv.tenant.deletedAt) return { status: "invalid" as const };
      const base = { workspace: inv.tenant.name, slug: inv.tenant.slug, email: inv.email, role: inv.role as Role };
      if (inv.acceptedAt) return { status: "accepted" as const, ...base };
      if (inv.expiresAt <= now) return { status: "expired" as const, ...base };
      return { status: "pending" as const, ...base };
    });
  },

  /** Accept as the signed-in user. The invite is bound to an email; it must match the account. */
  async accept(user: { id: string; email: string }, token: string, now = new Date()) {
    return withTransaction(async (tx) => {
      const inv = await memberRepository.invitationByTokenHash(tx, sha256Hex(token));
      if (!inv || inv.tenant.deletedAt) throw new NotFoundError("Invitation");
      if (inv.acceptedAt) throw new ValidationError("This invitation was already used.");
      if (inv.expiresAt <= now) throw new ValidationError("This invitation has expired. Ask for a new link.");
      if (inv.email.toLowerCase() !== user.email.toLowerCase())
        throw new ForbiddenError(`This invitation is for ${inv.email}. Sign in with that email to accept it.`);
      const existing = await memberRepository.membershipOf(tx, inv.tenantId, user.id);
      if (!existing) await PlanService.assertCanJoin(tx, inv.tenantId, now);
      const membership = existing ?? (await memberRepository.addMembership(tx, inv.tenantId, user.id, inv.role));
      await memberRepository.markAccepted(tx, inv.tenantId, inv.id, now);
      await auditRepository.record(tx, inv.tenantId, {
        actorId: membership.id,
        action: "accept",
        resourceType: "Invitation",
        resourceId: inv.id,
        changes: { email: inv.email, role: inv.role, alreadyMember: Boolean(existing) },
      });
      return { slug: inv.tenant.slug };
    });
  },
};

export type MemberList = Awaited<ReturnType<typeof MemberService.list>>;
