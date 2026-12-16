import { addDaysIso } from "@/lib/kpi";
import type { CustomCondition } from "@/types/blueprint";

const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
const dateOf = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

function compare(a: unknown, b: unknown): number | null {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const da = dateOf(a);
  const db = dateOf(b);
  if (da && db) return da < db ? -1 : da > db ? 1 : 0;
  return null;
}

/**
 * Evaluate automation `where` conditions against a record's customData (same operators as the
 * KPI DSL, docs/02 §3.4). Dates compare as tenant-local YYYY-MM-DD against `today`.
 */
export function matchesConditions(conditions: CustomCondition[] | undefined, data: Record<string, unknown> | null | undefined, today: string): boolean {
  if (!conditions?.length) return true;
  const d = data ?? {};
  return conditions.every((c) => {
    const v = d[c.key];
    switch (c.op) {
      case "eq":
        return Array.isArray(v) ? v.includes(c.value as never) : v === c.value;
      case "neq":
        return Array.isArray(v) ? !v.includes(c.value as never) : v !== c.value;
      case "in": {
        const allowed = Array.isArray(c.value) ? c.value : [c.value];
        return Array.isArray(v) ? v.some((x) => allowed.includes(x)) : allowed.includes(v as never);
      }
      case "gte": {
        const r = compare(v, c.value);
        return r !== null && r >= 0;
      }
      case "lte": {
        const r = compare(v, c.value);
        return r !== null && r <= 0;
      }
      case "exists":
        return c.value === false ? empty(v) : !empty(v);
      case "due_within_days": {
        const date = dateOf(v);
        return !!date && date >= today && date <= addDaysIso(today, Number(c.value ?? 0));
      }
      case "overdue": {
        const date = dateOf(v);
        return !!date && date < today;
      }
      case "not_overdue": {
        const date = dateOf(v);
        return !!date && date >= today;
      }
      default:
        return false;
    }
  });
}
