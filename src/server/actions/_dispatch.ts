import { after } from "next/server";
import { WebhookDispatcher } from "@/server/services/webhook-dispatcher";

/**
 * Send freshly queued webhooks right after the response is streamed, so receivers see events in
 * seconds without waiting for the every-minute cron. Safe to call often: the dispatcher leases
 * rows with SKIP LOCKED, and the cron still catches anything this misses (crash, timeout).
 */
export function kickWebhookDispatcher() {
  after(async () => {
    try {
      await WebhookDispatcher.run({ maxBatches: 2 });
    } catch (e) {
      console.error("[webhooks] after() dispatch failed", e);
    }
  });
}
