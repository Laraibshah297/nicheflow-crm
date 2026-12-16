/**
 * Niche Blueprint types — see docs/04-NICHE-BLUEPRINTS.md and docs/02-ARCHITECTURE.md §3.
 * Blueprints are templates: they are copied into tenant-owned rows on provisioning.
 */

export const NICHE_KEYS = [
  "dental",
  "medical",
  "garage",
  "software",
  "fintech",
  "accounting",
  "ecommerce",
  "real_estate",
  "law",
  "custom",
] as const;
export type NicheKey = (typeof NICHE_KEYS)[number];

// ── Terminology ──────────────────────────────────────────────────────────────

export const TERM_KEYS = [
  "entity",
  "deal",
  "booking",
  "resource",
  "task",
  "quote",
  "invoice",
  "pipeline",
] as const;
export type TermKey = (typeof TERM_KEYS)[number];
export type Term = { singular: string; plural: string };
export type Terminology = Record<TermKey, Term>;

// ── Custom fields ────────────────────────────────────────────────────────────

export const FIELD_TYPES = [
  "text",
  "textarea",
  "number",
  "currency",
  "date",
  "datetime",
  "boolean",
  "select",
  "multiselect",
  "email",
  "phone",
  "url",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TARGETS = ["ENTITY", "DEAL", "BOOKING"] as const;
export type FieldTarget = (typeof FIELD_TARGETS)[number];

export interface FieldValidation {
  min?: number;
  max?: number;
  pattern?: string;
  patternMessage?: string;
}

export interface FieldBlueprint {
  /** snake_case, stable forever — it is the JSONB key in `customData` */
  key: string;
  label: string;
  type: FieldType;
  target: FieldTarget;
  required?: boolean;
  options?: string[];
  validation?: FieldValidation;
  placeholder?: string;
  helpText?: string;
  section?: string;
  showOnCard?: boolean;
  filterable?: boolean;
}

// ── Pipelines ────────────────────────────────────────────────────────────────

export interface StageBlueprint {
  key: string;
  name: string;
  /** 0–100 */
  probability: number;
  color?: string;
  isWon?: boolean;
  isLost?: boolean;
}

export interface PipelineBlueprint {
  key: string;
  name: string;
  isDefault?: boolean;
  stages: StageBlueprint[];
}

// ── KPI DSL ──────────────────────────────────────────────────────────────────

export type KpiSource = "entity" | "deal" | "booking" | "task" | "invoice";
export type KpiPeriod = "7d" | "30d" | "90d" | "mtd" | "ytd" | "next_7d" | "next_30d";
export type KpiFormat = "number" | "currency" | "percent" | "days";

export type CustomConditionOp =
  | "eq"
  | "neq"
  | "in"
  | "gte"
  | "lte"
  | "exists"
  /** date field between today and today + value days */
  | "due_within_days"
  /** date field strictly before today */
  | "overdue"
  /** date field today or later */
  | "not_overdue";

export interface CustomCondition {
  key: string;
  op: CustomConditionOp;
  value?: string | number | boolean | string[];
}

export interface KpiFilter {
  /** deals only */
  status?: "open" | "won" | "lost";
  /** deals only */
  pipelineKey?: string;
  /** deals only — stage keys within pipelineKey (or the default pipeline) */
  stageKeys?: string[];
  period?: KpiPeriod;
  /** which timestamp the period applies to; sensible default per source */
  periodField?: "createdAt" | "closedAt" | "startsAt" | "issuedAt" | "dueAt" | "paidAt";
  custom?: CustomCondition[];
  invoiceKind?: "QUOTE" | "INVOICE";
  invoiceStatus?: Array<"DRAFT" | "SENT" | "ACCEPTED" | "PAID" | "VOID" | "OVERDUE">;
  bookingStatus?: Array<"SCHEDULED" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "NO_SHOW">;
  /** tasks only */
  completed?: boolean;
}

export type KpiMetric =
  | { kind: "count"; source: KpiSource; where?: KpiFilter }
  | {
      kind: "sum" | "avg";
      source: "deal" | "invoice" | "entity";
      /** `weighted_value` = value × stage.probability / 100 (deals only) */
      field: "value" | "weighted_value" | "total" | `custom.${string}`;
      where?: KpiFilter;
    }
  | { kind: "ratio"; numerator: KpiMetric; denominator: KpiMetric };

export interface KpiBlueprint {
  key: string;
  label: string;
  metric: KpiMetric;
  format: KpiFormat;
  /** lucide-react icon name */
  icon?: string;
  hint?: string;
}

// ── Automations ──────────────────────────────────────────────────────────────

export const DOMAIN_EVENTS = [
  "entity.created",
  "entity.updated",
  "lead.created",
  "deal.created",
  "stage.changed",
  "deal.won",
  "deal.lost",
  "appointment.scheduled",
  "appointment.updated",
  "appointment.cancelled",
  "appointment.reminder_due",
  "task.due",
  "invoice.paid",
  "quote.accepted",
  "quote.declined",
] as const;
export type DomainEvent = (typeof DOMAIN_EVENTS)[number];

export type AutomationTrigger =
  | {
      type: "event";
      event: DomainEvent;
      pipelineKey?: string;
      /** for stage.changed — the destination stage */
      stageKey?: string;
      where?: CustomCondition[];
    }
  | { type: "date_field_due"; target: FieldTarget; fieldKey: string; offsetDays: number };

export type AutomationAction =
  | { type: "emit_webhook"; event: string }
  | { type: "create_task"; title: string; dueInDays: number; priority?: "LOW" | "MEDIUM" | "HIGH" };

export interface AutomationBlueprint {
  key: string;
  name: string;
  trigger: AutomationTrigger;
  action: AutomationAction;
}

// ── Demo data ────────────────────────────────────────────────────────────────

/**
 * Demo values may use relative date tokens so demos never look stale:
 *   "@+14d" → today + 14 days (YYYY-MM-DD) · "@-30d" → 30 days ago.
 */
export type DemoValue = string | number | boolean | string[] | null;

export interface DemoDeal {
  title: string;
  value: number;
  stageKey: string;
  /** defaults to the blueprint's default pipeline */
  pipelineKey?: string;
  customData?: Record<string, DemoValue>;
  /** days ago the deal was created (spreads the dashboard trend) */
  createdDaysAgo?: number;
}

export interface DemoBooking {
  title: string;
  /** relative to today; negative = past */
  inDays: number;
  hour: number;
  durationMinutes: number;
  resource?: string;
  customData?: Record<string, DemoValue>;
}

export interface DemoEntity {
  name: string;
  kind?: "PERSON" | "ORGANIZATION";
  email?: string;
  phone?: string;
  tags?: string[];
  source?: string;
  customData?: Record<string, DemoValue>;
  deals?: DemoDeal[];
  bookings?: DemoBooking[];
  notes?: string[];
}

export interface DemoBlueprint {
  entities: DemoEntity[];
}

// ── The blueprint ────────────────────────────────────────────────────────────

export interface NicheBlueprint {
  key: NicheKey;
  version: number;
  name: string;
  tagline: string;
  description: string;
  /** lucide-react icon name for the niche card */
  icon: string;
  defaultCurrency?: string;
  terminology: Terminology;
  pipelines: PipelineBlueprint[];
  fields: FieldBlueprint[];
  kpis: KpiBlueprint[];
  automations: AutomationBlueprint[];
  bookingResources: string[];
  demo: DemoBlueprint;
}
