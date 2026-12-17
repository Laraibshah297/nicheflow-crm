import { Prisma, type InvoiceKind, type InvoiceStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

const include = {
  entity: { select: { id: true, name: true, email: true, phone: true, ownerId: true } },
  deal: { select: { id: true, title: true, pipeline: { select: { key: true } } } },
} as const;

export type InvoiceRow = Prisma.InvoiceGetPayload<{ include: typeof include }>;

const ts = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

export type InvoiceListParams = {
  kind?: InvoiceKind;
  statuses?: InvoiceStatus[];
  entityId?: string;
  dealId?: string;
  /** staff visibility: only documents on records owned by this member */
  scope?: string;
  cursor?: string;
  limit: number;
};

const listWhere = (tenantId: string, p: Omit<InvoiceListParams, "cursor" | "limit">): Prisma.InvoiceWhereInput => ({
  tenantId,
  entity: { deletedAt: null, ...(p.scope ? { ownerId: p.scope } : {}) },
  ...(p.kind ? { kind: p.kind } : {}),
  ...(p.statuses?.length ? { status: { in: p.statuses } } : {}),
  ...(p.entityId ? { entityId: p.entityId } : {}),
  ...(p.dealId ? { dealId: p.dealId } : {}),
});

export const invoiceRepository = {
  list(tenantId: string, p: InvoiceListParams) {
    return prisma.invoice.findMany({
      where: listWhere(tenantId, p),
      include,
      orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
      take: p.limit,
      ...(p.cursor ? { cursor: { id: p.cursor }, skip: 1 } : {}),
    });
  },

  /** Count + sum per status for the list header. */
  summary(tenantId: string, p: Omit<InvoiceListParams, "cursor" | "limit" | "statuses">) {
    return prisma.invoice.groupBy({ by: ["status"], where: listWhere(tenantId, p), _count: { _all: true }, _sum: { total: true } });
  },

  findById(tenantId: string, id: string, db: Tx | typeof prisma = prisma, scope?: string) {
    return db.invoice.findFirst({ where: { id, tenantId, entity: { deletedAt: null, ...(scope ? { ownerId: scope } : {}) } }, include });
  },

  /** The invoice converted from a quote, if any. */
  fromQuote(tenantId: string, quoteId: string, db: Tx | typeof prisma = prisma) {
    return db.invoice.findFirst({ where: { tenantId, sourceQuoteId: quoteId }, select: { id: true, number: true, status: true } });
  },

  /** Serialise numbering per tenant + kind for the rest of the transaction. */
  async lock(tx: Tx, tenantId: string, kind: InvoiceKind) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice:${tenantId}:${kind}`}))`;
  },

  /** Highest trailing number used so far for this kind (any prefix), or null. Call under `lock`. */
  async maxNumber(tx: Tx, tenantId: string, kind: InvoiceKind) {
    const rows = await tx.$queryRaw<Array<{ max: bigint | null }>>`
      SELECT max((regexp_match(number, '(\\d+)$'))[1]::bigint) AS max
      FROM invoices WHERE "tenantId" = ${tenantId} AND kind::text = ${kind}`;
    return rows[0]?.max == null ? null : Number(rows[0].max);
  },

  async currency(tx: Tx, tenantId: string) {
    const t = await tx.tenant.findFirstOrThrow({ where: { id: tenantId }, select: { currency: true } });
    return t.currency;
  },

  create(tx: Tx, tenantId: string, data: Omit<Prisma.InvoiceUncheckedCreateInput, "tenantId">) {
    return tx.invoice.create({ data: { ...data, tenantId }, include });
  },

  /** Conditional update: `expect` guards the status the caller read (no lost updates). */
  async update(tx: Tx, tenantId: string, id: string, data: Prisma.InvoiceUncheckedUpdateManyInput, expect?: InvoiceStatus) {
    const res = await tx.invoice.updateMany({ where: { id, tenantId, ...(expect ? { status: expect } : {}) }, data });
    return res.count ? tx.invoice.findFirst({ where: { id, tenantId }, include }) : null;
  },

  /** Attach a share token once (no-op if another request already set one). */
  async setShareToken(tx: Tx, tenantId: string, id: string, hash: string, enc: string) {
    return (await tx.invoice.updateMany({ where: { id, tenantId, shareTokenHash: null }, data: { shareTokenHash: hash, shareTokenEnc: enc } })).count > 0;
  },

  /** Replace an unreadable token (encryption key rotated). */
  replaceShareToken(tx: Tx, tenantId: string, id: string, hash: string, enc: string) {
    return tx.invoice.updateMany({ where: { id, tenantId }, data: { shareTokenHash: hash, shareTokenEnc: enc } });
  },

  /**
   * Public share page: look up by token hash (unique, 256-bit token). Hidden once the workspace or
   * the record is deleted. The only invoice query without a caller-supplied tenantId — the token is
   * the capability, and the tenant comes from the row.
   */
  findByShareHash(hash: string) {
    return prisma.invoice.findFirst({
      where: { shareTokenHash: hash, tenant: { deletedAt: null }, entity: { deletedAt: null } },
      include: { ...include, tenant: { select: { id: true, name: true, slug: true, nicheKey: true, timezone: true, terminology: true, paymentConfig: true } } },
    });
  },

  /** Client's accept/decline; only from the given statuses, so two answers can't both win. */
  async respond(tx: Tx, tenantId: string, id: string, from: InvoiceStatus[], data: Prisma.InvoiceUncheckedUpdateManyInput) {
    const res = await tx.invoice.updateMany({ where: { id, tenantId, kind: "QUOTE", status: { in: from } }, data });
    return res.count ? tx.invoice.findFirst({ where: { id, tenantId }, include }) : null;
  },

  markViewed(tenantId: string, id: string, now: Date) {
    return prisma.invoice.updateMany({ where: { id, tenantId, viewedAt: null }, data: { viewedAt: now } });
  },

  /** Drafts only. */
  async removeDraft(tx: Tx, tenantId: string, id: string) {
    return (await tx.invoice.deleteMany({ where: { id, tenantId, status: "DRAFT" } })).count > 0;
  },

  /** Daily: SENT invoices whose due date is before today in the tenant's zone become OVERDUE. */
  markOverdue(now: Date) {
    return prisma.$queryRaw<Array<{ id: string; tenantId: string }>>`
      UPDATE invoices i SET status = 'OVERDUE', "updatedAt" = ${ts(now)}
      FROM tenants tn
      WHERE tn.id = i."tenantId" AND tn."deletedAt" IS NULL AND i.kind = 'INVOICE' AND i.status = 'SENT'
        AND i."dueAt" IS NOT NULL AND i."dueAt"::date < (${now.toISOString()}::timestamptz AT TIME ZONE tn.timezone)::date
      RETURNING i.id, i."tenantId"`;
  },
};
