"use server";

import { cookies } from "next/headers";
import { LAST_WORKSPACE_COOKIE } from "@/lib/constants";
import type { ActionResult } from "@/lib/utils";
import { requireTenantForAction, requireUserForAction } from "@/server/auth/context";
import { TenantService, createWorkspaceSchema } from "@/server/services/tenant.service";
import { toActionError } from "./_result";

async function rememberWorkspace(slug: string) {
  (await cookies()).set(LAST_WORKSPACE_COOKIE, slug, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

/** Onboarding: workspace + niche config + optional demo data in one transaction. */
export async function createWorkspaceAction(input: unknown): Promise<ActionResult<{ slug: string }>> {
  try {
    const userId = await requireUserForAction();
    const data = createWorkspaceSchema.parse(input);
    const { tenant } = await TenantService.createWorkspace(userId, data);
    await rememberWorkspace(tenant.slug);
    return { ok: true, data: { slug: tenant.slug } };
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
