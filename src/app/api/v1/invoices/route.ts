import { apiRoute, oneOf, pageParams } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** ?kind=INVOICE|QUOTE, ?status, ?entityId, ?dealId, ?cursor, ?limit. Read-only in v1. */
export const GET = apiRoute(async (req, ctx) => {
  const url = new URL(req.url);
  const q = (k: string) => url.searchParams.get(k)?.slice(0, 40) || undefined;
  return {
    data: await RestService.listInvoices(ctx, {
      kind: oneOf(url, "kind", ["INVOICE", "QUOTE"] as const),
      status: oneOf(url, "status", ["DRAFT", "SENT", "ACCEPTED", "PAID", "VOID", "OVERDUE"] as const),
      entityId: q("entityId"), dealId: q("dealId"), ...pageParams(url),
    }),
  };
});
