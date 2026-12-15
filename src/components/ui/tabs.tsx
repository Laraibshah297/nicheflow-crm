"use client";

import { useId, useRef } from "react";
import { cn } from "@/lib/utils";

export type TabItem<K extends string> = { key: K; label: React.ReactNode; count?: number };

/** WAI-ARIA tabs (arrow-key navigation). Controlled. */
export function Tabs<K extends string>({ tabs, value, onChange }: { tabs: TabItem<K>[]; value: K; onChange: (k: K) => void }) {
  const id = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    const n = (i + d + tabs.length) % tabs.length;
    refs.current[n]?.focus();
    onChange(tabs[n].key);
  };
  return (
    <div role="tablist" className="flex gap-1 border-b px-5">
      {tabs.map((t, i) => (
        <button
          key={t.key}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          id={`${id}-${t.key}`}
          aria-selected={value === t.key}
          tabIndex={value === t.key ? 0 : -1}
          onClick={() => onChange(t.key)}
          onKeyDown={(e) => onKey(e, i)}
          className={cn(
            "-mb-px border-b-2 px-3 py-2.5 text-sm transition-colors",
            value === t.key ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 rounded bg-secondary px-1.5 text-xs tabular-nums">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
