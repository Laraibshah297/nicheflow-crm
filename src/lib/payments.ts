import { PLANS, type PlanKey } from "@/config/plans";

/**
 * Online payments (docs/02 §6m): pure helpers shared by the gateways, PaymentService and the UI.
 * Amounts travel to the providers in minor units (cents); we store Decimal(14,2).
 */

export const PAYMENT_PROVIDERS = ["stripe", "paypal"] as const;
export type PaymentProviderKey = (typeof PAYMENT_PROVIDERS)[number];
export const PROVIDER_LABEL: Record<PaymentProviderKey, string> = { stripe: "Card (Stripe)", paypal: "PayPal" };
export const PROVIDER_NAME: Record<PaymentProviderKey, string> = { stripe: "Stripe", paypal: "PayPal" };
export const isPaymentProvider = (v: unknown): v is PaymentProviderKey => v === "stripe" || v === "paypal";
export const toDbProvider = (p: PaymentProviderKey) => (p === "stripe" ? "STRIPE" : "PAYPAL") as "STRIPE" | "PAYPAL";
export const fromDbProvider = (p: "STRIPE" | "PAYPAL"): PaymentProviderKey => (p === "STRIPE" ? "stripe" : "paypal");

const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF", "HUF", "TWD"]);
const THREE_DECIMAL = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

/** Currencies PayPal accepts for checkout (developer.paypal.com/api/rest/reference/currency-codes). */
export const PAYPAL_CURRENCIES = new Set(["AUD", "BRL", "CAD", "CNY", "CZK", "DKK", "EUR", "HKD", "HUF", "ILS", "JPY", "MYR", "MXN", "TWD", "NZD", "NOK", "PHP", "PLN", "GBP", "SGD", "SEK", "CHF", "THB", "USD"]);
export const providerSupports = (provider: PaymentProviderKey, currency: string) => provider !== "paypal" || PAYPAL_CURRENCIES.has(currency.toUpperCase());

/** Decimal places the providers expect for `currency`. */
export function currencyDecimals(currency: string): number {
  const c = currency.toUpperCase();
  return ZERO_DECIMAL.has(c) ? 0 : THREE_DECIMAL.has(c) ? 3 : 2;
}

/** 12.34 USD → 1234; 1500 JPY → 1500. Rounds half away from zero to the currency's precision. */
export function toMinor(amount: number | string, currency: string): number {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) throw new Error("Invalid amount");
  const f = 10 ** currencyDecimals(currency);
  return Math.sign(n) * Math.round(Math.abs(n) * f);
}

/** 1234 USD → "12.34" (PayPal's `value`). */
export function minorToString(minor: number, currency: string): string {
  const d = currencyDecimals(currency);
  return (minor / 10 ** d).toFixed(d);
}

// ── Plan periods ─────────────────────────────────────────────────────────────
/** Months a workspace can buy at once. A year is charged as YEAR_MONTHS_CHARGED months. */
export const PLAN_PERIODS = [1, 12] as const;
export type PlanPeriod = (typeof PLAN_PERIODS)[number];
export const YEAR_MONTHS_CHARGED = 10;
export const PAYABLE_PLANS = ["pro", "business"] as const satisfies readonly PlanKey[];
export type PayablePlan = (typeof PAYABLE_PLANS)[number];

export function planPeriodPrice(plan: PayablePlan, months: PlanPeriod): number {
  return PLANS[plan].price * (months === 12 ? YEAR_MONTHS_CHARGED : months);
}

/** Add calendar months in UTC, clamping to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsUtc(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}

/**
 * The new paid-until date after buying `months` of `plan`. Renewing the same paid plan early
 * extends it from its current end; a trial, a lapsed plan or a different plan starts today.
 */
export function extendPlanUntil(cur: { plan: string; planUntil: Date | null; planTrial: boolean }, plan: PayablePlan, months: number, now: Date): Date {
  const keep = !cur.planTrial && cur.plan === plan && cur.planUntil !== null && cur.planUntil > now;
  return addMonthsUtc(keep && cur.planUntil ? cur.planUntil : now, months);
}

/** "sk_live_…a1b2": enough to recognise a key, never enough to use it. */
export const keyHint = (key: string) => (key.length > 12 ? `${key.slice(0, key.indexOf("_", 3) + 1)}…${key.slice(-4)}` : "…");

/** Return-page states shown on the share page and the plan page (`?payment=`). */
export const PAYMENT_RESULTS = ["paid", "pending", "cancelled", "failed"] as const;
export type PaymentResult = (typeof PAYMENT_RESULTS)[number];
export const isPaymentResult = (v: unknown): v is PaymentResult => typeof v === "string" && (PAYMENT_RESULTS as readonly string[]).includes(v);
