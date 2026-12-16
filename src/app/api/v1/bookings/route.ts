import { ApiError, apiRoute, isoDateTime, requireObject } from "@/server/api/http";
import { RestService } from "@/server/services/rest.service";

export const dynamic = "force-dynamic";

/** ?from&to (ISO 8601, ≤ 62 days; default: the next 7 days), ?entityId. */
export const GET = apiRoute(async (req, ctx) => {
  const url = new URL(req.url);
  const from = isoDateTime(url, "from") ?? new Date();
  const to = isoDateTime(url, "to") ?? new Date(from.getTime() + 7 * 86_400_000);
  if (!(to > from) || to.getTime() - from.getTime() > 62 * 86_400_000) throw new ApiError(400, "Invalid range", "to must be after from, at most 62 days later.");
  return { data: await RestService.listBookings(ctx, { from, to, entityId: url.searchParams.get("entityId")?.slice(0, 40) || undefined }) };
});

/** Wall-clock in the workspace time zone: { entityId, title, date: "YYYY-MM-DD", startTime: "HH:MM", durationMinutes, … }. */
export const POST = apiRoute(async (_req, ctx, _p, body) => ({ status: 201, data: await RestService.createBooking(ctx, requireObject(body)) }));
