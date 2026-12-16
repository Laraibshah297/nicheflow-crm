"use client";

import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useNiche } from "@/components/providers/niche-provider";
import type { Dashboard } from "@/server/services/analytics.service";

type Stage = NonNullable<Dashboard["pipeline"]>["stages"][number];

/**
 * Value per stage of the default pipeline: one series, horizontal bars (stage names stay
 * readable), ≤ 24 px thick, rounded data-end, value at the bar end, count/weighted in the tooltip.
 */
export function PipelineChart({ pipeline }: { pipeline: NonNullable<Dashboard["pipeline"]> }) {
  const { workspace, t } = useNiche();
  const compact = new Intl.NumberFormat(undefined, { style: "currency", currency: workspace.currency, notation: "compact", maximumFractionDigits: 1 });
  const full = new Intl.NumberFormat(undefined, { style: "currency", currency: workspace.currency, maximumFractionDigits: 0 });
  const height = pipeline.stages.length * 34 + 16;
  const hasValue = pipeline.stages.some((s) => s.value > 0);

  return (
    <figure className="grid gap-3" aria-labelledby="pipeline-chart-title">
      <figcaption className="flex items-baseline justify-between gap-2">
        <h2 id="pipeline-chart-title" className="font-semibold">{pipeline.name}</h2>
        <span className="text-xs text-muted-foreground">Value by stage</span>
      </figcaption>
      {hasValue ? (
        <div role="img" aria-label={`${pipeline.name}: value by stage. Table below.`}>
          <ResponsiveContainer width="100%" height={height}>
            <BarChart data={pipeline.stages} layout="vertical" margin={{ top: 0, right: 64, bottom: 0, left: 0 }} barCategoryGap={8}>
              <XAxis type="number" hide domain={[0, "dataMax"]} />
              <YAxis
                type="category"
                dataKey="name"
                width={150}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
              />
              <Tooltip cursor={{ fill: "var(--secondary)", opacity: 0.5 }} content={(p) => <StageTooltip {...p} money={full} t={t} />} />
              <Bar dataKey="value" fill="var(--viz-1)" radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
                <LabelList
                  dataKey="value"
                  position="right"
                  formatter={(v: unknown) => (Number(v) > 0 ? compact.format(Number(v)) : "")}
                  style={{ fill: "var(--foreground)", fontSize: 12 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">No {t("deal.plural", { case: "lower" })} with a value yet.</p>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">View as table</summary>
        <table className="mt-2 w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr><th className="py-1 font-medium">Stage</th><th className="py-1 text-right font-medium">Count</th><th className="py-1 text-right font-medium">Value</th><th className="py-1 text-right font-medium">Weighted</th></tr>
          </thead>
          <tbody className="tabular-nums">
            {pipeline.stages.map((s) => (
              <tr key={s.key} className="border-t">
                <td className="py-1">{s.name}</td>
                <td className="py-1 text-right">{s.count}</td>
                <td className="py-1 text-right">{full.format(s.value)}</td>
                <td className="py-1 text-right">{s.isWon || s.isLost ? "—" : full.format(s.weighted)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Only the tooltip props we read (recharts' generic content props are stricter than needed). */
type TipProps = { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }>; label?: unknown };

function StageTooltip({ active, payload, money, t }: TipProps & { money: Intl.NumberFormat; t: ReturnType<typeof useNiche>["t"] }) {
  const s = payload?.[0]?.payload as Stage | undefined;
  if (!active || !s) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-foreground">{s.name}</p>
      <p className="text-muted-foreground">
        <span className="tabular-nums text-foreground">{s.count}</span> {s.count === 1 ? t("deal.singular", { case: "lower" }) : t("deal.plural", { case: "lower" })}
      </p>
      <p className="text-muted-foreground">Value <span className="tabular-nums text-foreground">{money.format(s.value)}</span></p>
      {!s.isWon && !s.isLost && <p className="text-muted-foreground">Weighted <span className="tabular-nums text-foreground">{money.format(s.weighted)}</span></p>}
    </div>
  );
}
