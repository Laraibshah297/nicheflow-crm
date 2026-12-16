import { Building2, User } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { dueStatus, formatDate, formatFieldValue, type FormatOptions } from "@/lib/format";
import type { Translator } from "@/lib/terminology";
import { cn } from "@/lib/utils";
import type { EntityListItem } from "@/server/services/entity.service";
import type { WorkspaceField } from "@/server/services/workspace.service";

/** Server-rendered list. Columns: core info + the niche's `showOnCard` fields (max 3). */
export function EntityTable({
  items,
  columns,
  t,
  fmt,
  hrefFor,
}: {
  items: EntityListItem[];
  columns: WorkspaceField[];
  t: Translator;
  fmt: FormatOptions;
  hrefFor: (id: string) => string;
}) {
  const cols = columns.slice(0, 3);
  return (
    <div className="relative overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("entity.singular")}</th>
            {cols.map((c) => <th key={c.key} scope="col" className="px-4 py-2.5 font-medium">{c.label}</th>)}
            <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">Contact</th>
            <th scope="col" className="px-4 py-2.5 text-right font-medium">Open {t("deal.plural", { case: "lower" })}</th>
            <th scope="col" className="hidden px-4 py-2.5 font-medium md:table-cell">Owner</th>
            <th scope="col" className="hidden px-4 py-2.5 font-medium xl:table-cell">Added</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((e) => (
            <tr key={e.id} className="relative transition-colors hover:bg-secondary/50">
              <td className="px-4 py-3">
                <Link href={hrefFor(e.id)} scroll={false} className="flex items-center gap-2 font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
                  {e.kind === "ORGANIZATION" ? <Building2 className="size-4 text-muted-foreground" aria-hidden /> : <User className="size-4 text-muted-foreground" aria-hidden />}
                  {e.name}
                </Link>
                {e.tags.length > 0 && (
                  <div className="mt-1 flex gap-1">{e.tags.slice(0, 3).map((tag) => <Badge key={tag} variant="secondary" className="text-[10px]">{tag}</Badge>)}</div>
                )}
              </td>
              {cols.map((c) => {
                const v = e.customData[c.key];
                const due = c.type === "date" ? dueStatus(v) : null;
                return (
                  <td key={c.key} className={cn("max-w-56 truncate px-4 py-3", due === "overdue" && "text-destructive", due === "soon" && "text-amber-500")}>
                    {formatFieldValue(c.type, v, fmt)}
                  </td>
                );
              })}
              <td className="hidden px-4 py-3 text-muted-foreground lg:table-cell">{e.phone ?? e.email ?? "—"}</td>
              <td className="px-4 py-3 text-right tabular-nums">{e.openDeals}</td>
              <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{e.owner ?? "—"}</td>
              <td className="hidden px-4 py-3 text-muted-foreground xl:table-cell">{formatDate(e.createdAt, fmt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
