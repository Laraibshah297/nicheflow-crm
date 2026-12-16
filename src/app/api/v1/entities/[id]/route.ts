import { apiRoute, requireObject } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(async (_req, ctx, { id }) => ({ data: await RestService.getEntity(ctx, id) }));

/** Partial update: omitted fields keep their value; customData is merged key by key. */
export const PATCH = apiRoute<{ id: string }>(async (_req, ctx, { id }, body) => ({ data: await RestService.patchEntity(ctx, id, requireObject(body)) }));
