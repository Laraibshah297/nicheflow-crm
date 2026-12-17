/**
 * Plans (docs/01 §pricing, docs/02 §6i). One source for the pricing page, the usage page and the
 * limit checks in PlanService. Billing is manual for now: a platform admin sets a workspace's plan
 * and paid-until date after receiving payment (bank transfer, invoice). Prices are per workspace
 * per month, in `PRICE_CURRENCY`.
 */
export const PLAN_KEYS = ["free", "pro", "business"] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

export type PlanFeature = "api" | "webhooks" | "bookingReminders" | "prioritySupport";

export type Plan = {
  key: PlanKey;
  name: string;
  /** Monthly price per workspace; 0 = free. */
  price: number;
  tagline: string;
  limits: { members: number; records: number; bookingsPerMonth: number };
  features: Record<PlanFeature, boolean>;
  highlights: string[];
};

export const PRICE_CURRENCY = "USD";
/** New workspaces get this many days of Pro before falling back to Free. */
export const TRIAL_DAYS = 14;

export const PLANS: Record<PlanKey, Plan> = {
  free: {
    key: "free",
    name: "Free",
    price: 0,
    tagline: "For a solo practice getting organised.",
    limits: { members: 2, records: 500, bookingsPerMonth: 100 },
    features: { api: false, webhooks: false, bookingReminders: false, prioritySupport: false },
    highlights: ["2 team members", "500 records", "100 bookings a month", "Pipelines, tasks, quotes and invoices", "Online booking page", "CSV import and export"],
  },
  pro: {
    key: "pro",
    name: "Pro",
    price: 29,
    tagline: "For a growing team that lives in its CRM.",
    limits: { members: 10, records: 10_000, bookingsPerMonth: 2_000 },
    features: { api: true, webhooks: true, bookingReminders: true, prioritySupport: false },
    highlights: ["10 team members", "10,000 records", "2,000 bookings a month", "Email booking reminders", "REST API and webhooks (n8n, Zapier)", "Everything in Free"],
  },
  business: {
    key: "business",
    name: "Business",
    price: 79,
    tagline: "For multi-chair clinics, firms and busy shops.",
    limits: { members: 50, records: 100_000, bookingsPerMonth: 20_000 },
    features: { api: true, webhooks: true, bookingReminders: true, prioritySupport: true },
    highlights: ["50 team members", "100,000 records", "20,000 bookings a month", "Everything in Pro", "Priority support", "Help moving your data in"],
  },
};

export const planList = () => PLAN_KEYS.map((k) => PLANS[k]);
export const isPlanKey = (v: unknown): v is PlanKey => typeof v === "string" && (PLAN_KEYS as readonly string[]).includes(v);

export const FEATURE_LABELS: Record<PlanFeature, string> = {
  api: "REST API",
  webhooks: "Webhooks",
  bookingReminders: "Email booking reminders",
  prioritySupport: "Priority support",
};

export function formatPrice(amount: number, currency = PRICE_CURRENCY) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);
}

/** Plan keys whose plan includes `feature` (for SQL filters; an expired plan still counts as Free). */
export const plansWith = (feature: PlanFeature): PlanKey[] => PLAN_KEYS.filter((k) => PLANS[k].features[feature]);
