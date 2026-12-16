import { custom } from "@/config/niches/custom";
import { stages as rampStages } from "@/config/niches/_helpers";
import { validateBlueprint } from "@/lib/validation/blueprint";
import type {
  FieldBlueprint, FieldTarget, FieldType, KpiBlueprint, NicheBlueprint, PipelineBlueprint, Terminology,
} from "@/types/blueprint";

/**
 * Custom Niche Builder: an editable draft (what the onboarding UI edits) and the conversion to a
 * full `NicheBlueprint`. Pure and client-safe; the server re-validates the result on create.
 *
 * The draft covers what the PRD's builder edits: terminology, the default pipeline's stages,
 * custom fields, KPIs (from a catalogue + the base niche's own) and booking resources. Everything
 * else (extra pipelines, automations, demo data) is carried over from the base blueprint — built-in
 * niche, blank, or imported JSON — and pruned if an edit breaks its references.
 */
/** `fresh` items were added in the builder: their key follows the name until the niche is created. */
export type DraftStage = { key: string; name: string; probability: number; outcome: "won" | "lost" | null; fresh?: boolean };
export type DraftField = { key: string; label: string; type: FieldType; target: FieldTarget; required: boolean; options: string[]; fresh?: boolean };
export type BuilderDraft = {
  name: string;
  terminology: Terminology;
  pipelineName: string;
  stages: DraftStage[];
  fields: DraftField[];
  /** Selected KPI keys, in dashboard order (max 12). */
  kpis: string[];
  bookingResources: string[];
};

export const MAX_KPIS = 12;
export const MAX_FIELDS = 60;
export const MAX_STAGES = 20;

/** snake_case key from a label, unique among `taken` ("Insurance provider" → insurance_provider). */
export function keyFromLabel(label: string, taken: Iterable<string>, fallback = "item"): string {
  const used = new Set(taken);
  let base = label.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  if (!/^[a-z]/.test(base)) base = `${fallback}_${base}`.replace(/_+$/, "");
  let key = base;
  for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
  return key;
}

const defaultPipeline = (bp: NicheBlueprint) => bp.pipelines.find((p) => p.isDefault) ?? bp.pipelines[0];

export function draftFromBlueprint(bp: NicheBlueprint): BuilderDraft {
  const p = defaultPipeline(bp);
  return {
    name: bp.key === "custom" ? bp.name : `${bp.name} (custom)`,
    terminology: structuredClone(bp.terminology),
    pipelineName: p.name,
    stages: p.stages.map((s) => ({ key: s.key, name: s.name, probability: s.probability, outcome: s.isWon ? "won" : s.isLost ? "lost" : null })),
    fields: bp.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, target: f.target, required: !!f.required, options: f.options ?? [] })),
    kpis: bp.kpis.map((k) => k.key).slice(0, MAX_KPIS),
    bookingResources: [...bp.bookingResources],
  };
}

/** Generic KPIs that work for any draft; labels follow the draft's terminology. */
export function kpiCatalogue(d: Pick<BuilderDraft, "terminology" | "stages">): KpiBlueprint[] {
  const t = d.terminology;
  const won = d.stages.find((s) => s.outcome === "won")?.key;
  const lost = d.stages.find((s) => s.outcome === "lost")?.key;
  const list: KpiBlueprint[] = [
    { key: "total_entities", label: `Total ${t.entity.plural}`, format: "number", icon: "Users", metric: { kind: "count", source: "entity" } },
    { key: "new_entities_30d", label: `New ${t.entity.plural} (30d)`, format: "number", icon: "UserPlus", metric: { kind: "count", source: "entity", where: { period: "30d" } } },
    { key: "open_deals", label: `Open ${t.deal.plural}`, format: "number", icon: "Layers", metric: { kind: "count", source: "deal", where: { status: "open" } } },
    { key: "pipeline_value", label: `${t.pipeline.singular} Value`, format: "currency", icon: "TrendingUp", metric: { kind: "sum", source: "deal", field: "value", where: { status: "open" } } },
    { key: "weighted_pipeline", label: "Weighted Forecast", format: "currency", icon: "Scale", metric: { kind: "sum", source: "deal", field: "weighted_value", where: { status: "open" } } },
    { key: "won_value_mtd", label: "Won This Month", format: "currency", icon: "Trophy", metric: { kind: "sum", source: "deal", field: "value", where: { status: "won", period: "mtd", periodField: "closedAt" } } },
    { key: "upcoming_bookings", label: `${t.booking.plural} (next 7d)`, format: "number", icon: "CalendarDays", metric: { kind: "count", source: "booking", where: { period: "next_7d", bookingStatus: ["SCHEDULED", "CONFIRMED"] } } },
    { key: "open_tasks", label: `Open ${t.task.plural}`, format: "number", icon: "ListChecks", metric: { kind: "count", source: "task", where: { completed: false } } },
    { key: "paid_mtd", label: `${t.invoice.plural} Paid (MTD)`, format: "currency", icon: "Wallet", metric: { kind: "sum", source: "invoice", field: "total", where: { invoiceKind: "INVOICE", invoiceStatus: ["PAID"], period: "mtd", periodField: "paidAt" } } },
    { key: "outstanding", label: `Outstanding ${t.invoice.plural}`, format: "currency", icon: "Receipt", metric: { kind: "sum", source: "invoice", field: "total", where: { invoiceKind: "INVOICE", invoiceStatus: ["SENT", "OVERDUE"] } } },
  ];
  if (won && lost) {
    list.splice(5, 0, {
      key: "win_rate", label: "Win Rate", format: "percent", icon: "Target",
      metric: {
        kind: "ratio",
        numerator: { kind: "count", source: "deal", where: { stageKeys: [won] } },
        denominator: { kind: "count", source: "deal", where: { stageKeys: [won, lost] } },
      },
    });
  }
  return list;
}

/** KPI choices for a draft: the base niche's own first, then catalogue entries with new keys. */
export function kpiOptions(d: BuilderDraft, base: NicheBlueprint): KpiBlueprint[] {
  const own = base.kpis;
  const keys = new Set(own.map((k) => k.key));
  return [...own, ...kpiCatalogue(d).filter((k) => !keys.has(k.key))];
}

/** Draft → blueprint, before pruning. */
function assemble(d: BuilderDraft, base: NicheBlueprint): NicheBlueprint {
  const basePipeline = defaultPipeline(base);
  const colored = rampStages(d.stages.map((s) => [s.key, s.name, s.probability, s.outcome ?? undefined]));
  const pipeline: PipelineBlueprint = { key: basePipeline.key, name: d.pipelineName.trim() || basePipeline.name, isDefault: true, stages: colored };
  const baseField = new Map(base.fields.map((f) => [`${f.target}:${f.key}`, f]));
  const fields: FieldBlueprint[] = d.fields.map((f, i) => {
    const prev = baseField.get(`${f.target}:${f.key}`);
    const keepOptions = f.type === "select" || f.type === "multiselect";
    const field: FieldBlueprint = {
      ...(prev && prev.type === f.type ? prev : {}),
      key: f.key,
      label: f.label.trim(),
      type: f.type,
      target: f.target,
      required: f.required || undefined,
      options: keepOptions ? f.options.map((o) => o.trim()).filter(Boolean) : undefined,
    };
    if (!prev) {
      field.filterable = ["select", "multiselect", "boolean", "date", "number", "currency"].includes(f.type);
      field.showOnCard = d.fields.slice(0, i).filter((x) => x.target === f.target).length < 2;
    }
    return field;
  });
  const options = new Map(kpiOptions(d, base).map((k) => [k.key, k]));
  return {
    ...structuredClone(base),
    key: "custom",
    version: 1,
    name: d.name.trim() || "Custom",
    tagline: "Custom niche",
    description: `Built with the Custom Niche Builder${base.key === "custom" ? "" : ` from ${base.name}`}.`,
    icon: base.icon || "Sparkles",
    terminology: d.terminology,
    pipelines: [pipeline, ...base.pipelines.filter((p) => p.key !== basePipeline.key).map((p) => ({ ...p, isDefault: false }))],
    fields,
    kpis: d.kpis.map((k) => options.get(k)).filter((k): k is KpiBlueprint => !!k).slice(0, MAX_KPIS),
    bookingResources: d.bookingResources.map((r) => r.trim()).filter(Boolean),
  };
}

/** Generic demo records placed in the draft's own stages (used when the base demo no longer fits). */
function genericDemo(bp: NicheBlueprint): NicheBlueprint["demo"] {
  const stages = defaultPipeline(bp).stages;
  const open = stages.filter((s) => !s.isWon && !s.isLost);
  const won = stages.find((s) => s.isWon);
  const pick = [open[Math.min(1, open.length - 1)], open[Math.min(2, open.length - 1)], won].map((s) => s?.key ?? stages[0].key);
  return {
    entities: custom.demo.entities.map((e, i) => ({ ...e, deals: e.deals?.map((dl) => ({ ...dl, stageKey: pick[i % pick.length] })) })),
  };
}

export type BuildResult = { blueprint: NicheBlueprint; errors: string[]; dropped: string[] };

/**
 * Draft → valid blueprint. KPIs and automations whose references an edit broke are dropped (and
 * reported in `dropped`); demo data falls back to generic records. `errors` lists what the user
 * must fix (duplicate keys, missing won/lost stage, select without options…).
 */
export function buildBlueprint(d: BuilderDraft, base: NicheBlueprint): BuildResult {
  const bp = assemble(d, base);
  const dropped: string[] = [];
  let errors = validateBlueprint(bp);

  const broken = (prefix: string) => new Set(errors.filter((e) => e.startsWith(prefix)).map((e) => e.slice(prefix.length).split(":")[0]));
  const badKpis = broken("kpi ");
  const badAutomations = broken("automation ");
  if (badKpis.size) {
    dropped.push(...bp.kpis.filter((k) => badKpis.has(k.key)).map((k) => `KPI “${k.label}”`));
    bp.kpis = bp.kpis.filter((k) => !badKpis.has(k.key));
  }
  if (badAutomations.size) {
    dropped.push(...bp.automations.filter((a) => badAutomations.has(a.key)).map((a) => `automation “${a.name}”`));
    bp.automations = bp.automations.filter((a) => !badAutomations.has(a.key));
  }
  if (errors.some((e) => e.startsWith("demo "))) bp.demo = genericDemo(bp);

  errors = validateBlueprint(bp);
  if (errors.some((e) => e.startsWith("demo "))) {
    bp.demo = { entities: [] };
    errors = validateBlueprint(bp);
  }
  return { blueprint: bp, errors: [...new Set([...draftProblems(d), ...errors.map(humanise)])], dropped };
}

/** Checks on the draft itself, so every problem shows at once (the schema stops at the first layer). */
export function draftProblems(d: BuilderDraft): string[] {
  const out: string[] = [];
  if (!d.name.trim()) out.push("Give your niche a name");
  if (d.stages.length < 2) out.push("Add at least two stages");
  if (d.stages.length > MAX_STAGES) out.push(`Use at most ${MAX_STAGES} stages`);
  if (d.stages.filter((s) => s.outcome === "won").length !== 1) out.push("Mark exactly one stage as Won");
  if (d.stages.filter((s) => s.outcome === "lost").length !== 1) out.push("Mark exactly one stage as Lost");
  d.stages.forEach((s, i) => { if (!s.name.trim()) out.push(`Stage ${i + 1}: needs a name`); });
  if (d.fields.length > MAX_FIELDS) out.push(`Use at most ${MAX_FIELDS} fields`);
  d.fields.forEach((f, i) => {
    if (!f.label.trim()) out.push(`Field ${i + 1}: needs a label`);
    if ((f.type === "select" || f.type === "multiselect") && !f.options.some((o) => o.trim())) out.push(`Field ${i + 1}: add at least one option`);
  });
  for (const [k, term] of Object.entries(d.terminology)) {
    if (!term.singular.trim() || !term.plural.trim()) out.push(`Terminology: “${k}” can't be empty`);
  }
  return out;
}

/** Schema paths → wording a person can act on. */
function humanise(e: string): string {
  return e
    .replace(/^pipelines\.0\.stages: Array must contain at least 2 element\(s\)/, "Add at least two stages")
    .replace(/^pipeline [a-z0-9_]+: needs exactly one won stage/, "Mark exactly one stage as Won")
    .replace(/^pipeline [a-z0-9_]+: needs exactly one lost stage/, "Mark exactly one stage as Lost")
    .replace(/^fields\.(\d+)\.options: select\/multiselect fields need options/, (_, i) => `Field ${Number(i) + 1}: add at least one option`)
    .replace(/^fields\.(\d+)\.label: .*/, (_, i) => `Field ${Number(i) + 1}: needs a label`)
    .replace(/^pipelines\.0\.stages\.(\d+)\.name: .*/, (_, i) => `Stage ${Number(i) + 1}: needs a name`)
    .replace(/^terminology\.([a-z]+)\.(singular|plural): .*/, (_, k, f) => `Terminology: “${k}” ${f} can't be empty`)
    .replace(/^name: .*/, "Give your niche a name");
}

/** Imported JSON → base blueprint, or the validation problems. */
export function parseImportedBlueprint(json: unknown): { blueprint: NicheBlueprint } | { errors: string[] } {
  if (!json || typeof json !== "object") return { errors: ["The file is not a NicheFlow blueprint (expected a JSON object)."] };
  const candidate: Record<string, unknown> = { ...(json as Record<string, unknown>), key: "custom" };
  if (!("demo" in candidate)) candidate.demo = { entities: [] };
  const errors = validateBlueprint(candidate);
  return errors.length ? { errors: errors.slice(0, 10) } : { blueprint: candidate as unknown as NicheBlueprint };
}
