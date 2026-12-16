import { apiRoute, oneOf, pageParams, requireObject } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** ?status=open|done, ?assignee=me|<membershipId>, ?entityId, ?dealId, ?cursor, ?limit. */
export const GET = apiRoute(async (req, ctx) => {
  const url = new URL(req.url);
  const q = (k: string) => url.searchParams.get(k)?.slice(0, 40) || undefined;
  return {
    data: await RestService.listTasks(ctx, {
      status: oneOf(url, "status", ["open", "done"] as const) ?? "open",
      assignee: q("assignee"), entityId: q("entityId"), dealId: q("dealId"), ...pageParams(url),
    }),
  };
});

/** { title, dueDate?: "YYYY-MM-DD", dueTime?: "HH:MM" (workspace zone), priority?, assigneeId?, entityId?, dealId?, description? } */
export const POST = apiRoute(async (_req, ctx, _p, body) => ({ status: 201, data: await RestService.createTask(ctx, requireObject(body)) }));
