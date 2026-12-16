"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, usePlotArea, useYAxisScale } from "recharts";
import { useNiche } from "@/components/providers/niche-provider";
import type { Dashboard } from "@/server/services/analytics.service";

type Point = Dashboard["trend"][number];

const dayLabel = (iso: string, withWeekday = false) =>
  new Intl.DateTimeFormat(undefined, { timeZone: "UTC", month: "short", day: "numeric", ...(withWeekday ? { weekday: "short" } : {}) }).format(new Date(`${iso}T00:00:00Z`));

/**
 * 30-day trend: new records and new deals per day (same unit → one axis). Two 2 px lines in the
 * validated pair, legend + direct labels at the line ends, crosshair tooltip, table view.
 * Won value is a different unit, so it is a figure in the header, not a second axis.
 */
export function TrendChart({ trend }: { trend: Point[] }) {
  const { t, workspace } = useNiche();
  const series = [
    { key: "entities" as const, name: `New ${t("entity.plural", { case: "lower" })}`, color: "var(--viz-1)" },
    { key: "deals" as const, name: `New ${t("deal.plural", { case: "lower" })}`, color: "var(--viz-2)" },
  ];
  const totals = { entities: trend.reduce((s, p) => s + p.entities, 0), deals: trend.reduce((s, p) => s + p.deals, 0), won: trend.reduce((s, p) => s + p.won, 0) };
  const money = new Intl.NumberFormat(undefined, { style: "currency", currency: workspace.currency, maximumFractionDigits: 0 });
  const last = trend[trend.length - 1];
  // Narrow cards drop the end labels (the legend sits right above) so the plot keeps its width.
  const [compact, setCompact] = useState(false);

  return (
    <figure className="grid gap-3" aria-labelledby="trend-title">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="trend-title" className="font-semibold">Last 30 days</h2>
        <span className="text-sm text-muted-foreground">
          Won <strong className="text-foreground tabular-nums">{money.format(totals.won)}</strong>
        </span>
      </figcaption>
      <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Legend">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ backgroundColor: s.color }} />
            {s.name} <span className="tabular-nums text-foreground">{totals[s.key]}</span>
          </li>
        ))}
      </ul>
      <div role="img" aria-label={`New ${t("entity.plural", { case: "lower" })} and ${t("deal.plural", { case: "lower" })} per day for the last 30 days. Table below.`}>
        <ResponsiveContainer width="100%" height={220} onResize={(w) => setCompact(w < 560)}>
          <LineChart data={trend} margin={{ top: 12, right: compact ? 12 : 120, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="day"
              tickFormatter={(d: string) => dayLabel(d)}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              minTickGap={32}
              tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
            />
            <YAxis allowDecimals={false} width={32} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} />
            <Tooltip cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} content={(p) => <TrendTooltip {...p} series={series} />} />
            {series.map((s) => (
              <Line
                key={s.key}
                type="linear"
                dataKey={s.key}
                name={s.name}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: "var(--card)", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ))}
            {last && !compact && <EndLabels labels={series.map((s) => ({ key: s.key, text: s.name.replace(/^New /, ""), value: last[s.key] }))} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">View as table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Day</th>
                {series.map((s) => <th key={s.key} className="py-1 text-right font-medium">{s.name}</th>)}
                <th className="py-1 text-right font-medium">Won value</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {trend.map((p) => (
                <tr key={p.day} className="border-t">
                  <td className="py-1">{dayLabel(p.day, true)}</td>
                  <td className="py-1 text-right">{p.entities}</td>
                  <td className="py-1 text-right">{p.deals}</td>
                  <td className="py-1 text-right">{p.won ? money.format(p.won) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

type TipProps = { active?: boolean; payload?: ReadonlyArray<{ payload?: unknown }>; label?: unknown };

function TrendTooltip({ active, payload, label, series }: TipProps & { series: { key: string; name: string; color: string }[] }) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload as Point;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-foreground">{dayLabel(String(label), true)}</p>
      {series.map((s) => (
        <p key={s.key} className="flex items-center gap-1.5 text-muted-foreground">
          <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ backgroundColor: s.color }} />
          {s.name} <span className="ml-auto pl-3 tabular-nums text-foreground">{point[s.key as "entities" | "deals"]}</span>
        </p>
      ))}
    </div>
  );
}

const LABEL_GAP = 14;

/**
 * Direct labels at the right end of each line, placed from the real y-scale: centred on their end
 * point, pushed apart to ≥ 14 px (the lower one stays put, the upper one moves up) and kept above
 * the x-axis so they never touch its tick labels, even when both lines end on the same value.
 */
function EndLabels({ labels }: { labels: { key: string; text: string; value: number }[] }) {
  const y = useYAxisScale();
  const plot = usePlotArea();
  if (!y || !plot) return null;
  const floor = plot.y + plot.height - LABEL_GAP / 2;
  const placed = labels
    .map((l) => ({ ...l, y: Math.min(y(l.value) ?? floor, floor) }))
    .sort((a, b) => b.y - a.y); // bottom first
  for (let i = 1; i < placed.length; i++) placed[i].y = Math.min(placed[i].y, placed[i - 1].y - LABEL_GAP);
  return (
    <g aria-hidden>
      {placed.map((l) => (
        <text key={l.key} x={plot.x + plot.width + 8} y={l.y} dominantBaseline="middle" fill="var(--foreground)" fontSize={12}>
          {l.text}
        </text>
      ))}
    </g>
  );
}
