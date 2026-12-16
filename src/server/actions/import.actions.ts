"use server";

import type { ImportChunkInput } from "@/lib/import";
import type { ActionResult } from "@/lib/utils";
import { requireTenantForAction } from "@/server/auth/context";
import { ImportService } from "@/server/services/import.service";
import { recordAction } from "./_records";
import { toActionError } from "./_result";

type ImportResult = Awaited<ReturnType<typeof ImportService.run>>;

/**
 * One chunk (≤250 rows) of a CSV import, MANAGER+. `dryRun: true` only validates, so it skips the
 * cache revalidation that a real chunk does.
 */
export async function importEntitiesAction(slug: string, input: ImportChunkInput): Promise<ActionResult<ImportResult>> {
  if (input?.dryRun !== false) {
    try {
      const ctx = await requireTenantForAction(String(slug));
      return { ok: true, data: await ImportService.run(ctx, input) };
    } catch (e) {
      return toActionError(e);
    }
  }
  return recordAction(slug, (ctx) => ImportService.run(ctx, input));
}
