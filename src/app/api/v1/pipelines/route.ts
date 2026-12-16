import { apiRoute } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** Pipelines with stage keys (use them as `pipelineKey` / `stageKey` on deals). */
export const GET = apiRoute(async (_req, ctx) => ({ data: { data: await RestService.pipelines(ctx) } }));
