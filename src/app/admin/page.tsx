import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PlanEditor } from "@/components/admin/plan-editor";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Logo } from "@/components/ui/logo";
import { requireUser } from "@/server/auth/context";
import { OperatorService } from "@/server/services/operator.service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Operator", robots: { index: false, follow: false } };

const STATUS: Record<string, string> = { free: "Free", trial: "Trial", active: "Active", trial_ended: "Trial ended", expired: "Expired" };
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

/**
 * Operator console (docs/02 §6k): every workspace on this installation and its plan. Billing is
 * manual, so this is where a payment is recorded. 404 for anyone not in PLATFORM_ADMIN_EMAILS.
 */
export default async function AdminPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const userId = await requireUser();
  const access = await OperatorService.access(userId);
  if (!access.ok && access.reason === "none") notFound();
  if (!access.ok)
    return (
      <main className="mx-auto grid max-w-md gap-3 px-4 py-24 text-center">
        <ShieldCheck className="mx-auto size-8 text-muted-foreground" aria-hidden />
        <h1 className="font-display text-xl font-semibold">Turn on two-factor first</h1>
        <p className="text-sm text-muted-foreground">The operator console needs two-factor sign-in on {access.email} in production.</p>
        <Link href="/account" className="text-sm text-primary underline-offset-4 hover:underline">Go to your account</Link>
      </main>
    );
  const q = String((await searchParams).q ?? "").slice(0, 100);
  const rows = await OperatorService.workspaces(userId, q);
  return (
    <main className="mx-auto grid max-w-5xl grid-cols-1 gap-6 px-4 py-8 sm:px-6" data-admin-page>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/app" aria-label="NicheFlow home"><Logo /></Link>
          <Badge variant="outline">Operator</Badge>
        </div>
        <p className="text-sm text-muted-foreground">Signed in as {access.email}</p>
      </header>
      <div className="grid gap-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight">Workspaces and plans</h1>
        <p className="text-sm text-muted-foreground">Record a payment by setting the plan and its paid-until date. Changes are audited in the workspace.</p>
      </div>
      <form className="flex gap-2" role="search">
        <label htmlFor="q" className="sr-only">Search workspaces</label>
        <Input id="q" name="q" defaultValue={q} placeholder="Name, slug or owner email" className="max-w-sm" />
        <button className="h-9 rounded-md border px-4 text-sm hover:bg-accent">Search</button>
      </form>
      <p className="text-sm text-muted-foreground" aria-live="polite">{rows.length === 100 ? "Showing the newest 100 matches." : `${rows.length} ${rows.length === 1 ? "workspace" : "workspaces"}.`}</p>
      <ul className="grid gap-3">
        {rows.map((w) => (
          <li key={w.id} className="rounded-xl border bg-card" data-admin-row={w.slug}>
            <details>
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 p-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{w.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {w.slug} · {w.niche} · {w.owners.join(", ") || "no owner"} · {w.members} members · {w.records.toLocaleString("en-US")} records
                  </span>
                </span>
                <span className="flex items-center gap-2 text-sm">
                  <Badge variant={w.status === "active" || w.status === "trial" ? "lime" : "secondary"} data-admin-status>{w.assigned === "free" ? "Free" : `${w.assigned === "pro" ? "Pro" : "Business"} · ${STATUS[w.status]}`}</Badge>
                  {w.until && <span className="tabular-nums text-muted-foreground">{w.status === "expired" || w.status === "trial_ended" ? "ended" : "until"} {day(w.until)}</span>}
                </span>
              </summary>
              <div className="border-t p-4">
                {w.note && <p className="mb-3 text-xs text-muted-foreground">Note: {w.note}</p>}
                <PlanEditor slug={w.slug} initial={{ plan: w.assigned, until: day(w.until), trial: w.trial, note: w.note ?? "" }} />
              </div>
            </details>
          </li>
        ))}
      </ul>
    </main>
  );
}
