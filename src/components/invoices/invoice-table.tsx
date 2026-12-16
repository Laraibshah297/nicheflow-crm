import Link from "next/link";
import { formatMoney } from "@/lib/format";
import type { InvoiceView } from "@/server/services/invoice.service";
import { InvoiceStatusBadge } from "./invoice-drawer";

const date = (d: string | null) => (d ? new Intl.DateTimeFormat("en", { timeZone: "UTC", dateStyle: "medium" }).format(new Date(`${d}T12:00:00Z`)) : "—");

/** Server-rendered list; rows open the drawer via ?open=. */
export function InvoiceTable({ items, hrefFor, entityLabel, caption, kind, timezone, empty }: {
  items: InvoiceView[]; hrefFor: (id: string) => string; entityLabel: string; caption: string; kind: "INVOICE" | "QUOTE"; timezone: string; empty: React.ReactNode;
}) {
  if (!items.length) return <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{empty}</div>;
  return (
    <div className="relative overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[40rem] text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-secondary/50 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium">Number</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">{entityLabel}</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">Issued</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">{kind === "QUOTE" ? "Valid until" : "Due"}</th>
            <th scope="col" className="px-3 py-2 text-left font-medium">Status</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((i) => (
            <tr key={i.id} className="hover:bg-secondary/40" data-invoice={i.number}>
              <td className="px-3 py-2 font-medium"><Link href={hrefFor(i.id)} scroll={false} className="underline-offset-4 hover:underline">{i.number}</Link></td>
              <td className="max-w-56 truncate px-3 py-2">{i.entity.name}</td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">{date(i.issuedAt)}</td>
              <td className={`px-3 py-2 tabular-nums ${i.status === "OVERDUE" ? "text-destructive" : "text-muted-foreground"}`}>{date(i.dueAt)}</td>
              <td className="px-3 py-2"><InvoiceStatusBadge status={i.status} /></td>
              <td className="px-3 py-2 text-right tabular-nums">{formatMoney(i.total, { currency: i.currency, timezone }, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
