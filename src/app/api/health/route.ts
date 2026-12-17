import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/cron/auth";
import { HealthService } from "@/server/services/health.service";

export const dynamic = "force-dynamic";

/** GET /api/health → 200 ok|degraded, 503 down. Queue sizes only with `Authorization: Bearer CRON_SECRET`. */
export async function GET(req: Request) {
  const health = await HealthService.check(new Date(), isCronAuthorized(req));
  return NextResponse.json(health, { status: health.status === "down" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
