import { z } from "zod";
import type { FieldType } from "@/types/blueprint";

/**
 * CSV import of records (docs/02 §6d). Pure and shared: the browser uses it to guess the column
 * mapping and preview rows; the server re-runs it on every chunk and has the final word.
 */

export const IMPORT_MAX_ROWS = 10_000;
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_CHUNK = 250;

export const CORE_TARGETS = ["name", "first_name", "last_name", "email", "phone", "tags", "kind", "owner"] as const;
export type CoreTarget = (typeof CORE_TARGETS)[number];
/** "" = ignore the column; `custom.<key>` = a custom field. */
export type ImportTarget = "" | CoreTarget | `custom.${string}`;

export const CORE_LABELS: Record<CoreTarget, string> = {
  name: "Name",
  first_name: "First name",
  last_name: "Last name",
  email: "Email",
  phone: "Phone",
  tags: "Tags",
  kind: "Type (person / organization)",
  owner: "Owner (member email)",
};

export type ImportField = { key: string; label: string; type: FieldType; options: string[]; required: boolean };
export type DateFormat = "ymd" | "dmy" | "mdy";
export type DuplicateMode = "skip" | "update" | "create";

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

const SYNONYMS: Record<CoreTarget, string[]> = {
  name: ["name", "fullname", "contact", "contactname", "customer", "customername", "client", "clientname", "company", "companyname", "displayname"],
  first_name: ["firstname", "first", "givenname", "fname", "forename"],
  last_name: ["lastname", "last", "surname", "familyname", "lname"],
  email: ["email", "emailaddress", "mail", "emailid"],
  phone: ["phone", "phonenumber", "mobile", "mobilenumber", "cell", "cellphone", "telephone", "tel", "whatsapp", "contactnumber", "number"],
  tags: ["tags", "tag", "labels", "label", "groups"],
  kind: ["kind", "type", "recordtype", "contacttype"],
  owner: ["owner", "ownedby", "assignedto", "assignee", "accountowner", "salesrep"],
};

/**
 * Best-effort mapping from headers: custom field key/label first, then core synonyms (including
 * the workspace's own word for a record, e.g. "Patient name"). Each target is used at most once.
 */
export function guessMapping(headers: string[], fields: ImportField[], entityWords: string[] = []): ImportTarget[] {
  const used = new Set<string>();
  const words = entityWords.map(norm).filter(Boolean);
  return headers.map((h) => {
    const n = norm(h);
    if (!n) return "";
    const custom = fields.find((f) => !used.has(`custom.${f.key}`) && (norm(f.key) === n || norm(f.label) === n));
    if (custom) {
      used.add(`custom.${custom.key}`);
      return `custom.${custom.key}` as const;
    }
    for (const t of CORE_TARGETS) {
      if (used.has(t)) continue;
      const syn = t === "name" ? [...SYNONYMS.name, ...words, ...words.map((w) => `${w}name`)] : SYNONYMS[t];
      if (syn.includes(n)) {
        used.add(t);
        return t;
      }
    }
    return "";
  });
}

export type Coerced = { value: unknown } | { error: string };

export function parseNumber(raw: string): number | null {
  let s = raw.replace(/[\s '’]/g, "").replace(/[^\d.,-]/g, "");
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot !== -1 && lastComma !== -1) {
    // Both separators: whichever comes last is the decimal point.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma !== -1) {
    const parts = s.split(",");
    s = parts.length === 2 && (parts[1] ?? "").length !== 3 ? s.replace(",", ".") : s.replace(/,/g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function parseDate(raw: string, fmt: DateFormat): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  const ymd = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  const other = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (ymd) [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
  else if (other && fmt !== "ymd") {
    const a = Number(other[1]);
    const b = Number(other[2]);
    y = Number(other[3]);
    if (y < 100) y += y < 50 ? 2000 : 1900;
    [d, m] = fmt === "dmy" ? [a, b] : [b, a];
  } else return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const check = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(check.getTime()) && check.getUTCMonth() + 1 === m && check.getUTCDate() === d ? iso : null;
}

const TRUE = ["yes", "y", "true", "1", "x", "✓", "on"];
const FALSE = ["no", "n", "false", "0", "off", "-"];
const splitList = (s: string) => s.split(/[;|,\n]/).map((x) => x.trim()).filter(Boolean);

/** One CSV cell → the stored custom value. Empty cells are `null` (required-ness is checked later). */
export function coerceValue(f: ImportField, raw: string, fmt: DateFormat): Coerced {
  const s = raw.trim();
  if (s === "") return { value: null };
  switch (f.type) {
    case "number":
    case "currency": {
      const n = parseNumber(s);
      return n === null ? { error: `${f.label}: "${s}" is not a number` } : { value: n };
    }
    case "boolean": {
      const l = s.toLowerCase();
      if (TRUE.includes(l)) return { value: true };
      if (FALSE.includes(l)) return { value: false };
      return { error: `${f.label}: use yes or no, not "${s}"` };
    }
    case "date": {
      const iso = parseDate(s, fmt);
      return iso ? { value: iso } : { error: `${f.label}: "${s}" is not a date` };
    }
    case "datetime": {
      const t = Date.parse(s);
      return Number.isNaN(t) ? { error: `${f.label}: "${s}" is not a date and time` } : { value: new Date(t).toISOString() };
    }
    case "select": {
      const hit = f.options.find((o) => o.toLowerCase() === s.toLowerCase());
      return hit ? { value: hit } : { error: `${f.label}: "${s}" isn't one of the options` };
    }
    case "multiselect": {
      const out: string[] = [];
      for (const part of splitList(s)) {
        const hit = f.options.find((o) => o.toLowerCase() === part.toLowerCase());
        if (!hit) return { error: `${f.label}: "${part}" isn't one of the options` };
        if (!out.includes(hit)) out.push(hit);
      }
      return { value: out };
    }
    default:
      return { value: s };
  }
}

export type MappedRow = {
  name: string;
  email: string;
  phone: string;
  tags: string[];
  kind: "PERSON" | "ORGANIZATION";
  owner: string;
  customData: Record<string, unknown>;
  errors: string[];
};

const ORG = ["organization", "organisation", "org", "company", "business", "corporate", "b2b"];

/** Apply a mapping to one row. Errors are human sentences; the server validates again. */
export function mapRow(row: string[], mapping: ImportTarget[], fields: ImportField[], fmt: DateFormat): MappedRow {
  const out: MappedRow = { name: "", email: "", phone: "", tags: [], kind: "PERSON", owner: "", customData: {}, errors: [] };
  let first = "";
  let last = "";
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
    switch (target as CoreTarget) {
      case "name": out.name = cell; break;
      case "first_name": first = cell; break;
      case "last_name": last = cell; break;
      case "email": out.email = cell.toLowerCase(); break;
      case "phone": out.phone = cell; break;
      case "tags": out.tags = [...new Set(splitList(cell).map((t) => t.slice(0, 40)))].slice(0, 20); break;
      case "kind": out.kind = ORG.includes(cell.toLowerCase()) ? "ORGANIZATION" : "PERSON"; break;
      case "owner": out.owner = cell.toLowerCase(); break;
    }
  });
  if (!out.name) out.name = [first, last].filter(Boolean).join(" ");
  if (!out.name) out.errors.unshift("Name is missing");
  if (out.name.length > 200) out.errors.push("Name is longer than 200 characters");
  for (const f of fields) {
    const mapped = mapping.includes(`custom.${f.key}`);
    if (f.required && (!mapped || out.customData[f.key] === null || out.customData[f.key] === undefined || (Array.isArray(out.customData[f.key]) && (out.customData[f.key] as unknown[]).length === 0))) {
      out.errors.push(`${f.label} is required`);
    }
  }
  return out;
}

/** Phone numbers compare without spaces, dashes or brackets (same rule as quick-add). */
export const normalizePhone = (p: string) => p.replace(/[\s()-]/g, "");

/** What the mapping step must satisfy before importing. */
export function mappingProblems(mapping: ImportTarget[], fields: ImportField[]): string[] {
  const problems: string[] = [];
  const set = mapping.filter(Boolean);
  if (!set.includes("name") && !set.includes("first_name") && !set.includes("last_name")) problems.push("Choose the column that holds the name.");
  const dupes = set.filter((t, i) => set.indexOf(t) !== i);
  for (const d of new Set(dupes)) {
    const label = d.startsWith("custom.") ? (fields.find((f) => `custom.${f.key}` === d)?.label ?? d) : CORE_LABELS[d as CoreTarget];
    problems.push(`Two columns are mapped to ${label}.`);
  }
  for (const f of fields) if (f.required && !set.includes(`custom.${f.key}`)) problems.push(`${f.label} is required: map a column to it.`);
  return problems;
}

export const importChunkSchema = z.object({
  mapping: z.array(z.string().max(80)).min(1).max(100),
  rows: z.array(z.array(z.string().max(10_000)).max(100)).min(1).max(IMPORT_CHUNK),
  /** Spreadsheet row number of rows[0] (the header is row 1). */
  firstRow: z.number().int().min(2).max(IMPORT_MAX_ROWS + 1),
  mode: z.enum(["skip", "update", "create"]).default("skip"),
  dateFormat: z.enum(["ymd", "dmy", "mdy"]).default("ymd"),
  tag: z.string().trim().max(40).optional().or(z.literal("")),
  dryRun: z.boolean().default(true),
});
export type ImportChunkInput = z.input<typeof importChunkSchema>;

export type ImportRowResult = { row: number; status: "ready" | "update" | "duplicate" | "error" | "created" | "updated" | "skipped"; message?: string; id?: string };
