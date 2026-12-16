import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InvoiceDocument } from "@/components/invoices/invoice-document";
import { PrintButton } from "@/components/invoices/print-button";
import { requireTenant } from "@/server/auth/context";
import { InvoiceService } from "@/server/services/invoice.service";

type Props = { params: Promise<{ slug: string; id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, id } = await params;
  const inv = await InvoiceService.detail(await requireTenant(slug), id);
  return { title: inv ? inv.number : "Not found" };
}

/** Printable quote/invoice, outside the workspace shell. Always light, A4-friendly. */
export default async function PrintInvoicePage({ params }: Props) {
  const { slug, id } = await params;
  const ctx = await requireTenant(slug);
  const inv = await InvoiceService.detail(ctx, id);
  if (!inv) notFound();
  const title = inv.kind === "QUOTE" ? ctx.terminology.quote.singular : ctx.terminology.invoice.singular;

  return (
    <div className="min-h-screen bg-white text-neutral-900 print:min-h-0" style={{ colorScheme: "light" }}>
      <div className="mx-auto max-w-3xl p-8 print:p-0">
        <div className="mb-8 flex justify-end gap-2 print:hidden">
          <PrintButton />
        </div>
        <InvoiceDocument inv={inv} workspaceName={ctx.name} title={title} timezone={ctx.timezone} />
      </div>
    </div>
  );
}
