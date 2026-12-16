import { formatMoney } from "@/lib/format";
import { INVOICE_STATUS_LABEL } from "@/lib/invoices";
import type { InvoiceView } from "@/server/services/invoice.service";

const date = (d: string | null) => (d ? new Intl.DateTimeFormat("en", { timeZone: "UTC", dateStyle: "long" }).format(new Date(`${d}T12:00:00Z`)) : "—");

/** The document itself: shared by the print view and the public share page. Always light. */
export function InvoiceDocument({ inv, workspaceName, title, timezone }: { inv: InvoiceView; workspaceName: string; title: string; timezone: string }) {
  const money = (n: number) => formatMoney(n, { currency: inv.currency, timezone }, 2);
  return (
    <article aria-label={`${title} ${inv.number}`} data-invoice-document>
      <header className="flex flex-wrap items-start justify-between gap-6 border-b border-neutral-200 pb-6">
        <div>
          <p className="font-display text-2xl font-semibold">{workspaceName}</p>
        </div>
        <div className="text-right">
          <h1 className="font-display text-3xl font-semibold uppercase tracking-wide">{title}</h1>
          <p className="mt-1 text-sm text-neutral-600">{inv.number}{inv.status !== "SENT" && ` · ${INVOICE_STATUS_LABEL[inv.status]}`}</p>
        </div>
      </header>
      <section className="grid grid-cols-1 gap-6 py-6 text-sm sm:grid-cols-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Bill to</h2>
          <p className="mt-1 font-medium">{inv.entity.name}</p>
          {inv.entity.email && <p className="text-neutral-600">{inv.entity.email}</p>}
          {inv.entity.phone && <p className="text-neutral-600">{inv.entity.phone}</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 sm:text-right">
          <dt className="text-neutral-500">Issued</dt><dd>{date(inv.issuedAt)}</dd>
          <dt className="text-neutral-500">{inv.kind === "QUOTE" ? "Valid until" : "Due"}</dt><dd>{date(inv.dueAt)}</dd>
          {inv.deal && <><dt className="text-neutral-500">Reference</dt><dd>{inv.deal.title}</dd></>}
        </dl>
      </section>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm">
          <thead className="border-y border-neutral-300 text-xs uppercase tracking-wide text-neutral-500">
            <tr>
              <th scope="col" className="py-2 text-left font-medium">Description</th>
              <th scope="col" className="py-2 text-right font-medium">Qty</th>
              <th scope="col" className="py-2 text-right font-medium">Unit price</th>
              <th scope="col" className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 tabular-nums">
            {inv.lineItems.map((l, i) => (
              <tr key={i}>
                <td className="py-2 pr-4">{l.description}</td>
                <td className="py-2 text-right">{l.quantity}</td>
                <td className="py-2 text-right">{money(l.unitPrice)}</td>
                <td className="py-2 text-right">{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-4 grid w-64 max-w-full grid-cols-2 gap-1 border-t border-neutral-300 pt-3 text-sm tabular-nums">
        <dt className="text-neutral-500">Subtotal</dt><dd className="text-right">{money(inv.subtotal)}</dd>
        <dt className="text-neutral-500">Tax ({inv.taxRate}%)</dt><dd className="text-right">{money(inv.tax)}</dd>
        <dt className="font-semibold">Total {inv.currency}</dt><dd className="text-right font-semibold" data-total>{money(inv.total)}</dd>
      </dl>
      {inv.notes && <p className="mt-8 whitespace-pre-wrap border-t border-neutral-200 pt-4 text-sm text-neutral-700">{inv.notes}</p>}
    </article>
  );
}
