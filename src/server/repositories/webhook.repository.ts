import type { Prisma } from "@prisma/client";
import type { Tx } from "./transaction";

export const webhookRepository = {
  /** Enabled endpoints subscribed to `event` (or "*"). */
  subscribedEndpoints(tx: Tx, tenantId: string, event: string) {
    return tx.webhookEndpoint.findMany({
      where: { tenantId, enabled: true, OR: [{ events: { has: event } }, { events: { has: "*" } }] },
      select: { id: true },
    });
  },
  /** Transactional outbox rows; the dispatcher (Phase 6) sends them. */
  enqueue(tx: Tx, tenantId: string, rows: Array<Omit<Prisma.WebhookDeliveryCreateManyInput, "tenantId">>) {
    return rows.length ? tx.webhookDelivery.createMany({ data: rows.map((r) => ({ ...r, tenantId })) }) : null;
  },
};
