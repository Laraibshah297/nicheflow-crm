import type { FieldDefinitionLike } from "@/lib/custom-fields";

/**
 * URL filter params for custom fields, validated against the tenant's *filterable* definitions.
 *   f.insurance_provider=Jubilee        → eq (select/boolean) · contains (multiselect) · icontains (text)
 *   f.next_recall_date.gte=2027-01-01   → range (date/datetime/number/currency)
 * Unknown keys, non-filterable fields and malformed values are dropped — client keys never reach SQL.
 */
export type CustomFilterOp = "eq" | "contains" | "icontains" | "gte" | "lte";
export type CustomFilter = { key: string; op: CustomFilterOp; value: string | number | boolean };

export type FilterableDef = FieldDefinitionLike & { filterable?: boolean | null };

const RANGE_TYPES = new Set(["date", "datetime", "number", "currency"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

export function parseCustomFilters(
  params: Record<string, string | string[] | undefined>,
  defs: FilterableDef[],
): CustomFilter[] {
  const byKey = new Map(defs.filter((d) => d.filterable && !d.archivedAt).map((d) => [d.key, d]));
  const out: CustomFilter[] = [];
  for (const [param, raw] of Object.entries(params)) {
    if (!param.startsWith("f.")) continue;
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value === undefined || value === "") continue;
    const [, key, suffix] = param.split(".");
    const def = byKey.get(key);
    if (!def) continue;

    if (suffix === "gte" || suffix === "lte") {
      if (!RANGE_TYPES.has(def.type)) continue;
      if (def.type === "date" || def.type === "datetime") {
        if (ISO_DATE.test(value)) out.push({ key, op: suffix, value: value.slice(0, def.type === "date" ? 10 : 40) });
      } else if (Number.isFinite(Number(value))) {
        out.push({ key, op: suffix, value: Number(value) });
      }
      continue;
    }
    if (suffix !== undefined) continue;

    switch (def.type) {
      case "select": {
        const opts = Array.isArray(def.options) ? (def.options as string[]) : [];
        if (opts.includes(value)) out.push({ key, op: "eq", value });
        break;
      }
      case "multiselect": {
        const opts = Array.isArray(def.options) ? (def.options as string[]) : [];
        if (opts.includes(value)) out.push({ key, op: "contains", value });
        break;
      }
      case "boolean":
        if (value === "true" || value === "false") out.push({ key, op: "eq", value: value === "true" });
        break;
      case "text":
      case "textarea":
      case "email":
      case "phone":
      case "url":
        out.push({ key, op: "icontains", value: value.slice(0, 100) });
        break;
    }
  }
  return out;
}
