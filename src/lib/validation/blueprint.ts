import { z } from "zod";
import { buildCustomDataSchema } from "@/lib/custom-fields";
import { resolveDemoData } from "@/lib/demo-values";
import {
  DOMAIN_EVENTS,
  FIELD_TARGETS,
  FIELD_TYPES,
  NICHE_KEYS,
  TERM_KEYS,
  type KpiFilter,
  type KpiMetric,
  type NicheBlueprint,
} from "@/types/blueprint";

/**
 * Runtime schema for NicheBlueprint. Used by:
 *  - tests (every built-in blueprint must pass)
 *  - the Custom Niche Builder (user-authored JSON) and blueprint import
 */
const KEY = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/, "keys must be snake_case");
const term = z.object({ singular: z.string().min(1).max(40), plural: z.string().min(1).max(40) });

const fieldSchema = z
  .object({
    key: KEY,
    label: z.string().min(1).max(60),
    type: z.enum(FIELD_TYPES),
    target: z.enum(FIELD_TARGETS),
    required: z.boolean().optional(),
    options: z.array(z.string().min(1).max(60)).max(100).optional(),
    validation: z
      .object({
        min: z.number().optional(),
        max: z.number().optional(),
        pattern: z.string().optional(),
        patternMessage: z.string().optional(),
      })
      .optional(),
    placeholder: z.string().max(80).optional(),
    helpText: z.string().max(200).optional(),
    section: z.string().max(40).optional(),
    showOnCard: z.boolean().optional(),
    filterable: z.boolean().optional(),
  })
  .refine((f) => !["select", "multiselect"].includes(f.type) || (f.options?.length ?? 0) > 0, {
    message: "select/multiselect fields need options",
    path: ["options"],
  })
  .refine((f) => !f.validation?.pattern || isValidRegex(f.validation.pattern), {
    message: "invalid regex pattern",
    path: ["validation", "pattern"],
  });

const stageSchema = z.object({
  key: KEY,
  name: z.string().min(1).max(60),
  probability: z.number().int().min(0).max(100),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  isWon: z.boolean().optional(),
  isLost: z.boolean().optional(),
});

const customCondition = z.object({
  key: z.string(),
  op: z.enum(["eq", "neq", "in", "gte", "lte", "exists", "due_within_days", "overdue", "not_overdue"]),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
});

const kpiFilter: z.ZodType<KpiFilter> = z.object({
  status: z.enum(["open", "won", "lost"]).optional(),
  pipelineKey: z.string().optional(),
  stageKeys: z.array(z.string()).optional(),
  period: z.enum(["7d", "30d", "90d", "mtd", "ytd", "next_7d", "next_30d"]).optional(),
  periodField: z.enum(["createdAt", "closedAt", "startsAt", "issuedAt", "dueAt", "paidAt"]).optional(),
  custom: z.array(customCondition).optional(),
  invoiceKind: z.enum(["QUOTE", "INVOICE"]).optional(),
  invoiceStatus: z.array(z.enum(["DRAFT", "SENT", "ACCEPTED", "PAID", "VOID", "OVERDUE"])).optional(),
  bookingStatus: z.array(z.enum(["SCHEDULED", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"])).optional(),
  completed: z.boolean().optional(),
});

const kpiMetric: z.ZodType<KpiMetric> = z.lazy(() =>
  z.union([
    z.object({
      kind: z.literal("count"),
      source: z.enum(["entity", "deal", "booking", "task", "invoice"]),
      where: kpiFilter.optional(),
    }),
    z.object({
      kind: z.enum(["sum", "avg"]),
      source: z.enum(["deal", "invoice", "entity"]),
      field: z.union([
        z.literal("value"),
        z.literal("weighted_value"),
        z.literal("total"),
        z.custom<`custom.${string}`>((s) => typeof s === "string" && /^custom\.[a-z][a-z0-9_]*$/.test(s)),
      ]),
      where: kpiFilter.optional(),
    }),
    z.object({ kind: z.literal("ratio"), numerator: kpiMetric, denominator: kpiMetric }),
  ]),
);

const demoValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);

export const nicheBlueprintSchema = z.object({
  key: z.enum(NICHE_KEYS),
  version: z.number().int().positive(),
  name: z.string().min(1).max(60),
  tagline: z.string().max(80),
  description: z.string().max(300),
  icon: z.string().min(1),
  defaultCurrency: z.string().length(3).optional(),
  terminology: z.object(Object.fromEntries(TERM_KEYS.map((k) => [k, term])) as Record<(typeof TERM_KEYS)[number], typeof term>),
  pipelines: z
    .array(
      z.object({
        key: KEY,
        name: z.string().min(1).max(60),
        isDefault: z.boolean().optional(),
        stages: z.array(stageSchema).min(2).max(20),
      }),
    )
    .min(1)
    .max(10),
  fields: z.array(fieldSchema).max(150),
  kpis: z
    .array(
      z.object({
        key: KEY,
        label: z.string().min(1).max(60),
        metric: kpiMetric,
        format: z.enum(["number", "currency", "percent", "days"]),
        icon: z.string().optional(),
        hint: z.string().optional(),
      }),
    )
    .max(12),
  automations: z.array(
    z.object({
      key: KEY,
      name: z.string().min(1).max(100),
      trigger: z.union([
        z.object({
          type: z.literal("event"),
          event: z.enum(DOMAIN_EVENTS),
          pipelineKey: z.string().optional(),
          stageKey: z.string().optional(),
          where: z.array(customCondition).optional(),
        }),
        z.object({
          type: z.literal("date_field_due"),
          target: z.enum(FIELD_TARGETS),
          fieldKey: z.string(),
          offsetDays: z.number().int(),
        }),
      ]),
      action: z.union([
        z.object({ type: z.literal("emit_webhook"), event: z.string().regex(/^[a-z_]+\.[a-z_]+$/) }),
        z.object({
          type: z.literal("create_task"),
          title: z.string().min(1).max(200),
          dueInDays: z.number().int().min(0),
          priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
        }),
      ]),
    }),
  ),
  bookingResources: z.array(z.string().min(1).max(60)).max(50),
  demo: z.object({
    entities: z.array(
      z.object({
        name: z.string().min(1),
        kind: z.enum(["PERSON", "ORGANIZATION"]).optional(),
        email: z.string().email().optional(),
        phone: z.string().optional(),
        tags: z.array(z.string()).optional(),
        source: z.string().optional(),
        customData: z.record(z.string(), demoValue).optional(),
        deals: z
          .array(
            z.object({
              title: z.string().min(1),
              value: z.number().nonnegative(),
              stageKey: z.string(),
              pipelineKey: z.string().optional(),
              customData: z.record(z.string(), demoValue).optional(),
              createdDaysAgo: z.number().int().min(0).optional(),
            }),
          )
          .optional(),
        bookings: z
          .array(
            z.object({
              title: z.string().min(1),
              inDays: z.number().int(),
              hour: z.number().int().min(0).max(23),
              durationMinutes: z.number().int().positive(),
              resource: z.string().optional(),
              customData: z.record(z.string(), demoValue).optional(),
            }),
          )
          .optional(),
        notes: z.array(z.string()).optional(),
      }),
    ),
  }),
});

function isValidRegex(p: string): boolean {
  try {
    new RegExp(p);
    return true;
  } catch {
    return false;
  }
}

function collectMetricRefs(m: KpiMetric, out: KpiFilter[] = [], fields: string[] = []) {
  if (m.kind === "ratio") {
    collectMetricRefs(m.numerator, out, fields);
    collectMetricRefs(m.denominator, out, fields);
    return { filters: out, fields };
  }
  if (m.where) out.push(m.where);
  if (m.kind !== "count" && m.field.startsWith("custom.")) fields.push(m.field.slice(7));
  return { filters: out, fields };
}

const dupes = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);

/**
 * Structural + referential validation. Returns a list of human-readable problems ([] = valid).
 * Checks: schema, unique keys, exactly one default pipeline, won/lost stages, KPI & automation
 * references to pipelines/stages/fields, and that demo data satisfies the field definitions.
 */
export function validateBlueprint(input: unknown): string[] {
  const parsed = nicheBlueprintSchema.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  }
  const bp = parsed.data as NicheBlueprint;
  const errors: string[] = [];

  // Unique keys
  for (const d of dupes(bp.pipelines.map((p) => p.key))) errors.push(`duplicate pipeline key "${d}"`);
  for (const p of bp.pipelines) {
    for (const d of dupes(p.stages.map((s) => s.key))) errors.push(`pipeline ${p.key}: duplicate stage key "${d}"`);
    if (p.stages.filter((s) => s.isWon).length !== 1) errors.push(`pipeline ${p.key}: needs exactly one won stage`);
    if (p.stages.filter((s) => s.isLost).length !== 1) errors.push(`pipeline ${p.key}: needs exactly one lost stage`);
  }
  if (bp.pipelines.filter((p) => p.isDefault).length !== 1) errors.push("exactly one pipeline must be isDefault");
  for (const t of FIELD_TARGETS) {
    for (const d of dupes(bp.fields.filter((f) => f.target === t).map((f) => f.key)))
      errors.push(`duplicate ${t} field key "${d}"`);
  }
  for (const d of dupes(bp.kpis.map((k) => k.key))) errors.push(`duplicate KPI key "${d}"`);
  for (const d of dupes(bp.automations.map((a) => a.key))) errors.push(`duplicate automation key "${d}"`);

  const defaultPipeline = bp.pipelines.find((p) => p.isDefault) ?? bp.pipelines[0];
  const pipelineByKey = new Map(bp.pipelines.map((p) => [p.key, p]));
  const fieldKeys = new Set(bp.fields.map((f) => f.key));
  const fieldsByTarget = (t: string) => bp.fields.filter((f) => f.target === t);

  const checkStageRefs = (ctx: string, pipelineKey: string | undefined, stageKeys: string[] | undefined) => {
    const p = pipelineKey ? pipelineByKey.get(pipelineKey) : defaultPipeline;
    if (pipelineKey && !p) return errors.push(`${ctx}: unknown pipeline "${pipelineKey}"`);
    for (const s of stageKeys ?? []) {
      if (!p?.stages.some((st) => st.key === s)) errors.push(`${ctx}: unknown stage "${s}" in pipeline "${p?.key}"`);
    }
  };

  // KPI references
  for (const k of bp.kpis) {
    const { filters, fields } = collectMetricRefs(k.metric);
    for (const f of filters) {
      checkStageRefs(`kpi ${k.key}`, f.pipelineKey, f.stageKeys);
      for (const c of f.custom ?? []) if (!fieldKeys.has(c.key)) errors.push(`kpi ${k.key}: unknown field "${c.key}"`);
    }
    for (const f of fields) if (!fieldKeys.has(f)) errors.push(`kpi ${k.key}: unknown field "${f}"`);
  }

  // Automation references
  for (const a of bp.automations) {
    if (a.trigger.type === "event") {
      checkStageRefs(`automation ${a.key}`, a.trigger.pipelineKey, a.trigger.stageKey ? [a.trigger.stageKey] : []);
      for (const c of a.trigger.where ?? [])
        if (!fieldKeys.has(c.key)) errors.push(`automation ${a.key}: unknown field "${c.key}"`);
    } else {
      const trig = a.trigger;
      const f = bp.fields.find((x) => x.key === trig.fieldKey && x.target === trig.target);
      if (!f) errors.push(`automation ${a.key}: unknown ${trig.target} field "${trig.fieldKey}"`);
      else if (f.type !== "date" && f.type !== "datetime")
        errors.push(`automation ${a.key}: field "${f.key}" must be a date`);
    }
  }

  // Demo data must satisfy the blueprint's own field definitions
  const entitySchema = buildCustomDataSchema(fieldsByTarget("ENTITY"));
  const dealSchema = buildCustomDataSchema(fieldsByTarget("DEAL"));
  const bookingSchema = buildCustomDataSchema(fieldsByTarget("BOOKING"));
  const checkData = (ctx: string, schema: z.ZodTypeAny, targetKeys: Set<string>, data?: Record<string, unknown>) => {
    const resolved = resolveDemoData(data as never);
    for (const k of Object.keys(resolved)) if (!targetKeys.has(k)) errors.push(`${ctx}: unknown field "${k}"`);
    const r = schema.safeParse(resolved);
    if (!r.success) for (const i of r.error.issues) errors.push(`${ctx}: ${i.path.join(".")} ${i.message}`);
  };
  const keysOf = (t: string) => new Set(fieldsByTarget(t).map((f) => f.key));

  for (const e of bp.demo.entities) {
    checkData(`demo "${e.name}"`, entitySchema, keysOf("ENTITY"), e.customData);
    for (const d of e.deals ?? []) {
      checkStageRefs(`demo deal "${d.title}"`, d.pipelineKey, [d.stageKey]);
      checkData(`demo deal "${d.title}"`, dealSchema, keysOf("DEAL"), d.customData);
    }
    for (const b of e.bookings ?? []) {
      checkData(`demo booking "${b.title}"`, bookingSchema, keysOf("BOOKING"), b.customData);
      if (b.resource && !bp.bookingResources.includes(b.resource))
        errors.push(`demo booking "${b.title}": unknown resource "${b.resource}"`);
    }
  }

  return errors;
}
