import { ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { TrashRowActions } from "@/components/trash/trash-actions";
import { formatDate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { requireTenant } from "@/server/auth/context";
import { TrashService, type TrashItem } from "@/server/services/trash.service";

export const metadata: Metadata = { title: "Trash" };

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ type?: string }> };

/** Trash: soft-deleted records, restorable for 30 days. URL: ?type=entity|deal|booking. */
export default async function TrashPage({ params, searchParams }: Props) {
  const ctx = await requireTenant((await params).slug);
  const base = `/w/${ctx.slug}/trash`;
  if (!can(ctx.role, "records.delete"))
    return (
      <div className="mx-auto grid max-w-md justify-items-center gap-3 py-24 text-center">
        <ShieldAlert className="size-8 text-muted-foreground" aria-hidden />
        <h1 className="font-display text-xl font-semibold">Trash is for managers</h1>
        <p className="text-sm text-muted-foreground">Ask a manager or admin if something was deleted by mistake — they can restore it for 30 days.</p>
      </div>
    );

  const { type } = await searchParams;
  const list = await TrashService.list(ctx, { type });
  const words = ctx.terminology;
  const label = (t: TrashItem["type"], n = 2) => (n === 1 ? words[t].singular : words[t].plural);
  const total = list.counts.entity + list.counts.deal + list.counts.booking;
  const tabs: Array<{ key: TrashItem["type"] | null; text: string; count: number }> = [
    { key: null, text: "All", count: total },
    { key: "entity", text: label("entity"), count: list.counts.entity },
    { key: "deal", text: label("deal"), count: list.counts.deal },
    { key: "booking", text: label("booking"), count: list.counts.booking },
  ];
  const canPurge = can(ctx.role, "trash.purge");
  const when = (iso: string, time = false) => formatDate(iso, { timezone: ctx.timezone }, time);

  return (
    <div className="grid grid-cols-1 gap-6">
      <div>
        <h1 className="text-3xl font-semibold">Trash</h1>
        <p className="text-sm text-muted-foreground">
          Deleted {label("entity").toLowerCase()}, {label("deal").toLowerCase()} and {label("booking").toLowerCase()} stay here for {list.retentionDays} days, then they are deleted for good.
          Restoring a {label("entity", 1).toLowerCase()} also brings back its {label("deal").toLowerCase()}, {label("booking").toLowerCase()} and {words.invoice.plural.toLowerCase()}.
        </p>
      </div>

      <nav aria-label="Filter by type" className="relative flex flex-wrap gap-1.5">
        {tabs.map((t) => {
          const active = (list.type ?? null) === t.key;
          return (
            <Link key={t.text} href={t.key ? `${base}?type=${t.key}` : base} aria-current={active ? "page" : undefined}
              className={cn("rounded-full border px-3 py-1 text-xs", active ? "border-primary bg-primary/10 font-medium" : "text-muted-foreground hover:text-foreground")}>
              {t.text} <span className="tabular-nums">{t.count}</span>
            </Link>
          );
        })}
      </nav>

      {list.items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nothing in the Trash.</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card" data-trash>
          {list.items.map((i) => (
            <li key={`${i.type}:${i.id}`} className="grid grid-cols-1 gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" data-trash-item={i.id}>
              <div className="min-w-0">
                <p className="truncate font-medium">
                  <span className="mr-2 rounded border px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">{label(i.type, 1)}</span>
                  {i.title}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {[i.subtitle, i.startsAt ? when(i.startsAt, true) : null].filter(Boolean).join(" · ")}
                </p>
                <p className="text-xs text-muted-foreground">
                  Deleted {when(i.deletedAt, true)}{i.deletedBy ? ` by ${i.deletedBy}` : ""} · gone for good on {when(i.purgeAt)}
                </p>
                {i.hides && i.hides.deals + i.hides.bookings + i.hides.invoices > 0 && (
                  <p className="text-xs text-muted-foreground">
                    Also hidden with it: {[
                      i.hides.deals && `${i.hides.deals} ${label("deal", i.hides.deals).toLowerCase()}`,
                      i.hides.bookings && `${i.hides.bookings} ${label("booking", i.hides.bookings).toLowerCase()}`,
                      i.hides.invoices && `${i.hides.invoices} ${(i.hides.invoices === 1 ? words.invoice.singular : words.invoice.plural).toLowerCase()} / ${words.quote.plural.toLowerCase()}`,
                    ].filter(Boolean).join(", ")}
                  </p>
                )}
                {i.blockedBy && <p className="text-xs text-amber-600 dark:text-amber-400">{i.blockedBy} is in the Trash too — restore that {label("entity", 1).toLowerCase()} first.</p>}
              </div>
              <TrashRowActions type={i.type} id={i.id} title={i.title} canPurge={canPurge} blocked={Boolean(i.blockedBy)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
