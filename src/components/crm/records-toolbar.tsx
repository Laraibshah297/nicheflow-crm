"use client";

import { Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import type { FieldTarget } from "@/types/blueprint";

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const DATE_RANGES = {
  overdue: () => ({ gte: null, lte: iso(new Date(Date.now() - DAY)) }),
  next7: () => ({ gte: iso(new Date()), lte: iso(new Date(Date.now() + 7 * DAY)) }),
  next30: () => ({ gte: iso(new Date()), lte: iso(new Date(Date.now() + 30 * DAY)) }),
} as const;

/**
 * Search + custom-field filters, all reflected in the URL (shareable, server-rendered results).
 * Filter controls are generated from the tenant's `filterable` field definitions.
 */
export function RecordsToolbar({
  target,
  tags = [],
  term = "entity",
  searchHint = "name, email or phone",
}: {
  target: FieldTarget;
  tags?: string[];
  /** Whose terminology labels the search box and add button. */
  term?: "entity" | "deal";
  searchHint?: string;
}) {
  const { t, fieldsFor } = useNiche();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState(params.get("q") ?? "");
  const filterable = fieldsFor(target).filter((f) => f.filterable);

  const apply = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    p.delete("cursor");
    p.delete("open");
    startTransition(() => router.replace(p.size ? `${pathname}?${p}` : pathname, { scroll: false }));
  };

  // Debounced search
  useEffect(() => {
    if ((params.get("q") ?? "") === q) return;
    const h = setTimeout(() => apply({ q: q.trim() || null }), 300);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const activeCount = [...params.keys()].filter((k) => k.startsWith("f.") || k === "owner" || k === "tag").length;
  const dateRangeValue = (key: string) => {
    const gte = params.get(`f.${key}.gte`);
    const lte = params.get(`f.${key}.lte`);
    for (const [name, fn] of Object.entries(DATE_RANGES)) {
      const r = fn();
      if (r.gte === gte && r.lte === lte) return name;
    }
    return gte || lte ? "custom" : "";
  };

  return (
    <div className={cn("grid gap-3", pending && "opacity-70 transition-opacity")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`Search ${t(`${term}.plural`, { case: "lower" })} by ${searchHint}`}
            aria-label={`Search ${t(`${term}.plural`, { case: "lower" })}`}
            className="pl-9"
          />
        </div>
        <Button
          variant={params.get("owner") === "me" ? "secondary" : "outline"}
          aria-pressed={params.get("owner") === "me"}
          onClick={() => apply({ owner: params.get("owner") === "me" ? null : "me" })}
        >
          Mine
        </Button>
        <Button asChild>
          <Link href={`${pathname}?${new URLSearchParams({ ...Object.fromEntries(params), new: "1" })}`} scroll={false}>
            <Plus /> {t.action("add", term)}
          </Link>
        </Button>
      </div>

      {(filterable.length > 0 || tags.length > 0) && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
          {tags.length > 0 && (
            <NativeSelect aria-label="Tag" value={params.get("tag") ?? ""} onChange={(e) => apply({ tag: e.target.value || null })} className="h-8 w-auto text-xs">
              <option value="">Tag: any</option>
              {tags.map((tag) => <option key={tag} value={tag}>#{tag}</option>)}
            </NativeSelect>
          )}
          {filterable.map((f) => {
            const k = `f.${f.key}`;
            if (f.type === "select" || f.type === "multiselect" || f.type === "boolean") {
              const opts = f.type === "boolean" ? [["true", "Yes"], ["false", "No"]] : f.options.map((o) => [o, o]);
              return (
                <NativeSelect key={f.key} aria-label={f.label} value={params.get(k) ?? ""} onChange={(e) => apply({ [k]: e.target.value || null })} className={cn("h-8 w-auto text-xs", params.get(k) && "border-primary")}>
                  <option value="">{f.label}: any</option>
                  {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </NativeSelect>
              );
            }
            if (f.type === "date" || f.type === "datetime") {
              const v = dateRangeValue(f.key);
              return (
                <NativeSelect
                  key={f.key}
                  aria-label={f.label}
                  value={v}
                  onChange={(e) => {
                    const name = e.target.value as keyof typeof DATE_RANGES | "";
                    const r = name ? DATE_RANGES[name]() : { gte: null, lte: null };
                    apply({ [`${k}.gte`]: r.gte, [`${k}.lte`]: r.lte });
                  }}
                  className={cn("h-8 w-auto text-xs", v && "border-primary")}
                >
                  <option value="">{f.label}: any</option>
                  <option value="overdue">{f.label}: overdue</option>
                  <option value="next7">{f.label}: next 7 days</option>
                  <option value="next30">{f.label}: next 30 days</option>
                  {v === "custom" && <option value="custom">{f.label}: custom range</option>}
                </NativeSelect>
              );
            }
            if (f.type === "number" || f.type === "currency") {
              return (
                <Input key={f.key} type="number" aria-label={`${f.label} at least`} placeholder={`${f.label} ≥`} defaultValue={params.get(`${k}.gte`) ?? ""} onBlur={(e) => apply({ [`${k}.gte`]: e.target.value || null })} className="h-8 w-36 text-xs" />
              );
            }
            return (
              <Input key={f.key} aria-label={f.label} placeholder={`${f.label} contains`} defaultValue={params.get(k) ?? ""} onBlur={(e) => apply({ [k]: e.target.value.trim() || null })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className="h-8 w-52 text-xs" />
            );
          })}
          {activeCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => apply(Object.fromEntries([...params.keys()].filter((k) => k.startsWith("f.") || k === "owner" || k === "tag").map((k) => [k, null])))}
            >
              <X /> Clear filters ({activeCount})
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
