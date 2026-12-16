"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/utils";
import type { DealInput, MoveDealInput, QuickAddDealInput } from "@/lib/validation/deals";
import { requireTenantForAction } from "@/server/auth/context";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";
import { toActionError } from "./_result";

/** Thin actions: resolve tenant (membership-checked) → service → revalidate → ActionResult. */
function revalidateWorkspace(slug: string) {
  revalidatePath(`/w/${slug}`, "layout");
}

export async function createDealAction(slug: string, input: DealInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const deal = await DealService.create(ctx, input);
    revalidateWorkspace(slug);
    return { ok: true, data: { id: deal.id } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function updateDealAction(slug: string, id: string, input: DealInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await DealService.update(ctx, String(id), input);
    revalidateWorkspace(slug);
    return { ok: true, data: { id } };
  } catch (e) {
    return toActionError(e);
  }
}

/**
 * Kanban drop. Deliberately does NOT revalidate the board's own route: the client owns the
 * board state (TanStack Query, optimistic) and refetches it on settle. Other pages read fresh data.
 */
export async function moveDealStageAction(
  slug: string,
  input: MoveDealInput,
): Promise<ActionResult<{ id: string; stageId: string; position: number; status: string; stageChanged: boolean }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const { deal, stageChanged } = await DealService.move(ctx, input);
    if (stageChanged) revalidatePath(`/w/${slug}`, "page");
    return { ok: true, data: { id: deal.id, stageId: deal.stageId, position: deal.position, status: deal.status, stageChanged } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function quickAddDealAction(
  slug: string,
  input: QuickAddDealInput,
): Promise<ActionResult<{ id: string; entityId: string; reusedEntity: boolean }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const r = await DealService.quickAdd(ctx, input);
    revalidatePath(`/w/${slug}`, "page");
    revalidatePath(`/w/${slug}/entities`, "page");
    return { ok: true, data: { id: r.deal.id, entityId: r.entity.id, reusedEntity: r.reusedEntity } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function deleteDealAction(slug: string, id: string): Promise<ActionResult<null>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await DealService.remove(ctx, String(id));
    revalidateWorkspace(slug);
    return { ok: true, data: null };
  } catch (e) {
    return toActionError(e);
  }
}

/** Record picker for the deal form. */
export async function searchEntitiesAction(slug: string, q: string): Promise<ActionResult<{ id: string; name: string; phone: string | null }[]>> {
  try {
    const ctx = await requireTenantForAction(slug);
    return { ok: true, data: await EntityService.search(ctx, String(q ?? "")) };
  } catch (e) {
    return toActionError(e);
  }
}
