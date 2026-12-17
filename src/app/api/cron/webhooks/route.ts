import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/server/cron/auth";
import { BookingReminderService } from "@/server/services/booking-reminder.service";
import { PaymentService } from "@/server/services/payment.service";
import { TaskService } from "@/server/services/task.service";
import { EmailDispatcher } from "@/server/services/email-dispatcher";
import { WebhookDispatcher } from "@/server/services/webhook-dispatcher";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Every minute (docs/06): queue `task.due` events and client booking reminders, re-check pending
 * online payments, then drain the webhook and email outboxes.
 */
async function handle(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const tasksDue = await TaskService.emitDue();
  const reminders = await BookingReminderService.runDue();
  const payments = await PaymentService.reconcile();
  const [stats, emails] = await Promise.all([WebhookDispatcher.run({ maxBatches: 8 }), EmailDispatcher.run({ maxBatches: 8 })]);
  return NextResponse.json({ ok: true, tasksDue, reminders, payments, ...stats, emails });
}

export { handle as GET, handle as POST };
