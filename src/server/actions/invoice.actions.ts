"use server";

import { assertEmailVerified } from "@/server/services/account.service";
import type { InvoiceInput, SendInvoiceInput } from "@/lib/validation/invoices";
import { InvoiceService } from "@/server/services/invoice.service";
import { recordAction } from "./_records";

export async function createInvoiceAction(slug: string, input: InvoiceInput) {
  return recordAction(slug, async (ctx) => ({ id: (await InvoiceService.create(ctx, input)).id }));
}

export async function updateInvoiceAction(slug: string, id: string, input: InvoiceInput) {
  return recordAction(slug, async (ctx) => ({ id: (await InvoiceService.update(ctx, String(id), input)).id }));
}

export async function setInvoiceStatusAction(slug: string, id: string, status: string) {
  return recordAction(slug, async (ctx) => ({ status: (await InvoiceService.setStatus(ctx, { id: String(id), status: String(status) })).status }));
}

export async function convertQuoteAction(slug: string, id: string) {
  return recordAction(slug, async (ctx) => ({ id: (await InvoiceService.convert(ctx, String(id))).id }));
}

export async function deleteInvoiceAction(slug: string, id: string) {
  return recordAction(slug, async (ctx) => {
    await InvoiceService.remove(ctx, String(id));
    return null;
  });
}

/** Email the document with its share link; a draft becomes Sent. */
export async function sendInvoiceAction(slug: string, input: SendInvoiceInput) {
  return recordAction(slug, async (ctx) => {
    await assertEmailVerified(ctx.userId);
    const r = await InvoiceService.send(ctx, input);
    return { status: r.status, to: r.to };
  });
}

/** Copyable public link for the document (created on first use). */
export async function invoiceShareLinkAction(slug: string, id: string) {
  return recordAction(slug, (ctx) => InvoiceService.shareLink(ctx, String(id)));
}
