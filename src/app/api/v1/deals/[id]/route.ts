import { apiRoute, requireObject } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(async (_req, ctx, { id }) => ({ data: await RestService.getDeal(ctx, id) }));

/** Partial update; `stageKey` moves the deal (stage.changed / deal.won / deal.lost fire as on the board). */
export const PATCH = apiRoute<{ id: string }>(async (_req, ctx, { id }, body) => ({ data: await RestService.patchDeal(ctx, id, requireObject(body)) }));
