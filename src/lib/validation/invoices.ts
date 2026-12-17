import { z } from "zod";
import { isIsoDate } from "@/lib/time";

const decimals = (max: number) => (n: number) => Math.abs(Math.round(n * 10 ** max) - n * 10 ** max) < 1e-6;

/** Accepts a number or a numeric string (form inputs); "" is "missing", not 0. */
const numeric = <T extends z.ZodType<number, string | number>>(missing: string, inner: T) =>
  z.union([z.number(), z.string().trim().min(1, missing)]).pipe(inner);

export const lineItemSchema = z.object({
  description: z.string().trim().min(1, "Describe the item").max(300),
  quantity: numeric("Enter a quantity", z.coerce.number<string | number>({ error: "Enter a quantity" }).gt(0, "Must be more than 0").max(1_000_000).refine(decimals(3), "At most 3 decimals")),
  unitPrice: numeric("Enter a price", z.coerce.number<string | number>({ error: "Enter a price" }).min(0, "Can't be negative").max(1_000_000_000).refine(decimals(2), "At most 2 decimals")),
});

const optionalId = z.union([z.string().min(1).max(40), z.literal("")]).optional();
const isoDate = (msg: string) => z.string().refine(isIsoDate, msg);

/** Dates are calendar dates ("YYYY-MM-DD"), stored at 12:00 UTC like all-day tasks. */
export const invoiceInputSchema = z
  .object({
    kind: z.enum(["INVOICE", "QUOTE"]).default("INVOICE"),
    entityId: z.string().min(1, "Choose a record").max(40),
    dealId: optionalId,
    issuedAt: isoDate("Pick a date"),
    dueAt: z.union([isoDate("Pick a date"), z.literal("")]).optional(),
    taxRate: z.union([z.number(), z.string().trim()]).transform((v) => (v === "" ? 0 : v)).pipe(z.coerce.number<string | number>({ error: "0–100" }).min(0, "0–100").max(100, "0–100").refine(decimals(2), "At most 2 decimals")).default(0),
    lineItems: z.array(lineItemSchema).min(1, "Add at least one line").max(100, "At most 100 lines"),
    notes: z.string().trim().max(2000).optional().or(z.literal("")),
  })
  .refine((v) => !v.dueAt || v.dueAt >= v.issuedAt, { path: ["dueAt"], message: "Must be on or after the issue date" });

export type InvoiceInput = z.input<typeof invoiceInputSchema>;
export type InvoiceParsed = z.output<typeof invoiceInputSchema>;

export const invoiceStatusSchema = z.object({ id: z.string().min(1).max(40), status: z.enum(["SENT", "ACCEPTED", "DECLINED", "PAID", "VOID"]) });

/** "Send by email": `to` defaults to the record's email when left blank. */
export const sendInvoiceSchema = z.object({
  id: z.string().min(1).max(40),
  to: z.string().trim().toLowerCase().email("Enter a valid email").max(254).optional().or(z.literal("")),
  message: z.string().trim().max(2000, "At most 2000 characters").optional().or(z.literal("")),
});
export type SendInvoiceInput = z.input<typeof sendInvoiceSchema>;

/** Client's answer on a quote's public share page. */
export const quoteResponseSchema = z.object({
  decision: z.enum(["accept", "decline"]),
  name: z.string().trim().min(2, "Type your full name").max(80),
  note: z.string().trim().max(1000).optional().default(""),
});
export type QuoteResponseInput = z.input<typeof quoteResponseSchema>;
