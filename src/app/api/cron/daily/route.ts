import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/cron/auth";
import { ApiKeyService } from "@/server/services/api-key.service";
import { AutomationService } from "@/server/services/automation.service";
import { InvoiceService } from "@/server/services/invoice.service";
import { WebhookDispatcher } from "@/server/services/webhook-dispatcher";
import { MaintenanceService } from "@/server/services/maintenance.service";
import { WorkspaceAdminService } from "@/server/services/workspace-admin.service";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily (docs/06): flag overdue invoices, date_field_due automations (idempotent per record per day),
 * purge idempotency keys and anything soft-deleted more than 30 days ago, prune old email bodies,
 * read notifications and rate-limit counters, then flush webhooks.
 */
async function handle(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const invoicesOverdue = await InvoiceService.markOverdue();
  const automations = await AutomationService.runDaily();
  const idempotencyPurged = await ApiKeyService.purgeIdempotency();
  const purged = await WorkspaceAdminService.purgeExpired();
  const housekeeping = await MaintenanceService.prune();
  const webhooks = await WebhookDispatcher.run({ maxBatches: 8 });
  return NextResponse.json({ ok: true, invoicesOverdue, automations, idempotencyPurged, purged, housekeeping, webhooks });
}

export { handle as GET, handle as POST };
