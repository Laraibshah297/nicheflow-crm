import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export type QueuedEmail = { kind: string; to: string; replyTo?: string | null; subject: string; html: string; text: string };

/**
 * Email outbox (docs/02 §6c). `enqueue` runs inside the caller's transaction so a mail is queued
 * only if the change that caused it commits. The dispatcher methods work across tenants, like the
 * webhook dispatcher, because the worker has no tenant of its own.
 */
export const emailRepository = {
  enqueue(tx: Tx, tenantId: string, m: QueuedEmail) {
    return tx.emailMessage.create({
      data: { tenantId, kind: m.kind, to: m.to, replyTo: m.replyTo ?? null, subject: m.subject, html: m.html, text: m.text },
      select: { id: true },
    });
  },

  /** Account mail that belongs to no workspace (password reset). */
  enqueueSystem(tx: Tx, m: QueuedEmail) {
    return tx.emailMessage.create({
      data: { tenantId: null, kind: m.kind, to: m.to, replyTo: m.replyTo ?? null, subject: m.subject, html: m.html, text: m.text },
      select: { id: true },
    });
  },

  /** Lease due rows (push nextAttemptAt forward) so concurrent workers never send one twice. */
  claimDue(now: Date, limit: number, leaseMs: number, tenantId?: string) {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const scope = tenantId ? Prisma.sql`AND "tenantId" = ${tenantId}` : Prisma.empty;
    return prisma.$queryRaw<Array<{ id: string; tenantId: string | null }>>`
      UPDATE email_messages SET "nextAttemptAt" = ${leaseUntil}, "updatedAt" = now()
      WHERE id IN (
        SELECT id FROM email_messages
        WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now} ${scope}
        ORDER BY "nextAttemptAt", "createdAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "tenantId"`;
  },

  loadForSend(ids: string[]) {
    return prisma.emailMessage.findMany({
      where: { id: { in: ids } },
      orderBy: { createdAt: "asc" },
      select: { id: true, tenantId: true, to: true, replyTo: true, subject: true, html: true, text: true, attempt: true, tenant: { select: { name: true, deletedAt: true } } },
    });
  },

  // `tenantId` null = system mail; Prisma matches it with IS NULL.
  markSent(tenantId: string | null, id: string, attempt: number, providerId: string | null, now: Date) {
    return prisma.emailMessage.updateMany({
      where: { id, tenantId },
      data: { status: "SENT", attempt, sentAt: now, providerId, lastError: null },
    });
  },

  markRetry(tenantId: string | null, id: string, attempt: number, nextAttemptAt: Date, error: string) {
    return prisma.emailMessage.updateMany({ where: { id, tenantId }, data: { attempt, nextAttemptAt, lastError: error.slice(0, 1000) } });
  },

  markFailed(tenantId: string | null, id: string, attempt: number, error: string) {
    return prisma.emailMessage.updateMany({ where: { id, tenantId }, data: { status: "FAILED", attempt, lastError: error.slice(0, 1000) } });
  },

  /** Recent mail for a workspace (Settings → General "Email log"), newest first, no bodies. */
  recent(tenantId: string, limit = 20) {
    return prisma.emailMessage.findMany({
      where: { tenantId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { id: true, kind: true, to: true, subject: true, status: true, attempt: true, sentAt: true, lastError: true, createdAt: true },
    });
  },

  /** Daily cron: delivered or failed mail older than `before` (bodies can hold personal data). */
  purge(before: Date) {
    return prisma.emailMessage.deleteMany({ where: { status: { in: ["SENT", "FAILED"] }, createdAt: { lt: before } } });
  },
};
