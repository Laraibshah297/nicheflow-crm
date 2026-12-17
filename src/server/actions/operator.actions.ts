"use server";

import type { ActionResult } from "@/lib/utils";
import { requireUserForAction } from "@/server/auth/context";
import { OperatorService } from "@/server/services/operator.service";
import { toActionError } from "./_result";

/** Operator only (PLATFORM_ADMIN_EMAILS): record a manual payment or plan change. */
export async function setWorkspacePlanAction(slug: string, input: unknown): Promise<ActionResult<{ slug: string }>> {
  try {
    const r = await OperatorService.setPlan(await requireUserForAction(), String(slug), input);
    return { ok: true, data: { slug: r.slug } };
  } catch (e) {
    return toActionError(e);
  }
}
