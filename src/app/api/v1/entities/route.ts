import { apiRoute, pageParams, requireObject } from "@/server/api/http";
import { RestService, translateCustomParams } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** ?q, ?tag, ?owner=me, ?custom[key]=v, ?custom[key][gte|lte]=v, ?cursor, ?limit (1–100). */
export const GET = apiRoute(async (req, ctx) => {
  const url = new URL(req.url);
  const { limit } = pageParams(url);
  return { data: await RestService.listEntities(ctx, translateCustomParams(url.searchParams), limit) };
});

export const POST = apiRoute(async (_req, ctx, _p, body) => ({ status: 201, data: await RestService.createEntity(ctx, requireObject(body)) }));
