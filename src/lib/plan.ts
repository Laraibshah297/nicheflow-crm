import { isPlanKey, PLANS, type Plan, type PlanFeature, type PlanKey } from "@/config/plans";

export type PlanFields = { plan: string; planUntil: Date | null; planTrial: boolean };
export type PlanStatus = "free" | "trial" | "active" | "trial_ended" | "expired";
export type EffectivePlan = {
  /** What the workspace gets right now. */
  plan: Plan;
  /** What it was given (differs from `plan` once a trial or paid period has ended). */
  assigned: PlanKey;
  status: PlanStatus;
  until: Date | null;
  daysLeft: number | null;
};

const DAY = 86_400_000;

/**
 * Pure plan resolution (docs/02 §6k). A paid or trial plan with an end date in the past behaves
 * exactly like Free; nothing is deleted. `planUntil = null` on a paid plan means no end date.
 */
export function effectivePlan(t: PlanFields, now = new Date()): EffectivePlan {
  const assigned: PlanKey = isPlanKey(t.plan) ? t.plan : "free";
  if (assigned === "free") return { plan: PLANS.free, assigned, status: "free", until: null, daysLeft: null };
  if (t.planUntil && t.planUntil.getTime() <= now.getTime()) {
    return { plan: PLANS.free, assigned, status: t.planTrial ? "trial_ended" : "expired", until: t.planUntil, daysLeft: 0 };
  }
  const daysLeft = t.planUntil ? Math.ceil((t.planUntil.getTime() - now.getTime()) / DAY) : null;
  return { plan: PLANS[assigned], assigned, status: t.planTrial ? "trial" : "active", until: t.planUntil, daysLeft };
}

export type LimitKind = keyof Plan["limits"];

export const LIMIT_LABELS: Record<LimitKind, { one: string; many: string }> = {
  members: { one: "team member", many: "team members" },
  records: { one: "record", many: "records" },
  bookingsPerMonth: { one: "booking this month", many: "bookings this month" },
};

/** How many more of `kind` fit (never negative). */
export const room = (p: Plan, kind: LimitKind, used: number) => Math.max(0, p.limits[kind] - used);

export const hasFeature = (p: Plan, f: PlanFeature) => p.features[f];

export function limitMessage(p: Plan, kind: LimitKind) {
  const n = p.limits[kind].toLocaleString("en-US");
  const label = LIMIT_LABELS[kind];
  return `The ${p.name} plan includes ${n} ${p.limits[kind] === 1 ? label.one : label.many}. Upgrade in Settings → Plan & usage to add more.`;
}

export function featureMessage(p: Plan, label: string) {
  return `${label} ${label.endsWith("s") ? "aren't" : "isn't"} included in the ${p.name} plan. Upgrade in Settings → Plan & usage.`;
}

/** Start of the current calendar month in UTC (booking allowance window). */
export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
