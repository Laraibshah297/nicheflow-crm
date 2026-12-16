import { apiRoute, requireObject } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(async (_req, ctx, { id }) => ({ data: await RestService.getBooking(ctx, id) }));

/** Partial update (reschedule, status, notes…). Conflicts are re-checked. */
export const PATCH = apiRoute<{ id: string }>(async (_req, ctx, { id }, body) => ({ data: await RestService.patchBooking(ctx, id, requireObject(body)) }));
