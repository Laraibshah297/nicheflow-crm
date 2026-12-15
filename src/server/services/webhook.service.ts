import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { Tx } from "@/server/repositories/transaction";
import { webhookRepository } from "@/server/repositories/webhook.repository";
import type { ServiceContext } from "@/types/context";

export const WEBHOOK_API_VERSION = "2026-12-01";

/** JSON-safe copy: Decimal → string, Date → ISO (via toJSON). */
export const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/**
 * Domain-event emitter (docs/02 §6, docs/05 §5). Writes outbox rows INSIDE the caller's
 * transaction — never does HTTP — so events are sent iff the business write commits.
 */
export const WebhookService = {
  async emit(tx: Tx, ctx: ServiceContext, event: string, data: Record<string, unknown>) {
    const endpoints = await webhookRepository.subscribedEndpoints(tx, ctx.tenantId, event);
    if (!endpoints.length) return { queued: 0 };
    const eventId = `evt_${randomUUID().replace(/-/g, "")}`;
    const payload = toJson({
      id: eventId,
      type: event,
      createdAt: new Date().toISOString(),
      apiVersion: WEBHOOK_API_VERSION,
      tenant: { id: ctx.tenantId, slug: ctx.slug, niche: ctx.niche },
      meta: {
        terms: {
          entity: ctx.terminology.entity.singular,
          deal: ctx.terminology.deal.singular,
          booking: ctx.terminology.booking.singular,
        },
      },
      data,
    });
    await webhookRepository.enqueue(
      tx,
      ctx.tenantId,
      endpoints.map((e) => ({ endpointId: e.id, event, eventId, payload })),
    );
    return { queued: endpoints.length };
  },
};
