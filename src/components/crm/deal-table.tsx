import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatFieldValue, formatMoney, type FormatOptions } from "@/lib/format";
import type { Translator } from "@/lib/terminology";
import type { DealService } from "@/server/services/deal.service";
import type { WorkspaceField } from "@/server/services/workspace.service";

type DealPageItem = Awaited<ReturnType<typeof DealService.page>>["items"][number];

const STATUS_CLASS: Record<string, string> = {
  WON: "border-primary/40 text-primary",
  LOST: "border-destructive/40 text-destructive",
  OPEN: "text-muted-foreground",
};

/** Server-rendered deals list (pipeline "List" view). Columns: core + up to 2 `showOnCard` DEAL fields. */
export function DealTable({ items, columns, t, fmt, hrefFor }: {
  items: DealPageItem[];
  columns: WorkspaceField[];
  t: Translator;
  fmt: FormatOptions;
  hrefFor: (id: string) => string;
}) {
  const cols = columns.slice(0, 2);
  return (
    <div className="relative overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <caption className="sr-only">{t("deal.plural")}</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("deal.singular")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">Stage</th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">Value</th>
            {cols.map((c) => <th key={c.key} scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">{c.label}</th>)}
            <th scope="col" className="hidden px-4 py-2.5 font-medium md:table-cell">Owner</th>
            <th scope="col" className="hidden px-4 py-2.5 font-medium xl:table-cell">Expected close</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((d) => (
            <tr key={d.id} data-deal={d.id} className="relative transition-colors hover:bg-secondary/50">
              <td className="px-4 py-3">
                <Link href={hrefFor(d.id)} scroll={false} className="font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
                  {d.title}
                </Link>
                <div className="text-xs text-muted-foreground">{d.entity.name}</div>
              </td>
              <td className="px-4 py-3">
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: d.stage.color ?? "var(--muted-foreground)" }} />
                  {d.stage.name}
                  {d.status !== "OPEN" && <Badge variant="outline" className={STATUS_CLASS[d.status]}>{d.status === "WON" ? "Won" : "Lost"}</Badge>}
                </span>
              </td>
              <td className="px-4 py-3 text-right tabular-nums">{formatMoney(d.value, fmt)}</td>
              {cols.map((c) => (
                <td key={c.key} className="hidden max-w-48 truncate px-4 py-3 lg:table-cell">{formatFieldValue(c.type, d.customData[c.key], fmt)}</td>
              ))}
              <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{d.owner?.name ?? "—"}</td>
              <td className="hidden px-4 py-3 text-muted-foreground xl:table-cell">{d.expectedCloseAt ? formatDate(`${d.expectedCloseAt}T12:00:00Z`, { timezone: "UTC" }) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
