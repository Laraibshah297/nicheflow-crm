"use client";

import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useNiche } from "@/components/providers/niche-provider";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";

/** Week navigation + resource / "only mine" filters. Everything lives in the URL. */
export function BookingsToolbar({ prevWeek, nextWeek, label, isThisWeek }: { prevWeek: string; nextWeek: string; label: string; isThisWeek: boolean }) {
  const { t, config } = useNiche();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const k of ["open", "new", "entity", "date", "time"]) p.delete(k);
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    return p.size ? `${pathname}?${p}` : pathname;
  };
  const resource = params.get("resource") ?? "";
  const mine = params.get("assignee") === "me";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1">
        <Button asChild variant="outline" size="icon" aria-label="Previous week"><Link href={href({ week: prevWeek })} scroll={false}><ChevronLeft /></Link></Button>
        <Button asChild variant="outline" size="sm" disabled={isThisWeek}><Link href={href({ week: null })} scroll={false}>Today</Link></Button>
        <Button asChild variant="outline" size="icon" aria-label="Next week"><Link href={href({ week: nextWeek })} scroll={false}><ChevronRight /></Link></Button>
      </div>
      <h2 className="mr-auto px-1 font-medium" aria-live="polite">{label}</h2>
      {config.bookingResources.length > 0 && (
        <NativeSelect aria-label="Resource" className="h-9 w-auto" value={resource} onChange={(e) => router.push(href({ resource: e.target.value || null }), { scroll: false })}>
          <option value="">All resources</option>
          {config.bookingResources.map((r) => <option key={r}>{r}</option>)}
        </NativeSelect>
      )}
      <label className="flex h-9 items-center gap-2 rounded-md border px-3 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={mine} onChange={(e) => router.push(href({ assignee: e.target.checked ? "me" : null }), { scroll: false })} />
        Only mine
      </label>
      <Button asChild><Link href={href({ new: "1" })} scroll={false}><Plus /> {t.action("new", "booking")}</Link></Button>
    </div>
  );
}
