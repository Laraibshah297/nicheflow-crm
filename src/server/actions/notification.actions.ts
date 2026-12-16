"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/utils";
import { requireTenantForAction } from "@/server/auth/context";
import { DigestService } from "@/server/services/digest.service";
import { NotificationService } from "@/server/services/notification.service";
import { kickDispatchers } from "./_dispatch";
import { toActionError } from "./_result";

/** Any member, own notifications only. `ids` omitted → mark all read. */
export async function markNotificationsReadAction(slug: string, ids?: string[]): Promise<ActionResult<{ updated: number }>> {
  try {
    const ctx = await requireTenantForAction(String(slug));
    const data = await NotificationService.markRead(ctx, Array.isArray(ids) ? ids.map(String) : undefined);
    revalidatePath(`/w/${ctx.slug}/notifications`);
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}

/** Any member: which notification emails they get (`{ email?: { [type]: boolean }, digest?: daily|weekly|off }`; parts left out are kept). */
export async function updateNotificationPrefsAction(slug: string, prefs: unknown): Promise<ActionResult<null>> {
  try {
    const ctx = await requireTenantForAction(String(slug));
    await NotificationService.setPrefs(ctx, prefs);
    revalidatePath(`/w/${ctx.slug}/notifications`);
    return { ok: true, data: null };
  } catch (e) {
    return toActionError(e);
  }
}

/** Any member: email themselves their digest now (current period; 5 per hour). */
export async function sendDigestNowAction(slug: string): Promise<ActionResult<{ to: string; frequency: "daily" | "weekly"; empty: boolean }>> {
  try {
    const ctx = await requireTenantForAction(String(slug));
    const data = await DigestService.sendNow(ctx);
    kickDispatchers();
    return { ok: true, data };
  } catch (e) {
    return toActionError(e);
  }
}
