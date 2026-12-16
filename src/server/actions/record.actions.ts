"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { ActionResult } from "@/lib/utils";
import type { CreateTaskInput, EntityInput } from "@/lib/validation/records";
import { requireTenantForAction } from "@/server/auth/context";
import { kpiTag } from "@/server/cache/dashboard";
import { ActivityService, TaskService } from "@/server/services/activity.service";
import { EntityService } from "@/server/services/entity.service";
import { kickWebhookDispatcher } from "./_dispatch";
import { toActionError } from "./_result";

/** Thin actions: resolve tenant (membership-checked) → service → revalidate → ActionResult. */
function revalidateRecords(ctx: { slug: string; tenantId: string }) {
  revalidatePath(`/w/${ctx.slug}`, "layout");
  revalidateTag(kpiTag(ctx.tenantId));
  kickWebhookDispatcher();
}

export async function createEntityAction(slug: string, input: EntityInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const entity = await EntityService.create(ctx, input);
    revalidateRecords(ctx);
    return { ok: true, data: { id: entity.id } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function updateEntityAction(slug: string, id: string, input: EntityInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await EntityService.update(ctx, String(id), input);
    revalidateRecords(ctx);
    return { ok: true, data: { id } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function deleteEntityAction(slug: string, id: string): Promise<ActionResult<null>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await EntityService.remove(ctx, String(id));
    revalidateRecords(ctx);
    return { ok: true, data: null };
  } catch (e) {
    return toActionError(e);
  }
}

export async function logActivityAction(
  slug: string,
  input: { type: "NOTE" | "CALL" | "EMAIL" | "MEETING"; body: string; entityId?: string; dealId?: string },
): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const a = await ActivityService.log(ctx, input);
    revalidateRecords(ctx);
    return { ok: true, data: { id: a.id } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function createTaskAction(slug: string, input: CreateTaskInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const t = await TaskService.create(ctx, input);
    revalidateRecords(ctx);
    return { ok: true, data: { id: t.id } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function setTaskCompletedAction(slug: string, id: string, completed: boolean): Promise<ActionResult<null>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await TaskService.setCompleted(ctx, String(id), Boolean(completed));
    revalidateRecords(ctx);
    return { ok: true, data: null };
  } catch (e) {
    return toActionError(e);
  }
}
