import { z } from "zod";
import { ROLES } from "@/lib/rbac";
import { isValidEventName } from "@/lib/webhook-events";
import { DOMAIN_EVENTS, FIELD_TARGETS, FIELD_TYPES, TERM_KEYS, type TermKey } from "@/types/blueprint";

/**
 * Settings input schemas, shared by client forms and the services (docs/05 §3).
 * Keys (stage/field/automation) are generated server-side on create and never change afterwards.
 */
export const KEY_RE = /^[a-z][a-z0-9_]{0,47}$/;
const id = z.string().min(1).max(64);
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Use a hex colour like #22C55E");

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isValidRegex(p: string): boolean {
  try {
    new RegExp(p);
    return true;
  } catch {
    return false;
  }
}

// ── General ──────────────────────────────────────────────────────────────────
export const generalSettingsSchema = z.object({
  name: z.string().trim().min(2, "At least 2 characters").max(80),
  timezone: z.string().trim().refine(isValidTimeZone, "Unknown time zone"),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "3-letter ISO code, e.g. USD"),
  staffSeesAllRecords: z.boolean(),
  /** Chairs, bays, rooms… offered in the booking form. Existing bookings keep their value. */
  bookingResources: z
    .array(z.string().trim().min(1).max(60))
    .max(30, "Up to 30 resources")
    .default([])
    .refine((r) => new Set(r.map((x) => x.toLowerCase())).size === r.length, "Each resource must be unique"),
});
export type GeneralSettingsInput = z.input<typeof generalSettingsSchema>;

// ── Pipelines & stages ───────────────────────────────────────────────────────
export const stageInputSchema = z
  .object({
    pipelineId: id,
    id: id.optional(),
    name: z.string().trim().min(1, "Required").max(60),
    color: hex,
    probability: z.coerce.number().int().min(0).max(100),
    isWon: z.boolean().default(false),
    isLost: z.boolean().default(false),
  })
  .refine((s) => !(s.isWon && s.isLost), { path: ["isLost"], message: "A stage can't be both won and lost" });
export type StageInput = z.input<typeof stageInputSchema>;

export const reorderStagesSchema = z.object({ pipelineId: id, ids: z.array(id).min(1).max(50) });
export const deleteStageSchema = z.object({ id, moveDealsToStageId: id.optional() });
export const pipelineRenameSchema = z.object({ pipelineId: id, name: z.string().trim().min(1).max(60) });

// ── Custom fields ────────────────────────────────────────────────────────────
const optionalNumber = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().optional());
const optionalText = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());

export const fieldDefinitionInputSchema = z
  .object({
    id: id.optional(),
    target: z.enum(FIELD_TARGETS),
    label: z.string().trim().min(1, "Required").max(60),
    type: z.enum(FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(60)).max(100).default([]),
    required: z.boolean().default(false),
    showOnCard: z.boolean().default(false),
    filterable: z.boolean().default(false),
    placeholder: optionalText(80),
    helpText: optionalText(200),
    section: optionalText(40),
    min: optionalNumber,
    max: optionalNumber,
    pattern: optionalText(200),
    patternMessage: optionalText(120),
  })
  .refine((f) => !["select", "multiselect"].includes(f.type) || new Set(f.options).size === f.options.length, {
    path: ["options"],
    message: "Options must be unique",
  })
  .refine((f) => !["select", "multiselect"].includes(f.type) || f.options.length > 0, {
    path: ["options"],
    message: "Add at least one option",
  })
  .refine((f) => f.min === undefined || f.max === undefined || f.min <= f.max, { path: ["max"], message: "Max must be ≥ min" })
  .refine((f) => !f.pattern || isValidRegex(f.pattern), { path: ["pattern"], message: "Invalid regular expression" });
export type FieldDefinitionInput = z.input<typeof fieldDefinitionInputSchema>;

export const reorderFieldsSchema = z.object({ target: z.enum(FIELD_TARGETS), ids: z.array(id).min(1).max(200) });

// ── Terminology ──────────────────────────────────────────────────────────────
const term = z.object({ singular: z.string().trim().min(1, "Required").max(40), plural: z.string().trim().min(1, "Required").max(40) });
export const terminologySchema = z.object(
  Object.fromEntries(TERM_KEYS.map((k) => [k, term])) as Record<TermKey, typeof term>,
);
export type TerminologyInput = z.input<typeof terminologySchema>;

// ── Members ──────────────────────────────────────────────────────────────────
export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  role: z.enum(ROLES),
});
export type InviteInput = z.input<typeof inviteSchema>;
export const changeRoleSchema = z.object({ membershipId: id, role: z.enum(ROLES) });

// ── Webhooks ─────────────────────────────────────────────────────────────────
export const webhookEndpointInputSchema = z.object({
  url: z.string().trim().min(1, "Required").max(2000),
  description: optionalText(200),
  events: z
    .array(z.string().refine(isValidEventName, "Invalid event name"))
    .min(1, "Pick at least one event")
    .max(50)
    .transform((e) => (e.includes("*") ? ["*"] : [...new Set(e)])),
  enabled: z.boolean().default(true),
});
export type WebhookEndpointInput = z.input<typeof webhookEndpointInputSchema>;

// ── Automations ──────────────────────────────────────────────────────────────
const condition = z.object({
  key: z.string().regex(KEY_RE),
  op: z.enum(["eq", "neq", "in", "gte", "lte", "exists", "due_within_days", "overdue", "not_overdue"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
});

export const automationTriggerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("event"),
    event: z.enum(DOMAIN_EVENTS),
    pipelineKey: z.string().regex(KEY_RE).optional(),
    stageKey: z.string().regex(KEY_RE).optional(),
    where: z.array(condition).max(10).optional(),
  }),
  z.object({
    type: z.literal("date_field_due"),
    target: z.enum(["ENTITY", "DEAL"]),
    fieldKey: z.string().regex(KEY_RE),
    offsetDays: z.coerce.number().int().min(-365).max(365),
  }),
]);

export const automationActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("emit_webhook"), event: z.string().refine((e) => e !== "*" && isValidEventName(e), "Use resource.verb, e.g. recall.due") }),
  z.object({
    type: z.literal("create_task"),
    title: z.string().trim().min(1, "Required").max(200),
    dueInDays: z.coerce.number().int().min(0).max(365),
    priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  }),
]);

export const automationInputSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1, "Required").max(100),
  trigger: automationTriggerSchema,
  action: automationActionSchema,
  enabled: z.boolean().default(true),
});
export type AutomationInput = z.input<typeof automationInputSchema>;
export type AutomationTriggerData = z.output<typeof automationTriggerSchema>;
export type AutomationActionData = z.output<typeof automationActionSchema>;

/** snake_case key from a label, e.g. "Next Recall Date" → "next_recall_date". */
export function keyFromLabel(label: string): string {
  const k = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(k) ? k : `f_${k || "field"}`;
}

// ── Onboarding "Invite team" step ────────────────────────────────────────────
export const ONBOARDING_INVITE_ROLES = ["ADMIN", "MANAGER", "STAFF"] as const;
export const onboardingInvitesSchema = z
  .array(z.object({ email: z.string().trim().toLowerCase().email("Enter a valid email"), role: z.enum(ONBOARDING_INVITE_ROLES) }))
  .max(10, "Invite up to 10 people now; add more later in Settings → Members.")
  .refine((rows) => new Set(rows.map((r) => r.email)).size === rows.length, "Each email can only be invited once.");
export type OnboardingInvites = z.input<typeof onboardingInvitesSchema>;
