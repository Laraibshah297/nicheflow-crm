import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/cron/auth";
import { WebhookDispatcher } from "@/server/services/webhook-dispatcher";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Every minute (docs/06): drain the webhook outbox. */
async function handle(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const stats = await WebhookDispatcher.run({ maxBatches: 8 });
  return NextResponse.json({ ok: true, ...stats });
}

export { handle as GET, handle as POST };
