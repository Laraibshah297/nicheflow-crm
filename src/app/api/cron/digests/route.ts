import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/cron/auth";
import { DigestService } from "@/server/services/digest.service";
import { EmailDispatcher } from "@/server/services/email-dispatcher";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Every 15 minutes (docs/06): queue the daily/weekly digests that are due (07:00 workspace time;
 * each period goes once per member), then drain the email outbox.
 */
async function handle(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const digests = await DigestService.runDue();
  const emails = await EmailDispatcher.run({ maxBatches: 8 });
  return NextResponse.json({ ok: true, digests, emails });
}

export { handle as GET, handle as POST };
