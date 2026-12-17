"use server";

import type { BookingImportChunkInput } from "@/lib/booking-import";
import type { DealImportChunkInput } from "@/lib/deal-import";
import type { ImportChunkInput } from "@/lib/import";
import type { ActionResult } from "@/lib/utils";
import { requireTenantForAction, type TenantContext } from "@/server/auth/context";
import { BookingImportService } from "@/server/services/booking-import.service";
import { DealImportService } from "@/server/services/deal-import.service";
import { ImportService } from "@/server/services/import.service";
import { recordAction } from "./_records";
import { toActionError } from "./_result";

type ImportResult = Awaited<ReturnType<typeof ImportService.run>>;
type DealImportResult = Awaited<ReturnType<typeof DealImportService.run>>;
type BookingImportResult = Awaited<ReturnType<typeof BookingImportService.run>>;

/** A dry run only validates, so it skips the cache revalidation that a real chunk does. */
async function chunkAction<T>(slug: string, dryRun: unknown, fn: (ctx: TenantContext) => Promise<T>): Promise<ActionResult<T>> {
  if (dryRun !== false) {
    try {
      return { ok: true, data: await fn(await requireTenantForAction(String(slug))) };
    } catch (e) {
      return toActionError(e);
    }
  }
  return recordAction(slug, fn);
}

/** One chunk (≤250 rows) of a CSV import of records, MANAGER+. */
export async function importEntitiesAction(slug: string, input: ImportChunkInput): Promise<ActionResult<ImportResult>> {
  return chunkAction(slug, input?.dryRun, (ctx) => ImportService.run(ctx, input));
}

/** One chunk (≤250 rows) of a CSV import of deals into one pipeline, MANAGER+. */
export async function importDealsAction(slug: string, input: DealImportChunkInput): Promise<ActionResult<DealImportResult>> {
  return chunkAction(slug, input?.dryRun, (ctx) => DealImportService.run(ctx, input));
}

/** One chunk (≤250 rows) of a CSV import of bookings, MANAGER+. */
export async function importBookingsAction(slug: string, input: BookingImportChunkInput): Promise<ActionResult<BookingImportResult>> {
  return chunkAction(slug, input?.dryRun, (ctx) => BookingImportService.run(ctx, input));
}
