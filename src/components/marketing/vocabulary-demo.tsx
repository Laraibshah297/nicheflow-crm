"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

export type DemoNiche = {
  key: string;
  name: string;
  icon: React.ReactNode;
  entity: { singular: string; plural: string };
  deal: { singular: string; plural: string };
  booking: string;
  stages: string[];
  fields: string[];
};

const PEOPLE = ["Ayesha Khan", "Daniel Ortiz", "Mei Tanaka", "Omar Farouk", "Grace Miller", "Ravi Patel", "Lena Fischer"];
const AMOUNTS = [1200, 480, 3200, 860, 2150, 640, 1750];

/** The landing page's "same CRM, your words" switcher: pick an industry, the board relabels itself. */
export function VocabularyDemo({ niches }: { niches: DemoNiche[] }) {
  const [active, setActive] = useState(niches[0]?.key);
  const n = niches.find((x) => x.key === active) ?? niches[0];
  if (!n) return null;
  let i = 0;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_1fr]" data-vocab-demo>
      <div role="tablist" aria-label="Industry" aria-orientation="vertical" className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
        {niches.map((x) => (
          <button
            key={x.key}
            role="tab"
            type="button"
            aria-selected={x.key === n.key}
            aria-controls="vocab-panel"
            onClick={() => setActive(x.key)}
            data-vocab-tab={x.key}
            className={cn(
              "flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors",
              x.key === n.key ? "border-primary/60 bg-accent text-accent-foreground" : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            <span aria-hidden className="[&_svg]:size-4">{x.icon}</span>
            {x.name}
          </button>
        ))}
      </div>

      <div id="vocab-panel" role="tabpanel" aria-live="polite" className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-2xl shadow-black/20 sm:p-5">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-display text-lg font-semibold" data-vocab-title>
            {n.deal.plural}
          </p>
          <p className="text-xs text-muted-foreground">
            {n.entity.plural} · {n.deal.plural} · {n.booking}
          </p>
        </div>
        <div className="relative overflow-x-auto">
          <div className="grid min-w-[640px] grid-cols-4 gap-3">
            {n.stages.slice(0, 4).map((stage, col) => (
              <div key={stage} className="rounded-xl bg-muted/60 p-2.5">
                <p className="mb-2 truncate px-1 text-xs font-medium text-muted-foreground">{stage}</p>
                <div className="space-y-2">
                  {Array.from({ length: col === 0 ? 2 : col === 3 ? 1 : 2 - (col % 2) }, () => {
                    const k = i++;
                    return (
                      <div key={k} className="rounded-lg border border-border bg-background p-2.5">
                        <p className="truncate text-sm font-medium">{PEOPLE[k % PEOPLE.length]}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {n.deal.singular} · ${AMOUNTS[k % AMOUNTS.length].toLocaleString("en-US")}
                        </p>
                        {n.fields[k % Math.max(1, n.fields.length)] && (
                          <span className="mt-2 inline-block max-w-full truncate rounded bg-accent px-1.5 py-0.5 text-[11px] text-accent-foreground">
                            {n.fields[k % n.fields.length]}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          Each {n.entity.singular.toLowerCase()} keeps the fields your trade needs:{" "}
          <span className="text-foreground">{n.fields.slice(0, 4).join(", ")}</span>.
        </p>
      </div>
    </div>
  );
}
