import type { DemoValue } from "@/types/blueprint";

const TOKEN = /^@([+-]\d+)d$/;

export function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export const toISODate = (d: Date) => d.toISOString().slice(0, 10);

/** Resolve relative date tokens ("@+14d", "@-30d") inside demo customData. */
export function resolveDemoValue(v: DemoValue, now = new Date()): DemoValue {
  if (typeof v !== "string") return v;
  const m = TOKEN.exec(v);
  return m ? toISODate(addDays(now, Number(m[1]))) : v;
}

export function resolveDemoData(
  data: Record<string, DemoValue> | undefined,
  now = new Date(),
): Record<string, DemoValue> {
  return Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [k, resolveDemoValue(v, now)]));
}
