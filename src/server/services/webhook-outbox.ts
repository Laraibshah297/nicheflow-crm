import { effectivePlan } from "@/lib/plan";
import { planRepository } from "@/server/repositories/plan.repository";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { Tx } from "@/server/repositories/transaction";
import { webhookRepository } from "@/server/repositories/webhook.repository";
import type { NicheKey, Terminology } from "@/types/blueprint";

export const WEBHOOK_API_VERSION = "2026-12-01";

/** JSON-safe copy: Decimal → string, Date → ISO (via toJSON). */
export const toJson = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;

/** Who the event is about — enough to build the envelope (docs/05 §5). */
export type EventScope = { tenantId: string; slug: string; niche: NicheKey; terminology: Terminology };
/** Who caused an event: a member, or nobody (a client on a public page, a scheduled job). */
export type EventActor = EventScope & { membershipId: string | null; timezone?: string };

export function buildEnvelope(scope: EventScope, event: string, data: Record<string, unknown>, extra: { id?: string; test?: boolean } = {}) {
  return {
    id: extra.id ?? `evt_${randomUUID().replace(/-/g, "")}`,
    type: event,
    createdAt: new Date().toISOString(),
    apiVersion: WEBHOOK_API_VERSION,
    ...(extra.test ? { test: true } : {}),
    tenant: { id: scope.tenantId, slug: scope.slug, niche: scope.niche },
    meta: {
      terms: {
        entity: scope.terminology.entity.singular,
        deal: scope.terminology.deal.singular,
        booking: scope.terminology.booking.singular,
      },
    },
    data,
  };
}

/**
 * Transactional outbox: one PENDING WebhookDelivery per subscribed endpoint, written in the
 * caller's transaction. Never does HTTP — the dispatcher sends them after commit.
 */
export async function enqueueEvent(tx: Tx, scope: EventScope, event: string, data: Record<string, unknown>) {
  const endpoints = await webhookRepository.subscribedEndpoints(tx, scope.tenantId, event);
  if (!endpoints.length) return { queued: 0 };
  // Webhooks pause (nothing queued) while the plan doesn't include them.
  // (Reads the repository directly: plan.service imports audit.service, which imports this file.)
  const plan = await planRepository.planFields(tx, scope.tenantId);
  if (!plan || !effectivePlan(plan).plan.features.webhooks) return { queued: 0 };
  const envelope = buildEnvelope(scope, event, data);
  const payload = toJson(envelope);
  await webhookRepository.enqueue(
    tx,
    scope.tenantId,
    endpoints.map((e) => ({ endpointId: e.id, event, eventId: envelope.id, payload })),
  );
  return { queued: endpoints.length };
}
