import { AlertTriangle, ArrowUpRight, Check, CreditCard, Mail, X } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { FEATURE_LABELS, formatPrice, PLANS, type PlanFeature } from "@/config/plans";
import type { PlanStatus } from "@/lib/plan";
import { isPaymentResult, PROVIDER_NAME, type PaymentProviderKey } from "@/lib/payments";
import { PlanCheckout } from "./plan-checkout";
import { cn } from "@/lib/utils";

type Meter = { used: number; limit: number };
export type PlanUsageData = {
  planName: string;
  assignedName: string;
  status: PlanStatus;
  until: string | null;
  daysLeft: number | null;
  features: Record<PlanFeature, boolean>;
  usage: { members: Meter & { invites: number }; records: Meter; bookingsPerMonth: Meter };
};

export type PlanPaymentRow = {
  id: string;
  createdAt: string;
  plan: string | null;
  months: number | null;
  amount: string;
  currency: string;
  provider: PaymentProviderKey;
  status: "PENDING" | "PAID" | "FAILED" | "EXPIRED";
  note: string | null;
};

export type PlanBilling = { providers: PaymentProviderKey[]; canPay: boolean; noEndDate: boolean; history: PlanPaymentRow[]; result: string | null };

const PAYMENT_STATUS: Record<PlanPaymentRow["status"], string> = { PENDING: "Pending", PAID: "Paid", FAILED: "Failed", EXPIRED: "Not completed" };
const RESULT_BANNER: Record<string, { text: string; tone: string }> = {
  paid: { text: "Payment received, thank you. Your plan is updated and a receipt is on its way to the owners.", tone: "border-primary/40 bg-accent text-accent-foreground" },
  pending: { text: "We're confirming your payment with the provider. This page updates within a few minutes; you don't need to pay again.", tone: "border-amber-500/40 bg-amber-500/10" },
  cancelled: { text: "Payment cancelled. Nothing was charged.", tone: "border-border bg-muted" },
  failed: { text: "The payment didn't go through. Nothing was charged; try again or use another method.", tone: "border-destructive/40 bg-destructive/10 text-destructive" },
};

const STATUS_TEXT: Record<PlanStatus, string> = {
  free: "Free plan",
  trial: "Trial",
  active: "Active",
  trial_ended: "Trial ended",
  expired: "Expired",
};

const n = (v: number) => v.toLocaleString("en-US");

function UsageMeter({ label, m, hint }: { label: string; m: Meter; hint?: string }) {
  const pct = m.limit > 0 ? Math.min(100, Math.round((m.used / m.limit) * 100)) : 100;
  const full = m.used >= m.limit;
  const near = !full && pct >= 80;
  return (
    <div className="grid gap-2" data-usage={label}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-sm tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">{n(m.used)}</span> of {n(m.limit)}
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={m.limit}
        aria-valuenow={Math.min(m.used, m.limit)}
        aria-valuetext={`${n(m.used)} of ${n(m.limit)}`}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full", full ? "bg-destructive" : "bg-primary")} style={{ width: `${Math.max(pct, m.used > 0 ? 2 : 0)}%` }} />
      </div>
      {(full || near || hint) && (
        <p className={cn("flex items-center gap-1.5 text-xs", full ? "text-destructive" : "text-muted-foreground")}>
          {(full || near) && <AlertTriangle className="size-3.5 shrink-0" aria-hidden />}
          {full ? "Limit reached: you can't add more until you upgrade." : near ? "Almost full." : null} {hint}
        </p>
      )}
    </div>
  );
}

/** Settings → Plan & usage (docs/02 §6k). Upgrades are manual: the button emails support. */
export function PlanUsage({ data, slug, supportEmail, billing }: { data: PlanUsageData; slug: string; supportEmail: string; billing?: PlanBilling }) {
  const online = billing && billing.providers.length > 0 && !billing.noEndDate;
  const banner = billing?.result && isPaymentResult(billing.result) ? RESULT_BANNER[billing.result] : null;
  const ended = data.status === "trial_ended" || data.status === "expired";
  const until = data.until ? new Date(data.until).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;
  const subject = encodeURIComponent(`Upgrade workspace ${slug}`);
  const body = encodeURIComponent(`Hi,\n\nI'd like to upgrade the workspace "${slug}" to: Pro / Business (delete one)\nBilling: monthly / yearly\nInvoice to (company name and address):\n\nThanks`);
  return (
    <div className="grid grid-cols-1 gap-6" data-plan-page>
      {banner && <p role="status" className={cn("rounded-lg border px-4 py-3 text-sm", banner.tone)} data-payment-result={billing?.result}>{banner.text}</p>}
      <section className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid gap-1">
            <p className="text-sm text-muted-foreground">Current plan</p>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold" data-plan-name>{data.planName}</h2>
              <Badge variant={ended ? "outline" : data.status === "free" ? "secondary" : "lime"} data-plan-status={data.status}>
                {STATUS_TEXT[data.status]}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              {data.status === "trial" && until && <>Your {data.assignedName} trial ends on {until} ({data.daysLeft} {data.daysLeft === 1 ? "day" : "days"} left). After that the workspace moves to Free; nothing is deleted.</>}
              {data.status === "active" && (until ? <>Paid until {until}.</> : <>No end date.</>)}
              {ended && <>Your {data.assignedName} {data.status === "trial_ended" ? "trial" : "plan"} ended on {until}. The workspace works on the Free plan until you upgrade. All your data is still here.</>}
              {data.status === "free" && <>Upgrade for more people, records and bookings, plus reminders, the API and webhooks.</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {online ? (
              <a href="#checkout" className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90" data-upgrade>
                <CreditCard className="size-4" aria-hidden /> {data.status === "active" ? "Renew or change" : "Upgrade"}
              </a>
            ) : (
              <a
                href={`mailto:${supportEmail}?subject=${subject}&body=${body}`}
                className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                data-upgrade
              >
                <Mail className="size-4" aria-hidden /> {data.status === "active" ? "Change or renew" : "Upgrade"}
              </a>
            )}
            <Link href="/pricing" className="inline-flex h-9 items-center gap-1.5 rounded-md border px-4 text-sm hover:bg-accent">
              Compare plans <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          {online
            ? <>Pay online below, or write to {supportEmail} to pay by invoice (bank transfer).</>
            : <>We bill by invoice (bank transfer) for now: write to {supportEmail} and we&apos;ll switch the plan on as soon as payment arrives.</>}{" "}
          Pro is {formatPrice(PLANS.pro.price)} and Business {formatPrice(PLANS.business.price)} per workspace per month.
        </p>
      </section>

      {online && billing && (
        <PlanCheckout slug={slug} providers={billing.providers} canPay={billing.canPay} current={{ plan: data.assignedName.toLowerCase(), active: data.status === "active" }} />
      )}

      <section className="grid gap-5 rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="usage-h">
        <h2 id="usage-h" className="font-display text-lg font-semibold">Usage</h2>
        <UsageMeter label="Team members" m={data.usage.members} hint={data.usage.members.invites ? `Includes ${data.usage.members.invites} open ${data.usage.members.invites === 1 ? "invitation" : "invitations"}.` : undefined} />
        <UsageMeter label="Records" m={data.usage.records} hint="Sample data doesn't count." />
        <UsageMeter label="Bookings this month" m={data.usage.bookingsPerMonth} hint="Resets on the 1st (UTC). Online bookings count too." />
      </section>

      {billing && billing.history.length > 0 && (
        <section className="grid grid-cols-1 gap-3 rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="payments-h" data-plan-payments>
          <h2 id="payments-h" className="font-display text-lg font-semibold">Payments</h2>
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th scope="col" className="py-2 pr-3 font-medium">Date</th><th scope="col" className="py-2 pr-3 font-medium">Plan</th><th scope="col" className="py-2 pr-3 font-medium">Amount</th><th scope="col" className="py-2 pr-3 font-medium">Via</th><th scope="col" className="py-2 font-medium">Status</th></tr>
              </thead>
              <tbody>
                {billing.history.map((p) => (
                  <tr key={p.id} className="border-t align-top" data-payment-row={p.status}>
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(p.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</td>
                    <td className="py-2 pr-3">{p.plan === "business" ? "Business" : "Pro"} · {p.months === 12 ? "12 months" : `${p.months ?? 1} month${p.months === 1 ? "" : "s"}`}</td>
                    <td className="py-2 pr-3 tabular-nums">{formatPrice(Number(p.amount), p.currency)}</td>
                    <td className="py-2 pr-3">{PROVIDER_NAME[p.provider]}</td>
                    <td className="py-2">
                      <span className={cn(p.status === "PAID" ? "font-medium" : "text-muted-foreground")}>{PAYMENT_STATUS[p.status]}</span>
                      {p.note && <span className="block text-xs text-muted-foreground">{p.note}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="grid gap-3 rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="features-h">
        <h2 id="features-h" className="font-display text-lg font-semibold">Included features</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(FEATURE_LABELS) as PlanFeature[]).map((f) => (
            <li key={f} className="flex items-center gap-2 text-sm" data-feature={f} data-on={data.features[f] ? "1" : "0"}>
              {data.features[f] ? <Check className="size-4 text-primary" aria-hidden /> : <X className="size-4 text-muted-foreground" aria-hidden />}
              <span className={data.features[f] ? "" : "text-muted-foreground"}>{FEATURE_LABELS[f]}</span>
              <span className="sr-only">{data.features[f] ? "included" : "not included"}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Shown above a settings form whose feature the plan doesn't include. */
export function PlanFeatureNotice({ slug, message }: { slug: string; message: string }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4 text-sm" data-plan-notice>
      <AlertTriangle className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="min-w-0 flex-1">{message}</p>
      <Link href={`/w/${slug}/settings/plan`} className="font-medium text-primary underline-offset-4 hover:underline">See plans</Link>
    </div>
  );
}
