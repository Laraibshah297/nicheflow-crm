import { apiRoute } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async (_req, ctx) => ({ data: RestService.me(ctx) }));
