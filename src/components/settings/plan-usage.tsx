import { AlertTriangle, ArrowUpRight, Check, Mail, X } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { FEATURE_LABELS, formatPrice, PLANS, type PlanFeature } from "@/config/plans";
import type { PlanStatus } from "@/lib/plan";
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
export function PlanUsage({ data, slug, supportEmail }: { data: PlanUsageData; slug: string; supportEmail: string }) {
  const ended = data.status === "trial_ended" || data.status === "expired";
  const until = data.until ? new Date(data.until).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;
  const subject = encodeURIComponent(`Upgrade workspace ${slug}`);
  const body = encodeURIComponent(`Hi,\n\nI'd like to upgrade the workspace "${slug}" to: Pro / Business (delete one)\nBilling: monthly / yearly\nInvoice to (company name and address):\n\nThanks`);
  return (
    <div className="grid grid-cols-1 gap-6" data-plan-page>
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
            <a
              href={`mailto:${supportEmail}?subject=${subject}&body=${body}`}
              className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              data-upgrade
            >
              <Mail className="size-4" aria-hidden /> {data.status === "active" ? "Change or renew" : "Upgrade"}
            </a>
            <Link href="/pricing" className="inline-flex h-9 items-center gap-1.5 rounded-md border px-4 text-sm hover:bg-accent">
              Compare plans <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          We bill by invoice (bank transfer) for now: write to {supportEmail} and we&apos;ll switch the plan on as soon as payment arrives. Pro is {formatPrice(PLANS.pro.price)} and Business {formatPrice(PLANS.business.price)} per workspace per month.
        </p>
      </section>

      <section className="grid gap-5 rounded-xl border bg-card p-5 sm:p-6" aria-labelledby="usage-h">
        <h2 id="usage-h" className="font-display text-lg font-semibold">Usage</h2>
        <UsageMeter label="Team members" m={data.usage.members} hint={data.usage.members.invites ? `Includes ${data.usage.members.invites} open ${data.usage.members.invites === 1 ? "invitation" : "invitations"}.` : undefined} />
        <UsageMeter label="Records" m={data.usage.records} hint="Sample data doesn't count." />
        <UsageMeter label="Bookings this month" m={data.usage.bookingsPerMonth} hint="Resets on the 1st (UTC). Online bookings count too." />
      </section>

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
