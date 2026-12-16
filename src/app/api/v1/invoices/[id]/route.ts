import { apiRoute } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

export const GET = apiRoute<{ id: string }>(async (_req, ctx, { id }) => ({ data: await RestService.getInvoice(ctx, id) }));
