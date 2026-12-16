import { Prisma, type DeliveryStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

const endpointSelect = {
  id: true,
  url: true,
  description: true,
  events: true,
  enabled: true,
  failureCount: true,
  lastSuccessAt: true,
  disabledReason: true,
  createdAt: true,
} satisfies Prisma.WebhookEndpointSelect;

const deliverySelect = {
  id: true,
  endpointId: true,
  event: true,
  eventId: true,
  status: true,
  attempt: true,
  nextAttemptAt: true,
  responseStatus: true,
  responseBody: true,
  durationMs: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WebhookDeliverySelect;

export const webhookRepository = {
  /** Enabled endpoints subscribed to `event` (or "*"). */
  subscribedEndpoints(tx: Tx, tenantId: string, event: string) {
    return tx.webhookEndpoint.findMany({
      where: { tenantId, enabled: true, OR: [{ events: { has: event } }, { events: { has: "*" } }] },
      select: { id: true },
    });
  },
  /** Transactional outbox rows; the dispatcher sends them after commit. */
  enqueue(tx: Tx, tenantId: string, rows: Array<Omit<Prisma.WebhookDeliveryCreateManyInput, "tenantId">>) {
    return rows.length ? tx.webhookDelivery.createMany({ data: rows.map((r) => ({ ...r, tenantId })) }) : null;
  },

  // ── Endpoint admin ────────────────────────────────────────────────────────
  endpoints(tenantId: string) {
    return prisma.webhookEndpoint.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: endpointSelect });
  },
  endpoint(tx: Tx, tenantId: string, id: string) {
    return tx.webhookEndpoint.findFirst({ where: { id, tenantId }, select: { ...endpointSelect, secretEnc: true } });
  },
  countEndpoints(tx: Tx, tenantId: string) {
    return tx.webhookEndpoint.count({ where: { tenantId } });
  },
  createEndpoint(tx: Tx, tenantId: string, data: { url: string; description: string | null; events: string[]; enabled: boolean; secretEnc: string }) {
    return tx.webhookEndpoint.create({ data: { ...data, tenantId }, select: endpointSelect });
  },
  updateEndpoint(tx: Tx, tenantId: string, id: string, data: Prisma.WebhookEndpointUpdateManyMutationInput) {
    return tx.webhookEndpoint.updateMany({ where: { id, tenantId }, data });
  },
  deleteEndpoint(tx: Tx, tenantId: string, id: string) {
    return tx.webhookEndpoint.deleteMany({ where: { id, tenantId } });
  },

  // ── Delivery log ──────────────────────────────────────────────────────────
  deliveries(tenantId: string, endpointId: string, take = 25) {
    return prisma.webhookDelivery.findMany({ where: { tenantId, endpointId }, orderBy: { createdAt: "desc" }, take, select: deliverySelect });
  },
  delivery(tx: Tx, tenantId: string, id: string) {
    return tx.webhookDelivery.findFirst({ where: { id, tenantId }, select: { ...deliverySelect, payload: true } });
  },
  createDelivery(tx: Tx, tenantId: string, data: Omit<Prisma.WebhookDeliveryUncheckedCreateInput, "tenantId">) {
    return tx.webhookDelivery.create({ data: { ...data, tenantId }, select: deliverySelect });
  },

  /** Most recent live deal (with record + stage) for test payloads; null in an empty workspace. */
  sample(tx: Tx, tenantId: string) {
    return tx.deal.findFirst({
      where: { tenantId, deletedAt: null, entity: { deletedAt: null } },
      orderBy: { createdAt: "desc" },
      include: {
        entity: { select: { id: true, name: true, email: true, phone: true, customData: true } },
        stage: { select: { id: true, key: true, name: true, isWon: true, isLost: true, probability: true } },
      },
    });
  },

  // ── Dispatcher (system worker: crosses tenants, but every row update is { id, tenantId }) ──
  /**
   * Claim up to `limit` due PENDING deliveries by pushing their nextAttemptAt out by a lease.
   * SKIP LOCKED lets several dispatchers (cron + after() kicks) run without double-sending;
   * a crashed worker's rows become due again when the lease expires.
   */
  claimDue(now: Date, limit: number, leaseMs: number, tenantId?: string) {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const scope = tenantId ? Prisma.sql`AND "tenantId" = ${tenantId}` : Prisma.empty;
    return prisma.$queryRaw<Array<{ id: string; tenantId: string }>>`
      UPDATE webhook_deliveries SET "nextAttemptAt" = ${leaseUntil}, "updatedAt" = now()
      WHERE id IN (
        SELECT id FROM webhook_deliveries
        WHERE status = 'PENDING' AND "nextAttemptAt" <= ${now} ${scope}
        ORDER BY "nextAttemptAt", "createdAt"
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "tenantId"`;
  },
  loadForSend(ids: string[]) {
    return prisma.webhookDelivery.findMany({
      where: { id: { in: ids } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        tenantId: true,
        event: true,
        attempt: true,
        payload: true,
        endpoint: { select: { id: true, url: true, enabled: true, secretEnc: true } },
      },
    });
  },
  recordAttempt(
    tenantId: string,
    id: string,
    data: { status: DeliveryStatus; attempt: number; nextAttemptAt: Date; responseStatus: number | null; responseBody: string | null; durationMs: number | null },
  ) {
    return prisma.webhookDelivery.updateMany({ where: { id, tenantId }, data });
  },
  /** Consecutive-failure bookkeeping; disables the endpoint at `disableAt` failures. Returns the new count. */
  async endpointResult(tenantId: string, endpointId: string, ok: boolean, disableAt: number) {
    if (ok) {
      await prisma.webhookEndpoint.updateMany({ where: { id: endpointId, tenantId }, data: { failureCount: 0, lastSuccessAt: new Date() } });
      return 0;
    }
    const rows = await prisma.$queryRaw<Array<{ failureCount: number; enabled: boolean }>>`
      UPDATE webhook_endpoints SET "failureCount" = "failureCount" + 1,
        enabled = CASE WHEN "failureCount" + 1 >= ${disableAt} THEN false ELSE enabled END,
        "disabledReason" = CASE WHEN "failureCount" + 1 >= ${disableAt} AND enabled
          THEN ${`Disabled after ${disableAt} consecutive failed deliveries.`} ELSE "disabledReason" END,
        "updatedAt" = now()
      WHERE id = ${endpointId} AND "tenantId" = ${tenantId}
      RETURNING "failureCount", enabled`;
    return rows[0]?.failureCount ?? 0;
  },
};
