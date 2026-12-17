import {
  ArrowRight,
  Bell,
  CalendarCheck,
  Check,
  FileText,
  KanbanSquare,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Webhook,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NicheCard } from "@/components/crm/niche-card";
import { PricingCards } from "@/components/marketing/pricing-cards";
import { VocabularyDemo, type DemoNiche } from "@/components/marketing/vocabulary-demo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { nicheList } from "@/config/niches";
import { TRIAL_DAYS } from "@/config/plans";
import { siteConfig } from "@/config/site";
import { PaymentService } from "@/server/services/payment.service";

export const metadata: Metadata = {
  title: { absolute: "NicheFlow CRM: the CRM that speaks your industry's language" },
  description:
    "A CRM for dental and medical clinics, garages, law and accounting firms, agencies, real estate, fintech and e-commerce. Pipelines, online booking, reminders, quotes and invoices, set up for your trade in two minutes.",
  alternates: { canonical: "/" },
};

const FEATURES = [
  { icon: KanbanSquare, title: "Pipelines in your words", body: "Drag treatment plans, job cards or matters through stages that match how you actually work. Totals and a weighted forecast update as you go." },
  { icon: CalendarCheck, title: "Online booking page", body: "Share one link or embed it on your website. Clients pick a service and a free slot; double bookings of a chair, bay or room are impossible." },
  { icon: Bell, title: "Reminders that cut no-shows", body: "Clients get an email reminder with “I'll be there” and add-to-calendar buttons. Your team gets notified when they confirm or cancel." },
  { icon: FileText, title: "Quotes and invoices", body: "Line items, tax, numbering and a share link. Clients accept a quote online; you see who accepted and when." },
  { icon: Users, title: "Team roles", body: "Owner, admin, manager and staff. Choose whether staff see everyone's records or only their own." },
  { icon: Sparkles, title: "Dashboards that fit", body: "KPIs set up for your trade: chair utilisation, average job value, matters won. Edit or add your own." },
  { icon: Upload, title: "Bring your data", body: "Import records and deals from a spreadsheet or another CRM, with a dry run before anything changes. Export everything, any time." },
  { icon: Webhook, title: "Automations and webhooks", body: "Create follow-up tasks automatically, or send signed events to n8n, Zapier or your own systems for WhatsApp and SMS." },
  { icon: KeyRound, title: "REST API", body: "Keys per workspace with rate limits and idempotency, for your developers or integrations." },
];

const STEPS = [
  { title: "Pick your industry", body: "Choose from ten ready-made setups or build your own. Your words, stages, fields and KPIs are created for you." },
  { title: "Invite your team", body: "Send invites by email and give each person the right role." },
  { title: "Share your booking link", body: "Turn on online booking and reminders, import your client list, and you're running." },
];

const TRUST = [
  "Every workspace's data is kept separate and checked on every request",
  "Passwords hashed; secrets and share links encrypted at rest",
  "An audit trail of who changed what, and when",
  "Export all your data as JSON or CSV whenever you like",
  "Strict security headers and rate limits on sign-in and public pages",
  "Deleted records sit in a Trash for 30 days before they're gone",
];

const faq = (online: boolean) => [
  { q: "Is there a free plan?", a: `Yes. The Free plan is free for as long as you like, for up to 2 people and 500 records. New workspaces also get ${TRIAL_DAYS} days of Pro to try reminders, the API and webhooks.` },
  { q: "Can I change the words and stages?", a: "Everything. The industry setup is a starting point: rename things, add fields and stages, or build a setup from scratch with the custom niche builder." },
  { q: "Can clients book online?", a: "Yes. Each workspace gets a public booking page with your services, opening hours and notice period. It checks chairs, rooms and staff for clashes, emails the client a link to confirm or cancel, and can be embedded on your site." },
  { q: "Is it a medical records system?", a: "No. NicheFlow manages relationships, appointments and billing. It is not a certified electronic health record, so keep clinical notes in your clinical system." },
  online
    ? { q: "How do I pay?", a: "Paid plans are per workspace. Upgrade in Settings → Plan & usage and pay by card or PayPal for a month or a year; or ask us for an invoice." }
    : { q: "How do I pay?", a: "Paid plans are billed monthly per workspace. Contact us to upgrade and we'll send an invoice; you can pay by bank transfer or card." },
  { q: "Can I leave and take my data?", a: "Yes. Owners can download a full export at any time, and deleting a workspace removes its data after 30 days." },
];

export default function HomePage() {
  const site = siteConfig();
  const niches = nicheList();
  const demo: DemoNiche[] = niches
    .filter((n) => n.key !== "custom")
    .map((n) => {
      const pipeline = n.pipelines.find((p) => p.isDefault) ?? n.pipelines[0];
      return {
        key: n.key,
        name: n.name,
        icon: <DynamicIcon name={n.icon} />,
        entity: n.terminology.entity,
        deal: n.terminology.deal,
        booking: n.terminology.booking.plural,
        stages: pipeline.stages.filter((s) => !s.isLost && !s.isWon).map((s) => s.name),
        fields: n.fields.filter((f) => f.target === "ENTITY").map((f) => f.label),
      };
    });

  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-40 h-[480px] bg-[radial-gradient(ellipse_at_top,color-mix(in_oklab,var(--primary)_18%,transparent),transparent_65%)]" />
        <div className="relative mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-4 pb-20 pt-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-24">
          <div>
            <Badge variant="lime" className="mb-5">
              Ready-made for {niches.length - 1} industries, or build your own
            </Badge>
            <h1 className="font-display text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              The CRM that speaks your industry&apos;s language.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-muted-foreground">
              Patients or vehicles, matters or merchants: pick your trade and NicheFlow sets up the words, pipeline, fields,
              dashboards and booking page for you. Running in two minutes, not two months.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button size="lg" asChild>
                <Link href="/signup">
                  Start free <ArrowRight />
                </Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link href="/pricing">See pricing</Link>
              </Button>
            </div>
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
              {["Free plan, no card needed", `${TRIAL_DAYS} days of Pro included`, "Export your data any time"].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Check className="size-4 text-primary" aria-hidden /> {t}
                </li>
              ))}
            </ul>
          </div>

          <HeroPreview />
        </div>
      </section>

      {/* Vocabulary */}
      <section className="border-y border-border/60 bg-muted/30" aria-labelledby="vocab-heading">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <h2 id="vocab-heading" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Same CRM. Your words.
            </h2>
            <p className="mt-3 text-muted-foreground">
              A dentist tracks patients and treatment plans. A garage tracks vehicles and job cards. Pick an industry to see the
              board relabel itself.
            </p>
          </div>
          <VocabularyDemo niches={demo} />
        </div>
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-20" aria-labelledby="features-heading">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="mb-12 max-w-2xl">
            <h2 id="features-heading" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Everything a small team runs on
            </h2>
            <p className="mt-3 text-muted-foreground">From the first enquiry to the paid invoice, in one place your whole team can use.</p>
          </div>
          <div className="grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title}>
                <div className="mb-3 flex size-10 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <f.icon className="size-5" aria-hidden />
                </div>
                <h3 className="font-semibold">{f.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-border/60 bg-muted/30" aria-labelledby="how-heading">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <h2 id="how-heading" className="mb-10 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Up and running this afternoon
          </h2>
          <ol className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="rounded-2xl border border-border bg-card p-6">
                <span className="font-display text-sm font-semibold text-primary">Step {i + 1}</span>
                <h3 className="mt-2 text-lg font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Niches */}
      <section id="niches" className="scroll-mt-20" aria-labelledby="niches-heading">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <h2 id="niches-heading" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              {niches.length} ready-made setups
            </h2>
            <p className="mt-3 text-muted-foreground">Each one comes with its own words, pipeline, fields, dashboard and automations. Change anything later.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {niches.map((bp) => (
              <NicheCard key={bp.key} blueprint={bp} />
            ))}
          </div>
        </div>
      </section>

      {/* Trust */}
      <section className="border-y border-border/60 bg-muted/30" aria-labelledby="trust-heading">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <ShieldCheck className="mb-4 size-8 text-primary" aria-hidden />
            <h2 id="trust-heading" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Your clients trust you. You can trust us with them.
            </h2>
            <p className="mt-3 text-muted-foreground">
              Read how we handle data in our{" "}
              <Link href="/privacy" className="text-foreground underline underline-offset-4">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {TRUST.map((t) => (
              <li key={t} className="flex gap-3 rounded-xl border border-border bg-card p-4 text-sm">
                <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Pricing */}
      <section aria-labelledby="pricing-heading">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <h2 id="pricing-heading" className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
                Simple pricing per workspace
              </h2>
              <p className="mt-3 text-muted-foreground">No per-seat surprises. Start free and upgrade when your team grows.</p>
            </div>
            <Link href="/pricing" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              Compare plans in detail
            </Link>
          </div>
          <PricingCards supportEmail={site.supportEmail} />
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-border/60" aria-labelledby="faq-heading">
        <div className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
          <h2 id="faq-heading" className="mb-8 font-display text-3xl font-semibold tracking-tight">
            Questions
          </h2>
          <div className="divide-y divide-border border-y border-border">
            {faq(PaymentService.platformProviders().length > 0).map((f) => (
              <details key={f.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-4 pb-20 sm:px-6">
        <div className="mx-auto max-w-6xl rounded-3xl border border-primary/40 bg-accent/50 px-6 py-14 text-center sm:px-12">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Set up your workspace in two minutes</h2>
          <p className="mx-auto mt-3 max-w-xl text-muted-foreground">Pick your industry, invite your team and share your booking link today.</p>
          <Button size="lg" className="mt-8" asChild>
            <Link href="/signup">
              Start free <ArrowRight />
            </Link>
          </Button>
        </div>
      </section>
    </>
  );
}

/** A static, decorative glimpse of the app: dashboard tiles and today's bookings. */
function HeroPreview() {
  const tiles = [
    { label: "New patients", value: "34", note: "this month" },
    { label: "Plans accepted", value: "$18,400", note: "+12% vs last month" },
    { label: "Chair utilisation", value: "82%", note: "this week" },
    { label: "No-shows", value: "2", note: "down from 9" },
  ];
  const today = [
    { time: "09:00", who: "Ayesha Khan", what: "Check-up · Chair 1", tag: "Confirmed" },
    { time: "10:30", who: "Daniel Ortiz", what: "Scale & polish · Hygienist", tag: "Booked online" },
    { time: "14:00", who: "Mei Tanaka", what: "Consultation · Chair 2", tag: "Reminder sent" },
  ];
  return (
    <div aria-hidden className="relative select-none">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-2xl shadow-black/30 sm:p-5">
        <div className="mb-4 flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-muted-foreground/30" />
          <span className="size-2.5 rounded-full bg-muted-foreground/30" />
          <span className="size-2.5 rounded-full bg-muted-foreground/30" />
          <span className="ml-3 text-xs text-muted-foreground">Smile Dental · Overview</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-xl border border-border bg-background p-3">
              <p className="text-xs text-muted-foreground">{t.label}</p>
              <p className="mt-1 font-display text-2xl font-semibold">{t.value}</p>
              <p className="text-[11px] text-muted-foreground">{t.note}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-xl border border-border bg-background p-3">
          <p className="mb-2 text-xs font-medium text-muted-foreground">Today&apos;s appointments</p>
          <ul className="space-y-2">
            {today.map((b) => (
              <li key={b.time} className="flex items-center gap-3 text-sm">
                <span className="w-11 shrink-0 font-mono text-xs text-muted-foreground">{b.time}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{b.who}</span>
                  <span className="block truncate text-xs text-muted-foreground">{b.what}</span>
                </span>
                <span className="hidden shrink-0 rounded bg-accent px-1.5 py-0.5 text-[11px] text-accent-foreground sm:inline">{b.tag}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
