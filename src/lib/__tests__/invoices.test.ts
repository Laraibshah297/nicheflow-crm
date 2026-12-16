import { describe, expect, it } from "vitest";
import { canMove, invoiceTotals, lineCents } from "@/lib/invoices";
import { invoiceInputSchema } from "@/lib/validation/invoices";

describe("invoice totals", () => {
  it("adds in cents without float drift", () => {
    expect(invoiceTotals([{ quantity: 3, unitPrice: 0.1 }, { quantity: 1, unitPrice: 0.2 }], 0)).toEqual({ subtotal: 0.5, tax: 0, total: 0.5 });
    expect(lineCents({ quantity: 1.5, unitPrice: 19.99 })).toBe(2999); // 29.985 → 29.99
    expect(invoiceTotals([{ quantity: 2, unitPrice: 1234.56 }], 17)).toEqual({ subtotal: 2469.12, tax: 419.75, total: 2888.87 });
  });

  it("allows only the documented status moves", () => {
    expect(canMove("INVOICE", "SENT", "PAID")).toBe(true);
    expect(canMove("INVOICE", "OVERDUE", "PAID")).toBe(true);
    expect(canMove("INVOICE", "DRAFT", "PAID")).toBe(false);
    expect(canMove("QUOTE", "SENT", "PAID")).toBe(false);
    expect(canMove("QUOTE", "SENT", "ACCEPTED")).toBe(true);
    expect(canMove("INVOICE", "PAID", "VOID")).toBe(false);
  });

  it("validates lines, decimals and date order", () => {
    const base = { entityId: "e1", issuedAt: "2027-01-10", lineItems: [{ description: "Crown", quantity: "1", unitPrice: "450.00" }] };
    expect(invoiceInputSchema.safeParse(base).success).toBe(true);
    expect(invoiceInputSchema.safeParse({ ...base, lineItems: [] }).success).toBe(false);
    expect(invoiceInputSchema.safeParse({ ...base, lineItems: [{ description: "x", quantity: 1, unitPrice: 1.005 }] }).success).toBe(false);
    expect(invoiceInputSchema.safeParse({ ...base, dueAt: "2027-01-01" }).success).toBe(false);
  });
});
