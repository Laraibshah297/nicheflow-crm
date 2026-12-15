import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";
import { ForbiddenError, can, hasRole, type Capability, type Role } from "@/lib/rbac";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import type { NicheKey, Terminology } from "@/types/blueprint";

/**
 * Application-layer guards (pages, layouts, server actions). Services receive the resulting
 * TenantContext and never resolve tenancy themselves. See CLAUDE.md §5 / docs/02 §2.
 */
export type TenantContext = {
  tenantId: string;
  slug: string;
  name: string;
  userId: string;
  membershipId: string;
  role: Role;
  niche: NicheKey;
  terminology: Terminology;
  currency: string;
  timezone: string;
};

export class UnauthenticatedError extends Error {
  readonly code = "UNAUTHENTICATED";
}

/** Session user id or null. Cached per request. */
export const getUserId = cache(async (): Promise<string | null> => {
  const session = await auth();
  return session?.user?.id ?? null;
});

/** For pages/layouts: redirects to /login when signed out. */
export async function requireUser(): Promise<string> {
  const id = await getUserId();
  if (!id) redirect("/login");
  return id;
}

/** For server actions: throws instead of redirecting so the action can return an ActionResult. */
export async function requireUserForAction(): Promise<string> {
  const id = await getUserId();
  if (!id) throw new UnauthenticatedError("Please sign in again.");
  return id;
}

const loadTenantContext = cache(async (slug: string, userId: string): Promise<TenantContext | null> => {
  const m = await tenantRepository.findMembershipBySlug(slug, userId);
  if (!m) return null;
  return {
    tenantId: m.tenant.id,
    slug: m.tenant.slug,
    name: m.tenant.name,
    userId,
    membershipId: m.id,
    role: m.role,
    niche: m.tenant.nicheKey as NicheKey,
    terminology: m.tenant.terminology as Terminology,
    currency: m.tenant.currency,
    timezone: m.tenant.timezone,
  };
});

/**
 * Resolve the workspace from the URL slug + session and verify membership.
 * Non-members get a 404 (not 403) so workspace slugs can't be probed.
 */
export async function requireTenant(slug: string): Promise<TenantContext> {
  const userId = await requireUser();
  const ctx = await loadTenantContext(slug, userId);
  if (!ctx) notFound();
  return ctx;
}

/** Action variant: throws ForbiddenError instead of rendering a 404. */
export async function requireTenantForAction(slug: string): Promise<TenantContext> {
  const userId = await requireUserForAction();
  const ctx = await loadTenantContext(slug, userId);
  if (!ctx) throw new ForbiddenError("Workspace not found or you're not a member.");
  return ctx;
}

export function requireRole(ctx: TenantContext, role: Role): void {
  if (!hasRole(ctx.role, role)) throw new ForbiddenError();
}

export function requireCapability(ctx: TenantContext, capability: Capability): void {
  if (!can(ctx.role, capability)) throw new ForbiddenError();
}
