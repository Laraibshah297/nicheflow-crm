"use server";

import type { ActionResult } from "@/lib/utils";
import { TrashService } from "@/server/services/trash.service";
import { recordAction } from "./_records";

/** Manager+: put a deleted record back (see TrashService.restore for the rules). */
export async function restoreFromTrashAction(slug: string, type: string, id: string): Promise<ActionResult<{ type: string; id: string; title: string }>> {
  return recordAction(slug, (ctx) => TrashService.restore(ctx, String(type), String(id)));
}

/** Admin+: delete a record forever before the 30-day purge. */
export async function purgeFromTrashAction(slug: string, type: string, id: string): Promise<ActionResult<{ type: string; id: string }>> {
  return recordAction(slug, (ctx) => TrashService.purge(ctx, String(type), String(id)));
}
