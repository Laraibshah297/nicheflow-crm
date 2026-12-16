import { decryptSecret } from "@/lib/crypto";
import { webhookRepository } from "@/server/repositories/webhook.repository";
import { postSignedWebhook, type SendResult } from "@/server/webhooks/transport";

/** docs/05 §5: retried at 1m, 5m, 30m, 2h, 12h → 6 attempts in total. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 12 * 3_600_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
export const AUTO_DISABLE_AFTER = 20;
const LEASE_MS = 60_000;

export type Sender = typeof postSignedWebhook;

export function nextRetryAt(attempt: number, now: Date): Date | null {
  const delay = RETRY_DELAYS_MS[attempt - 1];
  return attempt >= MAX_ATTEMPTS || delay === undefined ? null : new Date(now.getTime() + delay);
}

const describe = (r: SendResult) => (r.error ? `Error: ${r.error}` : r.body).slice(0, 2000);

/**
 * Drains the webhook outbox (docs/02 §6.1). Safe to run concurrently: rows are leased with
 * FOR UPDATE SKIP LOCKED. Called by /api/cron/webhooks and right after writes via after().
 */
export const WebhookDispatcher = {
  async run(opts: { now?: () => Date; limit?: number; maxBatches?: number; send?: Sender; tenantId?: string } = {}) {
    const clock = opts.now ?? (() => new Date());
    const send = opts.send ?? postSignedWebhook;
    const stats = { claimed: 0, succeeded: 0, retried: 0, failed: 0 };
    for (let batch = 0; batch < (opts.maxBatches ?? 5); batch++) {
      const claimed = await webhookRepository.claimDue(clock(), opts.limit ?? 25, LEASE_MS, opts.tenantId);
      if (!claimed.length) break;
      stats.claimed += claimed.length;
      const rows = await webhookRepository.loadForSend(claimed.map((c) => c.id));
      await Promise.all(
        rows.map(async (d) => {
          const attempt = d.attempt + 1;
          if (!d.endpoint.enabled) {
            await webhookRepository.recordAttempt(d.tenantId, d.id, {
              status: "FAILED", attempt: d.attempt, nextAttemptAt: clock(), responseStatus: null, responseBody: "Endpoint disabled; not sent.", durationMs: null,
            });
            stats.failed++;
            return;
          }
          let result: SendResult;
          try {
            result = await send({ url: d.endpoint.url, secret: decryptSecret(d.endpoint.secretEnc), event: d.event, deliveryId: d.id, body: JSON.stringify(d.payload), now: clock() });
          } catch (e) {
            result = { status: null, ok: false, body: "", durationMs: 0, error: e instanceof Error ? e.message : "Send failed" };
          }
          const retryAt = result.ok ? null : nextRetryAt(attempt, clock());
          const status = result.ok ? "SUCCEEDED" : retryAt ? "PENDING" : "FAILED";
          await webhookRepository.recordAttempt(d.tenantId, d.id, {
            status,
            attempt,
            nextAttemptAt: retryAt ?? clock(),
            responseStatus: result.status,
            responseBody: describe(result),
            durationMs: result.durationMs,
          });
          await webhookRepository.endpointResult(d.tenantId, d.endpoint.id, result.ok, AUTO_DISABLE_AFTER);
          stats[status === "SUCCEEDED" ? "succeeded" : status === "PENDING" ? "retried" : "failed"]++;
        }),
      );
      if (claimed.length < (opts.limit ?? 25)) break;
    }
    return stats;
  },
};
