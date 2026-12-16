import { TriangleAlert } from "lucide-react";
import { DynamicIcon } from "@/components/ui/dynamic-icon";
import { formatKpi } from "@/lib/kpi";
import type { KpiResult } from "@/server/services/analytics.service";

/** Stat tiles: label · value · period caption (dataviz stat-tile contract). Data comes in computed. */
export function KpiGrid({ kpis, currency }: { kpis: KpiResult[]; currency: string }) {
  if (kpis.length === 0) {
    return <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No KPIs configured for this workspace yet.</p>;
  }
  return (
    <section aria-label="Key metrics" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {kpis.map((k) => (
        <article key={k.key} className="grid gap-2 rounded-xl border bg-card p-4" data-kpi={k.key}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm text-muted-foreground">{k.label}</h2>
            <DynamicIcon name={k.icon ?? undefined} className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </div>
          <p className="font-display text-3xl font-semibold tabular-nums" data-testid="kpi-value">
            {formatKpi(k.value, k.format, currency)}
          </p>
          {k.error ? (
            <p className="flex items-center gap-1.5 text-xs text-amber-500">
              <TriangleAlert className="size-3.5" aria-hidden /> {k.error}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{k.caption ?? "All time"}</p>
          )}
        </article>
      ))}
    </section>
  );
}
