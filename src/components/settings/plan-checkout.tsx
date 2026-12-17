"use client";

import { CreditCard, Loader2 } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { formatPrice, PLANS } from "@/config/plans";
import { PAYABLE_PLANS, planPeriodPrice, PROVIDER_LABEL, YEAR_MONTHS_CHARGED, type PayablePlan, type PaymentProviderKey, type PlanPeriod } from "@/lib/payments";
import { cn } from "@/lib/utils";
import { startPlanCheckoutAction } from "@/server/actions/payment.actions";

/** Settings → Plan & usage: buy a plan period by card (Stripe) or PayPal (docs/02 §6m). */
export function PlanCheckout({ slug, providers, canPay, current }: { slug: string; providers: PaymentProviderKey[]; canPay: boolean; current: { plan: string; active: boolean } }) {
  const uid = useId();
  const [plan, setPlan] = useState<PayablePlan>(current.plan === "business" ? "business" : "pro");
  const [months, setMonths] = useState<PlanPeriod>(1);
  const [busy, setBusy] = useState<PaymentProviderKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const price = planPeriodPrice(plan, months);
  const renewing = current.active && current.plan === plan;

  const pay = (provider: PaymentProviderKey) => {
    setError(null);
    setBusy(provider);
    start(async () => {
      let r: Awaited<ReturnType<typeof startPlanCheckoutAction>>;
      try {
        r = await startPlanCheckoutAction(slug, { plan, months, provider });
      } catch {
        r = { ok: false, error: "The connection failed. Check your network and try again." };
      }
      if (r.ok) {
        window.location.assign(r.data.url);
        return;
      }
      setBusy(null);
      setError(r.error);
    });
  };

  const choice = (on: boolean) =>
    cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50", on ? "border-primary bg-accent/40" : "hover:bg-accent/30");

  return (
    <section id="checkout" aria-labelledby={`${uid}-h`} className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6" data-plan-checkout>
      <div className="grid gap-1">
        <h2 id={`${uid}-h`} className="font-display text-lg font-semibold">Pay online</h2>
        <p className="text-sm text-muted-foreground">
          {renewing ? "Paying now adds the period to your current end date." : current.active ? "Switching plans starts the new period today." : "Your plan starts as soon as the payment goes through."} Prices in USD.
        </p>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Plan</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {PAYABLE_PLANS.map((k) => (
            <label key={k} className={choice(plan === k)}>
              <input type="radio" name={`${uid}-plan`} value={k} checked={plan === k} onChange={() => setPlan(k)} className="mt-0.5 size-4 accent-primary" data-checkout-plan={k} />
              <span className="grid gap-0.5">
                <span className="font-medium">{PLANS[k].name} · {formatPrice(PLANS[k].price)}/month</span>
                <span className="text-xs text-muted-foreground">{PLANS[k].limits.members} members · {PLANS[k].limits.records.toLocaleString("en-US")} records</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Billing period</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {([1, 12] as const).map((m) => (
            <label key={m} className={choice(months === m)}>
              <input type="radio" name={`${uid}-months`} value={m} checked={months === m} onChange={() => setMonths(m)} className="mt-0.5 size-4 accent-primary" data-checkout-months={m} />
              <span className="grid gap-0.5">
                <span className="font-medium">{m === 1 ? "1 month" : "12 months"} · {formatPrice(planPeriodPrice(plan, m))}</span>
                <span className="text-xs text-muted-foreground">{m === 1 ? "Pay again when it ends; we email you 3 days before." : `${12 - YEAR_MONTHS_CHARGED} months free.`}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        {providers.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => pay(p)}
            disabled={!canPay || pending}
            data-checkout-provider={p}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-md px-4 text-sm font-medium disabled:opacity-50",
              p === "stripe" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-[#FFC439] text-[#111] hover:bg-[#f2b630]",
            )}
          >
            {busy === p ? <Loader2 className="size-4 animate-spin" aria-hidden /> : p === "stripe" ? <CreditCard className="size-4" aria-hidden /> : null}
            {PROVIDER_LABEL[p]} · {formatPrice(price)}
          </button>
        ))}
      </div>
      {!canPay && <p className="text-sm text-muted-foreground">Only workspace owners can pay for a plan.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
