import { apiRoute, pageParams, requireObject } from "@/server/api/http";
import { RestService, translateCustomParams } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** ?pipeline, ?stage (keys), ?status=OPEN|WON|LOST, ?entityId, ?owner=me, ?custom[key]…, ?cursor, ?limit. */
export const GET = apiRoute(async (req, ctx) => {
  const url = new URL(req.url);
  return { data: await RestService.listDeals(ctx, translateCustomParams(url.searchParams), pageParams(url)) };
});

/** Stage by `stageId`, or `pipelineKey` + `stageKey` (default pipeline / first stage when omitted). */
export const POST = apiRoute(async (_req, ctx, _p, body) => ({ status: 201, data: await RestService.createDeal(ctx, requireObject(body)) }));
