import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { InvoiceDocument } from "@/components/invoices/invoice-document";
import { PrintButton } from "@/components/invoices/print-button";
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
  const doc = await load((await params).token);
  if (!doc) notFound();
  const { invoice: inv } = doc;

  return (
    <div className="min-h-screen bg-neutral-100 text-neutral-900 print:bg-white" style={{ colorScheme: "light" }}>
      <div className="mx-auto max-w-3xl px-4 py-8 print:p-0">
        {inv.status === "VOID" && (
          <p role="status" className="mb-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 print:hidden">
            This {doc.title.toLowerCase()} was voided and is no longer valid.
          </p>
        )}
        {inv.status === "PAID" && (
          <p role="status" className="mb-4 rounded-md border border-lime-300 bg-lime-50 px-4 py-3 text-sm text-lime-900 print:hidden">Paid — thank you.</p>
        )}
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
