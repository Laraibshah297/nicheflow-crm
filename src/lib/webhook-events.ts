import { DOMAIN_EVENTS, type DomainEvent } from "@/types/blueprint";

/** Event catalogue shown in Settings → Webhooks (docs/05 §5). Pure data; safe for client import. */
export const EVENT_DESCRIPTIONS: Record<DomainEvent, string> = {
  "entity.created": "A record is created",
  "entity.updated": "A record's fields change",
  "lead.created": "A new lead arrives",
  "deal.created": "A deal is created",
  "stage.changed": "A deal moves to another stage",
  "deal.won": "A deal enters a won stage",
  "deal.lost": "A deal enters a lost stage",
  "appointment.scheduled": "A booking is created",
  "appointment.updated": "A booking changes",
  "appointment.cancelled": "A booking is cancelled",
  "appointment.reminder_due": "A booking's client reminder is due (sent by email when the record has one; use it for WhatsApp/SMS)",
  "task.due": "A task is due within the hour",
  "invoice.paid": "An invoice is marked paid",
  "quote.accepted": "A quote is accepted (by the client on its share page, or marked by staff)",
  "quote.declined": "A quote is declined (by the client on its share page, or marked by staff)",
};

export const CORE_EVENTS: readonly DomainEvent[] = DOMAIN_EVENTS;

/** Custom events (from automations) follow `resource.past_tense_verb`. "*" subscribes to everything. */
export const EVENT_NAME_RE = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;
export const isValidEventName = (e: string) => e === "*" || EVENT_NAME_RE.test(e);

/** Sorted, de-duplicated list: core events first, then custom events emitted by automations. */
export function eventCatalogue(automationEvents: string[]): string[] {
  const custom = [...new Set(automationEvents)].filter((e) => !(CORE_EVENTS as readonly string[]).includes(e)).sort();
  return [...CORE_EVENTS, ...custom];
}
