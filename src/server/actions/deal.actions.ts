"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { ActionResult } from "@/lib/utils";
import type { DealInput, MoveDealInput, QuickAddDealInput } from "@/lib/validation/deals";
import { requireTenantForAction } from "@/server/auth/context";
import { kpiTag } from "@/server/cache/dashboard";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";
import { kickWebhookDispatcher } from "./_dispatch";
import { toActionError } from "./_result";

/** Thin actions: resolve tenant (membership-checked) → service → revalidate → ActionResult. */
function revalidateWorkspace(ctx: { slug: string; tenantId: string }) {
  revalidatePath(`/w/${ctx.slug}`, "layout");
  revalidateTag(kpiTag(ctx.tenantId));
  kickWebhookDispatcher();
}

export async function createDealAction(slug: string, input: DealInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    const deal = await DealService.create(ctx, input);
    revalidateWorkspace(ctx);
    return { ok: true, data: { id: deal.id } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function updateDealAction(slug: string, id: string, input: DealInput): Promise<ActionResult<{ id: string }>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await DealService.update(ctx, String(id), input);
    revalidateWorkspace(ctx);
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
    if (stageChanged) {
      revalidatePath(`/w/${slug}`, "page");
      revalidateTag(kpiTag(ctx.tenantId));
      kickWebhookDispatcher(); // stage.changed / deal.won / deal.lost were queued
    }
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
    revalidateTag(kpiTag(ctx.tenantId));
    kickWebhookDispatcher();
    return { ok: true, data: { id: r.deal.id, entityId: r.entity.id, reusedEntity: r.reusedEntity } };
  } catch (e) {
    return toActionError(e);
  }
}

export async function deleteDealAction(slug: string, id: string): Promise<ActionResult<null>> {
  try {
    const ctx = await requireTenantForAction(slug);
    await DealService.remove(ctx, String(id));
    revalidateWorkspace(ctx);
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

/** Deals of one record, for the booking and invoice forms. */
export async function entityDealsAction(slug: string, entityId: string): Promise<ActionResult<{ id: string; title: string; status: string; value: number }[]>> {
  try {
    const ctx = await requireTenantForAction(slug);
    return { ok: true, data: await DealService.forEntity(ctx, String(entityId).slice(0, 40)) };
  } catch (e) {
    return toActionError(e);
  }
}
