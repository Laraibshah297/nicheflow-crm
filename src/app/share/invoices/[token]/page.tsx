import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { InvoiceDocument } from "@/components/invoices/invoice-document";
import { InvoicePay } from "@/components/invoices/invoice-pay";
import { PrintButton } from "@/components/invoices/print-button";
import { QuoteResponse } from "@/components/invoices/quote-response";
import { formatDate, formatMoney } from "@/lib/format";
import { isPaymentResult, type PaymentResult } from "@/lib/payments";
import { InvoiceService } from "@/server/services/invoice.service";

type Props = { params: Promise<{ token: string }>; searchParams?: Promise<{ payment?: string }> };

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
const RESULT_TEXT: Record<Exclude<PaymentResult, "paid">, { tone: string; text: string }> = {
  pending: { tone: "border-amber-300 bg-amber-50 text-amber-900", text: "We're confirming your payment with the provider. This page will show Paid as soon as it's through; you don't need to pay again." },
  cancelled: { tone: "border-neutral-300 bg-white text-neutral-700", text: "Payment cancelled. Nothing was charged; you can try again below." },
  failed: { tone: "border-red-300 bg-red-50 text-red-800", text: "The payment didn't go through. Nothing was charged; you can try again below." },
};

export default async function SharedInvoicePage({ params, searchParams }: Props) {
  const { token } = await params;
  const doc = await load(token);
  if (!doc) notFound();
  const rawResult = (await searchParams)?.payment;
  const result = isPaymentResult(rawResult) && rawResult !== "paid" && doc.invoice.status !== "PAID" ? RESULT_TEXT[rawResult] : null;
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
          <p role="status" className="mb-4 rounded-md border border-lime-300 bg-lime-50 px-4 py-3 text-sm text-lime-900 print:hidden" data-invoice-paid>
            Paid — thank you.{inv.paidAt && <span className="block text-xs opacity-80">{formatDate(inv.paidAt, { timezone: zone }, true)}</span>}
          </p>
        )}
        {result && (
          <p role="status" className={`mb-4 rounded-md border px-4 py-3 text-sm print:hidden ${result.tone}`} data-payment-result={rawResult}>{result.text}</p>
        )}
        {doc.payWith.length > 0 && (
          <InvoicePay
            token={token}
            providers={doc.payWith}
            title={doc.title}
            workspace={doc.workspace.name}
            amount={formatMoney(inv.total, { currency: inv.currency, timezone: zone }, 2)}
          />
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
