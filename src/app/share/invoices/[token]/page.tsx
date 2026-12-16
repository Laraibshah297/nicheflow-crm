import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { InvoiceDocument } from "@/components/invoices/invoice-document";
import { PrintButton } from "@/components/invoices/print-button";
import { QuoteResponse } from "@/components/invoices/quote-response";
import { formatDate } from "@/lib/format";
import { InvoiceService } from "@/server/services/invoice.service";

type Props = { params: Promise<{ token: string }> };

const load = cache((token: string) => InvoiceService.publicView(token));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = await load((await params).token);
  return {
    title: doc ? `${doc.title} ${doc.invoice.number} · ${doc.workspace.name}` : "Not found",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export const dynamic = "force-dynamic";

/**
 * Public, unauthenticated view of one quote/invoice (docs/02 §6c). The 256-bit token in the URL is
 * the only credential; nothing else in the workspace is reachable from here.
 */
export default async function SharedInvoicePage({ params }: Props) {
  const { token } = await params;
  const doc = await load(token);
  if (!doc) notFound();
  const { invoice: inv } = doc;
  const zone = doc.workspace.timezone;
  const lower = doc.title.toLowerCase();
  // "Valid until" is a calendar date: format it in UTC so it never shifts a day.
  const calendar = (iso: string | null) => (iso ? formatDate(`${iso}T00:00:00Z`, { timezone: "UTC" }) : null);

  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900 print:bg-white" style={{ colorScheme: "light" }}>
      <div className="mx-auto max-w-3xl px-4 py-8 print:p-0">
        {inv.status === "VOID" && (
          <p role="status" className="mb-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 print:hidden">
            This {doc.title.toLowerCase()} was voided and is no longer valid.
          </p>
        )}
        {(inv.status === "ACCEPTED" || inv.status === "DECLINED") && (
          <p
            role="status"
            className={`mb-4 rounded-md border px-4 py-3 text-sm print:hidden ${inv.status === "ACCEPTED" ? "border-lime-300 bg-lime-50 text-lime-900" : "border-neutral-300 bg-white text-neutral-700"}`}
            data-quote-status={inv.status}
          >
            {inv.status === "ACCEPTED" ? `Accepted — thank you. ${doc.workspace.name} will be in touch.` : `You declined this ${lower}.`}
            {inv.response && <span className="block text-xs opacity-80">By {inv.response.name} · {formatDate(inv.response.at, { timezone: zone }, true)}</span>}
          </p>
        )}
        {doc.expired && (
          <p role="status" className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden">
            This {lower} expired on {calendar(inv.dueAt) ?? "its valid-until date"}. Ask {doc.workspace.name} for an updated one.
          </p>
        )}
        {inv.status === "PAID" && (
          <p role="status" className="mb-4 rounded-md border border-lime-300 bg-lime-50 px-4 py-3 text-sm text-lime-900 print:hidden">Paid — thank you.</p>
        )}
        {doc.canRespond && <QuoteResponse token={token} title={doc.title} validUntil={calendar(inv.dueAt)} />}
        <div className="mb-4 flex justify-end print:hidden">
          <PrintButton />
        </div>
        <div className="rounded-xl bg-white p-6 shadow-sm sm:p-10 print:p-0 print:shadow-none">
          <InvoiceDocument inv={inv} workspaceName={doc.workspace.name} title={doc.title} timezone={doc.workspace.timezone} />
        </div>
        <p className="mt-6 text-center text-xs text-neutral-500 print:hidden">Sent with NicheFlow</p>
      </div>
    </div>
  );
}
