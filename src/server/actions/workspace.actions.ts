"use server";

import { cookies } from "next/headers";
import { LAST_WORKSPACE_COOKIE } from "@/lib/constants";
import type { ActionResult } from "@/lib/utils";
import { requireTenantForAction, requireUserForAction } from "@/server/auth/context";
import { onboardingInvitesSchema } from "@/lib/validation/settings";
import { MemberService } from "@/server/services/member.service";
import { TenantService, createWorkspaceSchema } from "@/server/services/tenant.service";
import { BlueprintService } from "@/server/services/blueprint.service";
import type { NicheBlueprint, NicheKey, Terminology } from "@/types/blueprint";
import { toActionError } from "./_result";
import { kickDispatchers } from "./_dispatch";

async function rememberWorkspace(slug: string) {
  (await cookies()).set(LAST_WORKSPACE_COOKIE, slug, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/**
 * Onboarding: workspace + niche config + optional demo data in one transaction, then the optional
 * "Invite team" rows. Invitations are created after the workspace exists; one that fails (e.g. the
 * owner's own email) is reported back but never rolls back the workspace.
 */
export async function createWorkspaceAction(
  input: unknown,
  rawInvites: unknown = [],
): Promise<ActionResult<{ slug: string; invited: number; inviteErrors: string[] }>> {
  try {
    const userId = await requireUserForAction();
    const data = createWorkspaceSchema.parse(input);
    const invites = onboardingInvitesSchema.parse(rawInvites ?? []);
    const { tenant, membership } = await TenantService.createWorkspace(userId, data);
    await rememberWorkspace(tenant.slug);

    const ctx = {
      tenantId: tenant.id,
      slug: tenant.slug,
      niche: tenant.nicheKey as NicheKey,
      terminology: tenant.terminology as unknown as Terminology,
      membershipId: membership.id,
      role: "OWNER" as const,
      timezone: tenant.timezone,
    };
    let invited = 0;
    const inviteErrors: string[] = [];
    for (const row of invites) {
      try {
        await MemberService.invite(ctx, row);
        invited++;
      } catch (e) {
        inviteErrors.push(`${row.email}: ${e instanceof Error ? e.message : "could not invite"}`);
      }
    }
    if (invited) kickDispatchers(); // invitation emails
    return { ok: true, data: { slug: tenant.slug, invited, inviteErrors } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function suggestSlugAction(name: string): Promise<ActionResult<{ slug: string }>> {
  try {
    await requireUserForAction();
    return { ok: true, data: { slug: await TenantService.availableSlug(String(name).slice(0, 80)) } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function switchWorkspaceAction(slug: string): Promise<ActionResult<{ slug: string }>> {
  try {
    const ctx = await requireTenantForAction(slug); // verifies membership
    await rememberWorkspace(ctx.slug);
    return { ok: true, data: { slug: ctx.slug } };
  } catch (e) {
    return toActionError(e);
  }
}

/** Custom Niche Builder: a built-in niche as a starting point ("blank" = the generic Custom niche). */
export async function nicheTemplateAction(key: string): Promise<ActionResult<NicheBlueprint>> {
  try {
    await requireUserForAction();
    return { ok: true, data: BlueprintService.template(key) };
  } catch (e) {
    return toActionError(e);
  }
}
