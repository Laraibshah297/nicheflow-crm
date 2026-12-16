import { z } from "zod";
import { coerceValue, IMPORT_CHUNK, IMPORT_MAX_ROWS, parseDate, parseNumber, type DateFormat, type ImportField } from "@/lib/import";

/**
 * CSV import of deals into one pipeline (docs/02 §6d). Pure and shared like `lib/import.ts`: the
 * browser guesses the mapping and previews; the server re-runs everything per chunk.
 */

export const DEAL_TARGETS = ["title", "value", "stage", "owner", "expected_close", "record_name", "record_email", "record_phone"] as const;
export type DealTarget = (typeof DEAL_TARGETS)[number];
/** "" = ignore; `custom.<key>` = a DEAL custom field. */
export type DealImportTarget = "" | DealTarget | `custom.${string}`;

/** Labels use the workspace's words: `deal` / `entity` are the singular terms ("Job Card", "Vehicle"). */
export function dealTargetLabel(t: DealTarget, words: { deal: string; entity: string }): string {
  switch (t) {
    case "title": return `${words.deal} title`;
    case "value": return "Value (amount)";
    case "stage": return "Stage";
    case "owner": return "Owner (member email)";
    case "expected_close": return "Expected close date";
    case "record_name": return `${words.entity} name`;
    case "record_email": return `${words.entity} email`;
    case "record_phone": return `${words.entity} phone`;
  }
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

const SYNONYMS: Record<DealTarget, string[]> = {
  title: ["title", "dealtitle", "dealname", "deal", "opportunity", "opportunityname", "subject", "job", "jobtitle", "project", "projectname"],
  value: ["value", "amount", "dealvalue", "price", "total", "revenue", "worth", "estimate", "budget"],
  stage: ["stage", "dealstage", "status", "pipelinestage", "phase", "step"],
  owner: ["owner", "ownedby", "assignedto", "assignee", "salesrep", "dealowner"],
  expected_close: ["expectedclose", "expectedclosedate", "closedate", "closingdate", "expectedclosing", "duedate", "targetdate"],
  record_name: ["name", "contact", "contactname", "customer", "customername", "client", "clientname", "company", "companyname", "fullname", "account", "accountname"],
  record_email: ["email", "emailaddress", "contactemail", "customeremail", "clientemail", "mail"],
  record_phone: ["phone", "phonenumber", "mobile", "contactphone", "cell", "telephone", "tel", "whatsapp"],
};

/**
 * Best-effort mapping: custom field key/label first, then synonyms, including the workspace's own
 * words ("Treatment plan" → title, "Patient" / "Patient email" → record name / email).
 */
export function guessDealMapping(headers: string[], fields: ImportField[], words: { deal: string[]; entity: string[] } = { deal: [], entity: [] }): DealImportTarget[] {
  const used = new Set<string>();
  const dealW = words.deal.map(norm).filter(Boolean);
  const entW = words.entity.map(norm).filter(Boolean);
  const syn = (t: DealTarget): string[] => {
    switch (t) {
      case "title": return [...SYNONYMS.title, ...dealW, ...dealW.flatMap((w) => [`${w}title`, `${w}name`])];
      case "value": return [...SYNONYMS.value, ...dealW.map((w) => `${w}value`)];
      case "record_name": return [...SYNONYMS.record_name, ...entW, ...entW.map((w) => `${w}name`)];
      case "record_email": return [...SYNONYMS.record_email, ...entW.map((w) => `${w}email`)];
      case "record_phone": return [...SYNONYMS.record_phone, ...entW.map((w) => `${w}phone`)];
      default: return SYNONYMS[t];
    }
  };
  return headers.map((h) => {
    const n = norm(h);
    if (!n) return "";
    const custom = fields.find((f) => !used.has(`custom.${f.key}`) && (norm(f.key) === n || norm(f.label) === n));
    if (custom) {
      used.add(`custom.${custom.key}`);
      return `custom.${custom.key}` as const;
    }
    for (const t of DEAL_TARGETS) {
      if (!used.has(t) && syn(t).includes(n)) {
        used.add(t);
        return t;
      }
    }
    return "";
  });
}

export function dealMappingProblems(mapping: DealImportTarget[], fields: ImportField[], words: { deal: string; entity: string }): string[] {
  const problems: string[] = [];
  const set = mapping.filter(Boolean);
  if (!set.some((t) => t === "record_name" || t === "record_email" || t === "record_phone")) {
    problems.push(`Choose the column that says which ${words.entity.toLowerCase()} each ${words.deal.toLowerCase()} belongs to (name, email or phone).`);
  }
  if (!set.includes("title") && !set.includes("record_name")) problems.push(`Choose the column that holds the ${words.deal.toLowerCase()} title.`);
  const dupes = set.filter((t, i) => set.indexOf(t) !== i);
  for (const d of new Set(dupes)) {
    const label = d.startsWith("custom.") ? (fields.find((f) => `custom.${f.key}` === d)?.label ?? d) : dealTargetLabel(d as DealTarget, words);
    problems.push(`Two columns are mapped to ${label}.`);
  }
  for (const f of fields) if (f.required && !set.includes(`custom.${f.key}`)) problems.push(`${f.label} is required: map a column to it.`);
  return problems;
}

export type MappedDealRow = {
  title: string;
  /** null = column not mapped or empty (keeps the existing value on update, 0 on create). */
  value: number | null;
  stage: string;
  owner: string;
  expectedClose: string | null;
  record: { name: string; email: string; phone: string };
  customData: Record<string, unknown>;
  errors: string[];
};

/** One row → deal values. Title falls back to the record name (like the board's quick-add). */
export function mapDealRow(row: string[], mapping: DealImportTarget[], fields: ImportField[], fmt: DateFormat): MappedDealRow {
  const out: MappedDealRow = { title: "", value: null, stage: "", owner: "", expectedClose: null, record: { name: "", email: "", phone: "" }, customData: {}, errors: [] };
  mapping.forEach((target, i) => {
    const cell = (row[i] ?? "").trim();
    if (!target) return;
    if (target.startsWith("custom.")) {
      const f = fields.find((x) => x.key === target.slice(7));
      if (!f) return;
      const r = coerceValue(f, cell, fmt);
      if ("error" in r) out.errors.push(r.error);
      else out.customData[f.key] = r.value;
      return;
    }
    switch (target as DealTarget) {
      case "title": out.title = cell; break;
      case "value": {
        if (!cell) break;
        const n = parseNumber(cell);
        if (n === null) out.errors.push(`Value: "${cell}" is not a number`);
        else if (n < 0) out.errors.push("Value can't be negative");
        else out.value = Math.round(n * 100) / 100;
        break;
      }
      case "stage": out.stage = cell; break;
      case "owner": out.owner = cell.toLowerCase(); break;
      case "expected_close": {
        if (!cell) break;
        const iso = parseDate(cell, fmt);
        if (iso) out.expectedClose = iso;
        else out.errors.push(`Expected close date: "${cell}" is not a date`);
        break;
      }
      case "record_name": out.record.name = cell; break;
      case "record_email": out.record.email = cell.toLowerCase(); break;
      case "record_phone": out.record.phone = cell; break;
    }
  });
  if (!out.title) out.title = out.record.name;
  if (!out.title) out.errors.unshift("Title is missing");
  if (out.title.length > 200) out.errors.push("Title is longer than 200 characters");
  if (!out.record.name && !out.record.email && !out.record.phone) out.errors.push("No name, email or phone to find the record by");
  for (const f of fields) {
    const v = out.customData[f.key];
    if (f.required && (v === null || v === undefined || (Array.isArray(v) && v.length === 0))) out.errors.push(`${f.label} is required`);
  }
  return out;
}

/** Stage cell → stage, by name or key (case/spacing-insensitive). Empty → the first stage. */
export function matchStage<S extends { key: string; name: string }>(stages: S[], cell: string): S | null {
  if (!cell.trim()) return stages[0] ?? null;
  const n = norm(cell);
  return stages.find((s) => norm(s.name) === n) ?? stages.find((s) => norm(s.key) === n) ?? null;
}

export const dealImportChunkSchema = z.object({
  pipelineKey: z.string().trim().min(1).max(60),
  mapping: z.array(z.string().max(80)).min(1).max(100),
  rows: z.array(z.array(z.string().max(10_000)).max(100)).min(1).max(IMPORT_CHUNK),
  firstRow: z.number().int().min(2).max(IMPORT_MAX_ROWS + 1),
  mode: z.enum(["skip", "update", "create"]).default("skip"),
  dateFormat: z.enum(["ymd", "dmy", "mdy"]).default("ymd"),
  /** When no existing record matches: create one (true) or reject the row. */
  createRecords: z.boolean().default(true),
  /** Tag put on records the import creates. */
  tag: z.string().trim().max(40).optional().or(z.literal("")),
  dryRun: z.boolean().default(true),
});
export type DealImportChunkInput = z.input<typeof dealImportChunkSchema>;
