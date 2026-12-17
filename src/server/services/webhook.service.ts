import { PlanService } from "./plan.service";
import { decryptSecret, encryptSecret, newWebhookSecret } from "@/lib/crypto";
import { addDaysIso, todayIn } from "@/lib/kpi";
import { webhookEndpointInputSchema, type WebhookEndpointInput } from "@/lib/validation/settings";
import { eventCatalogue, isValidEventName } from "@/lib/webhook-events";
import { settingsRepository } from "@/server/repositories/settings.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import { webhookRepository } from "@/server/repositories/webhook.repository";
import { checkWebhookUrl } from "@/server/webhooks/url-guard";
import { postSignedWebhook } from "@/server/webhooks/transport";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { AutomationService } from "./automation.service";
import { NotFoundError, ValidationError } from "./errors";
import { buildEnvelope, enqueueEvent, toJson, type EventActor } from "./webhook-outbox";

export { WEBHOOK_API_VERSION, toJson } from "./webhook-outbox";

export const MAX_ENDPOINTS = 10;

type Sample = Awaited<ReturnType<typeof webhookRepository.sample>>;

/** Synthetic `data` for the test button, shaped like the real event and built from a real record when there is one. */
function sampleData(event: string, ctx: ServiceContext, s: Sample): Record<string, unknown> {
  const entity = s?.entity
    ? { id: s.entity.id, name: s.entity.name, email: s.entity.email, phone: s.entity.phone, customData: s.entity.customData }
    : { id: "ent_sample", name: `Sample ${ctx.terminology.entity.singular}`, email: "sample@example.com", phone: "+10000000000", customData: {} };
  const stage = s ? { id: s.stage.id, key: s.stage.key, name: s.stage.name, isWon: s.stage.isWon, isLost: s.stage.isLost, probability: s.stage.probability } : { id: "stg_sample", key: "new", name: "New", isWon: false, isLost: false, probability: 10 };
  const deal = s
    ? { id: s.id, title: s.title, value: s.value.toString(), status: s.status, pipelineId: s.pipelineId, stageId: s.stageId, entityId: s.entityId, ownerId: s.ownerId, customData: s.customData }
    : { id: "deal_sample", title: `Sample ${ctx.terminology.deal.singular}`, value: "1000.00", status: "OPEN", pipelineId: "pl_sample", stageId: stage.id, entityId: entity.id, ownerId: null, customData: {} };
  const today = todayIn(ctx.timezone ?? "UTC");
  switch (event) {
    case "entity.created":
      return { entity };
    case "entity.updated":
      return { entity, changes: { name: [`${entity.name} (old)`, entity.name] } };
    case "lead.created":
      return { entity, deal };
    case "deal.created":
    case "deal.won":
    case "deal.lost":
      return { deal, entity, stage };
    case "stage.changed":
      return { deal, entity, fromStage: { ...stage, key: "previous_stage", name: "Previous stage" }, toStage: stage, movedBy: { membershipId: ctx.membershipId, role: ctx.role } };
    case "appointment.scheduled":
    case "appointment.updated":
    case "appointment.cancelled":
      return { booking: { id: "bk_sample", title: `Sample ${ctx.terminology.booking.singular}`, startsAt: `${addDaysIso(today, 1)}T10:00:00.000Z`, status: event.endsWith("cancelled") ? "CANCELLED" : "SCHEDULED" }, entity };
    case "task.due":
      return {
        task: { id: "task_sample", title: `Sample ${ctx.terminology.task.singular.toLowerCase()}`, description: null, priority: "MEDIUM", dueAt: new Date(Date.now() + 3_600_000).toISOString(), allDay: false, completedAt: null },
        assignee: { id: ctx.membershipId, name: "Sample member", email: "member@example.com" },
        entity: { id: entity.id, name: entity.name, phone: null },
        deal: null,
      };
    case "invoice.paid":
      return { invoice: { id: "inv_sample", number: "INV-0001", total: "1000.00", status: "PAID" }, entity };
    default:
      return { entity, field: { key: "due_date" }, dueDate: addDaysIso(today, 14), daysUntilDue: 14 };
  }
}

/**
 * Domain events + webhook endpoint admin (docs/02 §6, docs/05 §5).
 * `emit` never does HTTP: it writes outbox rows in the caller's transaction and runs event
 * automations there too. Delivery happens in WebhookDispatcher after commit.
 */
export const WebhookService = {
  async emit(tx: Tx, ctx: EventActor, event: string, data: Record<string, unknown>) {
    const res = await enqueueEvent(tx, ctx, event, data);
    await AutomationService.onEvent(tx, ctx, event, data);
    return res;
  },

  async catalogue(ctx: ServiceContext) {
    return eventCatalogue(await settingsRepository.automationEvents(ctx.tenantId));
  },

  async list(ctx: ServiceContext) {
    const endpoints = await webhookRepository.endpoints(ctx.tenantId);
    const deliveries = await Promise.all(endpoints.map((e) => webhookRepository.deliveries(ctx.tenantId, e.id, 20)));
    return endpoints.map((e, i) => ({
      ...e,
      lastSuccessAt: e.lastSuccessAt?.toISOString() ?? null,
      createdAt: e.createdAt.toISOString(),
      deliveries: deliveries[i].map((d) => ({
        ...d,
        nextAttemptAt: d.nextAttemptAt.toISOString(),
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
      })),
    }));
  },

  async create(ctx: ServiceContext, raw: WebhookEndpointInput) {
    const input = webhookEndpointInputSchema.parse(raw);
    const url = checkWebhookUrl(input.url);
    const secret = newWebhookSecret();
    await PlanService.assertFeature(undefined, ctx.tenantId, "webhooks");
    const endpoint = await withTransaction(async (tx) => {
      if ((await webhookRepository.countEndpoints(tx, ctx.tenantId)) >= MAX_ENDPOINTS) throw new ValidationError(`A workspace can have at most ${MAX_ENDPOINTS} webhook endpoints.`);
      const e = await webhookRepository.createEndpoint(tx, ctx.tenantId, { url, description: input.description ?? null, events: input.events, enabled: input.enabled, secretEnc: encryptSecret(secret) });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "WebhookEndpoint", resourceId: e.id, changes: { url, events: input.events } });
      return e;
    });
    return { id: endpoint.id, secret };
  },

  async update(ctx: ServiceContext, id: string, raw: WebhookEndpointInput) {
    const input = webhookEndpointInputSchema.parse(raw);
    const url = checkWebhookUrl(input.url);
    return withTransaction(async (tx) => {
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, id);
      if (!e) throw new NotFoundError("Webhook endpoint");
      const reenabled = input.enabled && !e.enabled;
      await webhookRepository.updateEndpoint(tx, ctx.tenantId, id, {
        url,
        description: input.description ?? null,
        events: input.events,
        enabled: input.enabled,
        ...(reenabled ? { failureCount: 0, disabledReason: null } : {}),
      });
      await AuditService.record(tx, ctx, {
        action: "update",
        resourceType: "WebhookEndpoint",
        resourceId: id,
        changes: { url: [e.url, url], events: [e.events, input.events], enabled: [e.enabled, input.enabled] },
      });
    });
  },

  async setEnabled(ctx: ServiceContext, id: string, enabled: boolean) {
    return withTransaction(async (tx) => {
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, id);
      if (!e) throw new NotFoundError("Webhook endpoint");
      await webhookRepository.updateEndpoint(tx, ctx.tenantId, id, { enabled, ...(enabled ? { failureCount: 0, disabledReason: null } : {}) });
      await AuditService.record(tx, ctx, { action: "update", resourceType: "WebhookEndpoint", resourceId: id, changes: { enabled: [e.enabled, enabled] } });
    });
  },

  async remove(ctx: ServiceContext, id: string) {
    return withTransaction(async (tx) => {
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, id);
      if (!e) throw new NotFoundError("Webhook endpoint");
      await webhookRepository.deleteEndpoint(tx, ctx.tenantId, id);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "WebhookEndpoint", resourceId: id, changes: { url: e.url } });
    });
  },

  /** Admin+ may re-reveal the signing secret (docs/02 §6.2). Audited. */
  async revealSecret(ctx: ServiceContext, id: string) {
    return withTransaction(async (tx) => {
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, id);
      if (!e) throw new NotFoundError("Webhook endpoint");
      await AuditService.record(tx, ctx, { action: "reveal_secret", resourceType: "WebhookEndpoint", resourceId: id });
      return decryptSecret(e.secretEnc);
    });
  },

  async rotateSecret(ctx: ServiceContext, id: string) {
    const secret = newWebhookSecret();
    await withTransaction(async (tx) => {
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, id);
      if (!e) throw new NotFoundError("Webhook endpoint");
      await webhookRepository.updateEndpoint(tx, ctx.tenantId, id, { secretEnc: encryptSecret(secret) });
      await AuditService.record(tx, ctx, { action: "rotate_secret", resourceType: "WebhookEndpoint", resourceId: id });
    });
    return secret;
  },

  /**
   * "Send test" (docs/05 §5): a synthetic event (`"test": true`) built from the tenant's real
   * terminology and a sample record, signed with the real secret, sent synchronously. Logged as a
   * delivery, never retried, and it doesn't count towards auto-disable.
   */
  async sendTest(ctx: ServiceContext, id: string, event: string, send = postSignedWebhook) {
    if (!isValidEventName(event) || event === "*") throw new ValidationError("Pick an event to send.");
    const prepared = await withTransaction(async (tx) => {
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, id);
      if (!e) throw new NotFoundError("Webhook endpoint");
      const envelope = buildEnvelope(ctx, event, sampleData(event, ctx, await webhookRepository.sample(tx, ctx.tenantId)), { test: true });
      // Parked far in the future so the dispatcher never picks the test row up.
      const delivery = await webhookRepository.createDelivery(tx, ctx.tenantId, {
        endpointId: e.id,
        event,
        eventId: envelope.id,
        payload: toJson(envelope),
        status: "PENDING",
        nextAttemptAt: new Date(Date.now() + 365 * 86_400_000),
      });
      return { url: e.url, secret: decryptSecret(e.secretEnc), body: JSON.stringify(envelope), deliveryId: delivery.id };
    });
    const r = await send({ url: prepared.url, secret: prepared.secret, event, deliveryId: prepared.deliveryId, body: prepared.body });
    await webhookRepository.recordAttempt(ctx.tenantId, prepared.deliveryId, {
      status: r.ok ? "SUCCEEDED" : "FAILED",
      attempt: 1,
      nextAttemptAt: new Date(),
      responseStatus: r.status,
      responseBody: (r.error ? `Error: ${r.error}` : r.body).slice(0, 2000),
      durationMs: r.durationMs,
    });
    return { ok: r.ok, status: r.status, durationMs: r.durationMs, body: r.body.slice(0, 500), error: r.error ?? null, deliveryId: prepared.deliveryId };
  },

  /** Queue the same event again as a new delivery (same event id, so receivers can dedupe). */
  async redeliver(ctx: ServiceContext, deliveryId: string) {
    return withTransaction(async (tx) => {
      const d = await webhookRepository.delivery(tx, ctx.tenantId, deliveryId);
      if (!d) throw new NotFoundError("Delivery");
      const e = await webhookRepository.endpoint(tx, ctx.tenantId, d.endpointId);
      if (!e) throw new NotFoundError("Webhook endpoint");
      if (!e.enabled) throw new ValidationError("Enable the endpoint before redelivering.");
      const copy = await webhookRepository.createDelivery(tx, ctx.tenantId, { endpointId: e.id, event: d.event, eventId: d.eventId, payload: toJson(d.payload), status: "PENDING" });
      await AuditService.record(tx, ctx, { action: "redeliver", resourceType: "WebhookDelivery", resourceId: d.id, changes: { newDeliveryId: copy.id } });
      return { id: copy.id };
    });
  },
};

export type WebhookEndpointView = Awaited<ReturnType<typeof WebhookService.list>>[number];
