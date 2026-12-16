/**
 * Quote/invoice arithmetic, in integer cents so totals never drift (docs/03 §Invoice).
 * Line amount = round(quantity × unitPrice); tax = round(subtotal × rate / 100). Pure, client-safe.
 */
export type LineItem = { description: string; quantity: number; unitPrice: number };

const cents = (n: number) => Math.round(n * 100);

export function lineCents(l: Pick<LineItem, "quantity" | "unitPrice">) {
  // quantity has ≤ 3 decimals, price ≤ 2: scale both to integers before multiplying.
  return Math.round((Math.round(l.quantity * 1000) * cents(l.unitPrice)) / 1000);
}

export function invoiceTotals(lines: Pick<LineItem, "quantity" | "unitPrice">[], taxRate: number) {
  const subtotal = lines.reduce((s, l) => s + lineCents(l), 0);
  const tax = Math.round((subtotal * Math.round(taxRate * 100)) / 10_000);
  return { subtotal: subtotal / 100, tax: tax / 100, total: (subtotal + tax) / 100 };
}

export const INVOICE_PREFIX = { INVOICE: "INV-", QUOTE: "Q-" } as const;
export const FIRST_NUMBER = 1001;

export const INVOICE_STATUS_LABEL = {
  DRAFT: "Draft",
  SENT: "Sent",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
  PAID: "Paid",
  VOID: "Void",
  OVERDUE: "Overdue",
} as const;
export type InvoiceStatusKey = keyof typeof INVOICE_STATUS_LABEL;
export type InvoiceKindKey = keyof typeof INVOICE_PREFIX;

/** Status moves a user can make. OVERDUE is set by the daily cron, never by hand. */
export const INVOICE_TRANSITIONS: Record<InvoiceKindKey, Partial<Record<InvoiceStatusKey, InvoiceStatusKey[]>>> = {
  INVOICE: { DRAFT: ["SENT", "VOID"], SENT: ["PAID", "VOID"], OVERDUE: ["PAID", "VOID"] },
  QUOTE: { DRAFT: ["SENT", "VOID"], SENT: ["ACCEPTED", "DECLINED", "VOID"], DECLINED: ["SENT", "VOID"] },
};

/** Statuses from which the client can accept or decline a quote on its share page. */
export const QUOTE_RESPONDABLE: readonly InvoiceStatusKey[] = ["DRAFT", "SENT"];

export const canMove = (kind: InvoiceKindKey, from: InvoiceStatusKey, to: InvoiceStatusKey) =>
  INVOICE_TRANSITIONS[kind][from]?.includes(to) ?? false;
