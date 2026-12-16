import { emailRepository } from "@/server/repositories/email.repository";
import { defaultMailSender, type MailSender } from "@/server/email/transport";

/** Retried at 1m, 5m, 30m, 2h → 5 attempts; 5xx (hard bounce) fails at once. */
export const EMAIL_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000];
export const EMAIL_MAX_ATTEMPTS = EMAIL_RETRY_DELAYS_MS.length + 1;
const LEASE_MS = 120_000;

/**
 * Drains the email outbox. Safe to run concurrently (rows leased with SKIP LOCKED). Called by
 * /api/cron/webhooks every minute and right after writes via `kickDispatchers()`.
 */
export const EmailDispatcher = {
  async run(opts: { now?: () => Date; limit?: number; maxBatches?: number; send?: MailSender; tenantId?: string } = {}) {
    const clock = opts.now ?? (() => new Date());
    const send = opts.send ?? defaultMailSender();
    const stats = { claimed: 0, sent: 0, retried: 0, failed: 0 };
    for (let batch = 0; batch < (opts.maxBatches ?? 4); batch++) {
      const claimed = await emailRepository.claimDue(clock(), opts.limit ?? 20, LEASE_MS, opts.tenantId);
      if (!claimed.length) break;
      stats.claimed += claimed.length;
      const rows = await emailRepository.loadForSend(claimed.map((c) => c.id));
      for (const m of rows) {
        const attempt = m.attempt + 1;
        if (m.tenant?.deletedAt) {
          await emailRepository.markFailed(m.tenantId, m.id, attempt, "Workspace deleted; not sent.");
          stats.failed++;
          continue;
        }
        const r = await send({ fromName: m.tenant?.name ?? null, to: m.to, replyTo: m.replyTo, subject: m.subject, html: m.html, text: m.text }).catch(
          (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "Send failed", permanent: false }),
        );
        if (r.ok) {
          await emailRepository.markSent(m.tenantId, m.id, attempt, r.id, clock());
          stats.sent++;
          continue;
        }
        const delay = EMAIL_RETRY_DELAYS_MS[attempt - 1];
        if (r.permanent || delay === undefined) {
          await emailRepository.markFailed(m.tenantId, m.id, attempt, r.error);
          stats.failed++;
        } else {
          await emailRepository.markRetry(m.tenantId, m.id, attempt, new Date(clock().getTime() + delay), r.error);
          stats.retried++;
        }
      }
      if (claimed.length < (opts.limit ?? 20)) break;
    }
    return stats;
  },
};
