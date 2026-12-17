import { Prisma, type PaymentProvider, type PaymentPurpose, type PaymentStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

const db = (tx?: Tx) => tx ?? prisma;

/** Online payments (docs/02 §6m). Tenant-scoped except the two lookups noted below. */
export const paymentRepository = {
  create(tenantId: string, data: Omit<Prisma.PaymentUncheckedCreateInput, "tenantId">) {
    return prisma.payment.create({ data: { ...data, tenantId } });
  },

  setRef(tenantId: string, id: string, providerRef: string) {
    return prisma.payment.updateMany({ where: { id, tenantId, providerRef: null }, data: { providerRef } });
  },

  /** PENDING → FAILED / EXPIRED (only while still pending). */
  async close(tenantId: string, id: string, status: Extract<PaymentStatus, "FAILED" | "EXPIRED">, note: string | null) {
    return (await prisma.payment.updateMany({ where: { id, tenantId, status: "PENDING" }, data: { status, note } })).count > 0;
  },

  /** PENDING → PAID exactly once; the winner applies the payment's effect in the same transaction. */
  async claimPaid(tx: Tx, tenantId: string, id: string, data: { paidAt: Date; captureRef: string | null; payerEmail: string | null }) {
    return (await tx.payment.updateMany({ where: { id, tenantId, status: { in: ["PENDING", "FAILED", "EXPIRED"] } }, data: { ...data, status: "PAID", note: null } })).count > 0;
  },

  setNote(tx: Tx, tenantId: string, id: string, note: string) {
    return tx.payment.updateMany({ where: { id, tenantId }, data: { note } });
  },

  /**
   * By our own id, from the return URL `/api/payments/return/<id>` (an unguessable cuid we minted).
   * Like the share-token lookup, the tenant comes from the row; callers only ever ask the provider
   * about it, never reveal it.
   */
  findById(id: string) {
    return prisma.payment.findFirst({ where: { id, tenant: { deletedAt: null } } });
  },

  /** By the provider's id, for signed Stripe webhooks. Callers check the tenant against the endpoint. */
  findByRef(provider: PaymentProvider, providerRef: string) {
    return prisma.payment.findFirst({ where: { provider, providerRef } });
  },

  list(tenantId: string, p: { purpose?: PaymentPurpose; invoiceId?: string; limit: number }) {
    return prisma.payment.findMany({
      where: { tenantId, ...(p.purpose ? { purpose: p.purpose } : {}), ...(p.invoiceId ? { invoiceId: p.invoiceId } : {}), NOT: { status: "PENDING", providerRef: null } },
      orderBy: { createdAt: "desc" },
      take: p.limit,
    });
  },

  /** Pending checkouts to re-check with the provider (cron), oldest first. */
  pending(createdAfter: Date, createdBefore: Date, limit: number) {
    return prisma.payment.findMany({
      where: { status: "PENDING", providerRef: { not: null }, createdAt: { gte: createdAfter, lt: createdBefore }, tenant: { deletedAt: null } },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: { id: true },
    });
  },

  /** Pending checkouts nobody finished: give up on them. */
  async expireOlderThan(before: Date) {
    return (await prisma.payment.updateMany({ where: { status: "PENDING", createdAt: { lt: before } }, data: { status: "EXPIRED", note: "Not completed." } })).count;
  },

  /** Workspace + invoice facts the service needs for a payment (tenant-scoped). */
  tenantForPayment(tenantId: string, tx?: Tx) {
    return db(tx).tenant.findFirst({
      where: { id: tenantId, deletedAt: null },
      select: { id: true, name: true, slug: true, nicheKey: true, timezone: true, terminology: true, paymentConfig: true, plan: true, planUntil: true, planTrial: true },
    });
  },

  paymentConfig(tenantId: string) {
    return prisma.tenant.findFirst({ where: { id: tenantId }, select: { paymentConfig: true, currency: true } });
  },

  setPaymentConfig(tx: Tx, tenantId: string, config: Prisma.InputJsonValue | null) {
    return tx.tenant.updateMany({ where: { id: tenantId }, data: { paymentConfig: config ?? Prisma.DbNull } });
  },
};
