import { after } from "next/server";
import { EmailDispatcher } from "@/server/services/email-dispatcher";
import { WebhookDispatcher } from "@/server/services/webhook-dispatcher";

/**
 * Send freshly queued webhooks and emails right after the response is streamed, so receivers see
 * them in seconds without waiting for the every-minute cron. Safe to call often: both dispatchers
 * lease rows with SKIP LOCKED, and the cron still catches anything this misses (crash, timeout).
 */
export function kickWebhookDispatcher() {
  after(async () => {
    const [webhooks, emails] = await Promise.allSettled([WebhookDispatcher.run({ maxBatches: 2 }), EmailDispatcher.run({ maxBatches: 1 })]);
    if (webhooks.status === "rejected") console.error("[webhooks] after() dispatch failed", webhooks.reason);
    if (emails.status === "rejected") console.error("[email] after() dispatch failed", emails.reason);
  });
}

/** Clearer name for new call sites; same behaviour. */
export const kickDispatchers = kickWebhookDispatcher;
