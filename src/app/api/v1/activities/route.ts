import { apiRoute, requireObject } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** { type: NOTE|CALL|EMAIL|MEETING, body, entityId? , dealId? } */
export const POST = apiRoute(async (_req, ctx, _p, body) => ({ status: 201, data: await RestService.createActivity(ctx, requireObject(body)) }));
