import { revalidatePath, revalidateTag } from "next/cache";
import type { Capability } from "@/lib/rbac";
import type { ActionResult } from "@/lib/utils";
import { requireCapability, requireTenantForAction, type TenantContext } from "@/server/auth/context";
import { kpiTag } from "@/server/cache/dashboard";
import { kickDispatchers } from "./_dispatch";
import { toActionError } from "./_result";

/**
 * Shared shape of every Settings action: membership-checked tenant → capability (ADMIN+) →
 * service → revalidate the workspace (terms, stages and fields feed every page) → send queued
 * mail/webhooks (e.g. invitation emails) after the response → ActionResult.
 */
export async function settingsAction<T>(slug: string, capability: Capability, fn: (ctx: TenantContext) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const ctx = await requireTenantForAction(String(slug));
    requireCapability(ctx, capability);
    const data = await fn(ctx);
    revalidatePath(`/w/${ctx.slug}`, "layout");
    revalidateTag(kpiTag(ctx.tenantId));
    kickDispatchers();
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}
