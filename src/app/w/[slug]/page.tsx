import { CalendarClock, Layers, ListChecks, Users } from "lucide-react";
import type { Metadata } from "next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createTranslator } from "@/lib/terminology";
import { requireTenant } from "@/server/auth/context";
import { WorkspaceService } from "@/server/services/workspace.service";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const ctx = await requireTenant((await params).slug);
  return { title: ctx.name };
}

/** Interim overview (Phase 5 replaces it with the niche KPI dashboard). Every label comes from terminology. */
export default async function WorkspaceOverview({ params }: { params: Promise<{ slug: string }> }) {
  const ctx = await requireTenant((await params).slug);
  const t = createTranslator(ctx.terminology);
  const { counts, pipelines } = await WorkspaceService.getOverview(ctx);
  const money = new Intl.NumberFormat("en", { style: "currency", currency: ctx.currency, maximumFractionDigits: 0 });

  const stats = [
    { label: t("entity.plural"), value: counts.entities, icon: Users },
    { label: `Open ${t("deal.plural", { case: "lower" })}`, value: counts.openDeals, icon: Layers },
    { label: `${t("booking.plural")} (next 7 days)`, value: counts.upcomingBookings, icon: CalendarClock },
    { label: `Open ${t("task.plural", { case: "lower" })}`, value: counts.openTasks, icon: ListChecks },
  ];

  return (
    <div className="grid gap-8">
      <div>
        <p className="text-sm text-muted-foreground">Overview</p>
        <h1 className="text-3xl font-semibold">{ctx.name}</h1>
      </div>

      <section aria-label="Summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label} className="gap-2">
            <CardHeader className="flex-row items-center justify-between">
              <CardTitle className="text-sm font-medium text-muted-foreground">{s.label}</CardTitle>
              <s.icon className="size-4 text-primary" aria-hidden />
            </CardHeader>
            <CardContent className="font-display text-3xl font-semibold tabular-nums">{s.value}</CardContent>
          </Card>
        ))}
      </section>

      {pipelines.map((p) => (
        <section key={p.id} aria-labelledby={`p-${p.id}`} className="grid gap-3">
          <h2 id={`p-${p.id}`} className="text-lg font-semibold">{p.name}</h2>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {p.stages.map((s) => (
              <div key={s.id} className="w-44 shrink-0 rounded-lg border bg-card p-3">
                <div className="flex items-center gap-2 text-sm">
                  <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                  <span className="truncate">{s.name}</span>
                </div>
                <p className="mt-2 font-display text-2xl font-semibold tabular-nums">{s.count}</p>
                <p className="text-xs text-muted-foreground tabular-nums">{money.format(s.value)}</p>
              </div>
            ))}
          </div>
        </section>
      ))}

      {counts.entities === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-muted-foreground">
            {t.empty("entity")}. The {t("pipeline.singular").toLowerCase()} board ships in the next phase.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
