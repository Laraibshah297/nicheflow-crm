import { revalidatePath, revalidateTag } from "next/cache";
import type { ActionResult } from "@/lib/utils";
import { requireTenantForAction, type TenantContext } from "@/server/auth/context";
import { kpiTag } from "@/server/cache/dashboard";
import { kickWebhookDispatcher } from "./_dispatch";
import { toActionError } from "./_result";

/**
 * Thin record action: membership-checked tenant → service → revalidate the workspace + KPI cache
 * → send any queued webhooks after the response. Never throws across the network boundary.
 */
export async function recordAction<T>(slug: string, fn: (ctx: TenantContext) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const data = await fn(ctx);
    revalidatePath(`/w/${ctx.slug}`, "layout");
    revalidateTag(kpiTag(ctx.tenantId));
    kickWebhookDispatcher();
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}
