import { Check, Minus } from "lucide-react";
import type { Metadata } from "next";
import { PricingCards } from "@/components/marketing/pricing-cards";
import { formatPrice, planList, PRICE_CURRENCY, TRIAL_DAYS, type Plan } from "@/config/plans";
import { siteConfig } from "@/config/site";
import { PaymentService } from "@/server/services/payment.service";

export const metadata: Metadata = {
  title: "Pricing",
  description: `Free for small teams. Pro and Business plans per workspace, not per seat. ${TRIAL_DAYS}-day Pro trial included.`,
  alternates: { canonical: "/pricing" },
};

type Row = { label: string; value: (p: Plan) => string | boolean };
const n = (v: number) => v.toLocaleString("en-US");

const ROWS: { group: string; rows: Row[] }[] = [
  {
    group: "Limits",
    rows: [
      { label: "Team members", value: (p) => n(p.limits.members) },
      { label: "Records (patients, clients, vehicles…)", value: (p) => n(p.limits.records) },
      { label: "Bookings per month", value: (p) => n(p.limits.bookingsPerMonth) },
    ],
  },
  {
    group: "Included in every plan",
    rows: [
      { label: "Ready-made industry setups and the custom niche builder", value: () => true },
      { label: "Pipelines, tasks, quotes and invoices", value: () => true },
      { label: "Online booking page", value: () => true },
      { label: "CSV import and export, full data export", value: () => true },
      { label: "Roles, audit trail and Trash", value: () => true },
    ],
  },
  {
    group: "Pro and up",
    rows: [
      { label: "Email booking reminders", value: (p) => p.features.bookingReminders },
      { label: "Webhooks (n8n, Zapier, WhatsApp/SMS flows)", value: (p) => p.features.webhooks },
      { label: "REST API", value: (p) => p.features.api },
      { label: "Priority support", value: (p) => p.features.prioritySupport },
    ],
  },
];

const faq = (online: boolean) => [
  { q: "What happens after the trial?", a: `New workspaces get Pro for ${TRIAL_DAYS} days. If you don't upgrade, the workspace moves to Free: nothing is deleted, but Pro features pause and you can't add more than the Free limits allow.` },
  online
    ? { q: "How do I upgrade?", a: "Open Settings → Plan & usage in your workspace, pick a plan and pay. The plan switches on as soon as the payment goes through." }
    : { q: "How do I upgrade?", a: "Email us from the address you signed up with, saying which workspace and plan you want. We send an invoice; once it's paid, your plan is switched on the same day." },
  online
    ? { q: "How can I pay?", a: "By card or PayPal, for a month or a year at a time (a year costs 10 months). Nothing renews automatically: we email you before the period ends. Prefer an invoice and bank transfer? Write to us." }
    : { q: "How can I pay?", a: "By bank transfer or card, against our invoice. You can pay monthly or for a year in advance." },
  { q: "Is it per user?", a: "No. Prices are per workspace per month, with the team size shown for each plan." },
  { q: "What if I go over a limit?", a: "Nothing breaks and nothing is deleted. You just can't add more members, records or bookings until you upgrade or tidy up. The Usage page in Settings shows where you stand." },
  { q: "Can I cancel?", a: "Yes, any time. You keep the plan until the end of the paid period, then move to Free. You can export everything first." },
];

export default function PricingPage() {
  const site = siteConfig();
  const plans = planList();
  return (
    <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="mx-auto mb-12 max-w-2xl text-center">
        <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">Pricing that grows with you</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          Per workspace, not per seat. Start free; every new workspace gets {TRIAL_DAYS} days of Pro.
        </p>
      </div>

      <PricingCards supportEmail={site.supportEmail} />
      <p className="mt-4 text-center text-xs text-muted-foreground">Prices in {PRICE_CURRENCY}, excluding any sales tax or VAT that applies where you are.</p>

      <section className="mt-20" aria-labelledby="compare-heading">
        <h2 id="compare-heading" className="mb-6 font-display text-2xl font-semibold">
          Compare plans
        </h2>
        <div className="relative overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th scope="col" className="p-4 text-left font-medium">
                  <span className="sr-only">Feature</span>
                </th>
                {plans.map((p) => (
                  <th key={p.key} scope="col" className="p-4 text-left font-semibold">
                    {p.name}
                    <span className="block text-xs font-normal text-muted-foreground">{formatPrice(p.price)} / month</span>
                  </th>
                ))}
              </tr>
            </thead>
            {ROWS.map((g) => (
              <tbody key={g.group}>
                <tr>
                  <th colSpan={plans.length + 1} scope="colgroup" className="bg-muted/20 px-4 pb-2 pt-5 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {g.group}
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.label} className="border-t border-border/60">
                    <th scope="row" className="p-4 text-left font-normal">
                      {r.label}
                    </th>
                    {plans.map((p) => {
                      const v = r.value(p);
                      return (
                        <td key={p.key} className="p-4">
                          {v === true ? (
                            <Check className="size-4 text-primary" aria-label="Included" />
                          ) : v === false ? (
                            <Minus className="size-4 text-muted-foreground" aria-label="Not included" />
                          ) : (
                            v
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </section>

      <section className="mx-auto mt-20 max-w-3xl" aria-labelledby="billing-faq">
        <h2 id="billing-faq" className="mb-6 font-display text-2xl font-semibold">
          Billing questions
        </h2>
        <dl className="divide-y divide-border border-y border-border">
          {faq(PaymentService.platformProviders().length > 0).map((f) => (
            <div key={f.q} className="py-5">
              <dt className="font-medium">{f.q}</dt>
              <dd className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.a}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-6 text-sm text-muted-foreground">
          Anything else?{" "}
          <a className="text-foreground underline underline-offset-4" href={`mailto:${site.supportEmail}`}>
            {site.supportEmail}
          </a>
        </p>
      </section>
    </div>
  );
}
