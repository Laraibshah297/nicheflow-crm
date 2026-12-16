import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/cron/auth";
import { AutomationService } from "@/server/services/automation.service";
import { WebhookDispatcher } from "@/server/services/webhook-dispatcher";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Daily (docs/06): date_field_due automations (idempotent per record per day), then flush webhooks. */
async function handle(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const automations = await AutomationService.runDaily();
  const webhooks = await WebhookDispatcher.run({ maxBatches: 8 });
  return NextResponse.json({ ok: true, automations, webhooks });
}

export { handle as GET, handle as POST };
