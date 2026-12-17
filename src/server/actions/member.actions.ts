"use server";

import { assertEmailVerified } from "@/server/services/account.service";
import { cookies } from "next/headers";
import { LAST_WORKSPACE_COOKIE } from "@/lib/constants";
import type { Role } from "@/lib/rbac";
import type { ActionResult } from "@/lib/utils";
import type { InviteInput } from "@/lib/validation/settings";
import { requireUserForAction } from "@/server/auth/context";
import { userRepository } from "@/server/repositories/user.repository";
import { MemberService } from "@/server/services/member.service";
import { toActionError } from "./_result";
import { settingsAction } from "./_settings";

/** Returns the raw token once; the client builds `${origin}/invite/${token}`. */
export async function inviteMemberAction(slug: string, input: InviteInput) {
  return settingsAction(slug, "members.manage", async (ctx) => {
    await assertEmailVerified(ctx.userId);
    return MemberService.invite(ctx, input);
  });
}

export async function revokeInvitationAction(slug: string, id: string) {
  return settingsAction(slug, "members.manage", async (ctx) => {
    await MemberService.revokeInvitation(ctx, String(id));
    return null;
  });
}

export async function changeRoleAction(slug: string, input: { membershipId: string; role: Role }) {
  return settingsAction(slug, "members.manage", async (ctx) => {
    await MemberService.changeRole(ctx, input);
    return null;
  });
}

export async function removeMemberAction(slug: string, membershipId: string) {
  return settingsAction(slug, "members.manage", async (ctx) => {
    await MemberService.remove(ctx, String(membershipId));
    return null;
  });
}

export async function acceptInvitationAction(token: string): Promise<ActionResult<{ slug: string }>> {
  try {
    const userId = await requireUserForAction();
    const user = await userRepository.findById(userId);
    if (!user?.email) throw Object.assign(new Error("Please sign in again."), { code: "UNAUTHENTICATED" });
    const { slug } = await MemberService.accept({ id: user.id, email: user.email }, String(token));
    (await cookies()).set(LAST_WORKSPACE_COOKIE, slug, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return { ok: true, data: { slug } };
  } catch (e) {
    return toActionError(e);
  }
}
