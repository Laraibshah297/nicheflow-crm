import { Prisma } from "@prisma/client";
import type { CustomFilter } from "@/lib/custom-filters";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export type EntityListParams = {
  /** false skips the count (CSV paging); total is then -1. */
  withTotal?: boolean;
  q?: string;
  filters?: CustomFilter[];
  ownerId?: string;
  tag?: string;
  cursor?: string;
  limit: number;
};

const ownerSelect = { select: { id: true, user: { select: { name: true, email: true } } } } as const;

/** customData filters → Prisma JSON path filters. Keys were whitelisted by parseCustomFilters. */
async function customWhere(tenantId: string, filters: CustomFilter[]): Promise<Prisma.EntityWhereInput[]> {
  const out: Prisma.EntityWhereInput[] = [];
  for (const f of filters) {
    const path = [f.key];
    if (f.op === "eq") out.push({ customData: { path, equals: f.value } });
    else if (f.op === "contains") out.push({ customData: { path, array_contains: [f.value] } });
    else if (f.op === "gte") out.push({ customData: { path, gte: f.value } });
    else if (f.op === "lte") out.push({ customData: { path, lte: f.value } });
    else if (f.op === "icontains") {
      // Case-insensitive text match (Prisma's JSON string_contains is case-sensitive). Parameterised.
      const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT id FROM entities
        WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL
          AND "customData"->>${f.key} ILIKE ${"%" + String(f.value).replace(/[%_\\]/g, "\\$&") + "%"}
        LIMIT 5000`);
      out.push({ id: { in: rows.map((r) => r.id) } });
    }
  }
  return out;
}

export const entityRepository = {
  async list(tenantId: string, p: EntityListParams) {
    const q = p.q?.trim();
    const where: Prisma.EntityWhereInput = {
      tenantId,
      deletedAt: null,
      ...(p.ownerId ? { ownerId: p.ownerId } : {}),
      ...(p.tag ? { tags: { has: p.tag } } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { email: { contains: q, mode: "insensitive" } },
              { phone: { contains: q.replace(/\s+/g, "") } },
            ],
          }
        : {}),
      AND: await customWhere(tenantId, p.filters ?? []),
    };
    const [rows, total] = await Promise.all([
      prisma.entity.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: p.limit + 1,
        ...(p.cursor ? { cursor: { id: p.cursor }, skip: 1 } : {}),
        include: {
          owner: ownerSelect,
          _count: { select: { deals: { where: { status: "OPEN", deletedAt: null } } } },
        },
      }),
      p.withTotal === false ? Promise.resolve(-1) : prisma.entity.count({ where }),
    ]);
    const hasMore = rows.length > p.limit;
    const items = hasMore ? rows.slice(0, p.limit) : rows;
    return { items, total, nextCursor: hasMore ? items[items.length - 1].id : null };
  },

  findById(tenantId: string, id: string, db: Tx | typeof prisma = prisma) {
    return db.entity.findFirst({ where: { id, tenantId, deletedAt: null } });
  },

  /** Match ignoring spaces, dashes and brackets ("+92 300-1234567" = "+923001234567"). */
  async findByPhone(tx: Tx, tenantId: string, phone: string) {
    const normalized = phone.replace(/[\s()-]/g, "");
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM entities
      WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL
        AND regexp_replace(phone, '[\\s()-]', '', 'g') = ${normalized}
      ORDER BY "createdAt" ASC LIMIT 1`);
    return rows[0] ? tx.entity.findFirst({ where: { id: rows[0].id, tenantId } }) : null;
  },

  /** Import duplicate check: live records whose email (case-insensitive) or normalised phone matches. */
  findMatches(tx: Tx, tenantId: string, emails: string[], phones: string[]) {
    if (!emails.length && !phones.length) return Promise.resolve([] as Array<{ id: string; email: string | null; phone: string | null }>);
    return tx.$queryRaw<Array<{ id: string; email: string | null; phone: string | null }>>(Prisma.sql`
      SELECT id, email, phone FROM entities
      WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL
        AND (lower(email) = ANY(${emails}::text[]) OR regexp_replace(phone, '[\\s()-]', '', 'g') = ANY(${phones}::text[]))
      ORDER BY "createdAt" ASC`);
  },

  /** Records whose name equals one of `names` (case-insensitive), for linking imported deals. */
  findByNames(tx: Tx, tenantId: string, names: string[]) {
    if (!names.length) return Promise.resolve([] as Array<{ id: string; name: string }>);
    return tx.$queryRaw<Array<{ id: string; name: string }>>(Prisma.sql`
      SELECT id, name FROM entities
      WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND lower(name) = ANY(${names}::text[])
      ORDER BY "createdAt" ASC`);
  },

  /** Lightweight name search for pickers (e.g. choosing a deal's record). */
  search(tenantId: string, q: string, ownerId?: string) {
    const term = q.trim();
    return prisma.entity.findMany({
      where: {
        tenantId,
        deletedAt: null,
        ...(ownerId ? { ownerId } : {}),
        ...(term
          ? { OR: [{ name: { contains: term, mode: "insensitive" } }, { phone: { contains: term.replace(/\s+/g, "") } }] }
          : {}),
      },
      orderBy: term ? { name: "asc" } : { createdAt: "desc" },
      take: 10,
      select: { id: true, name: true, phone: true },
    });
  },

  /** Everything the detail drawer needs, in one tenant-scoped query. */
  findDetail(tenantId: string, id: string, ownerId?: string) {
    return prisma.entity.findFirst({
      where: { id, tenantId, deletedAt: null, ...(ownerId ? { ownerId } : {}) },
      include: {
        owner: ownerSelect,
        deals: {
          where: { tenantId, deletedAt: null },
          orderBy: { createdAt: "desc" },
          include: { stage: { select: { name: true, color: true, isWon: true, isLost: true } }, pipeline: { select: { name: true, key: true } } },
        },
        bookings: { where: { tenantId, deletedAt: null }, orderBy: { startsAt: "desc" }, take: 20 },
        invoices: { where: { tenantId }, orderBy: { issuedAt: "desc" }, take: 20 },
        activities: {
          where: { tenantId },
          orderBy: { occurredAt: "desc" },
          take: 50,
          include: { author: { select: { user: { select: { name: true, email: true } } } }, deal: { select: { title: true } } },
        },
        tasks: {
          where: { tenantId },
          orderBy: [{ completedAt: { sort: "desc", nulls: "first" } }, { dueAt: { sort: "asc", nulls: "last" } }],
          take: 50,
          include: { assignee: ownerSelect },
        },
      },
    });
  },

  create(tx: Tx, tenantId: string, data: Omit<Prisma.EntityUncheckedCreateInput, "tenantId">) {
    return tx.entity.create({ data: { ...data, tenantId } });
  },

  /** Scoped update: returns null if the row isn't in this tenant (or is deleted). */
  async update(tx: Tx, tenantId: string, id: string, data: Prisma.EntityUncheckedUpdateInput) {
    const { count } = await tx.entity.updateMany({ where: { id, tenantId, deletedAt: null }, data });
    return count ? tx.entity.findFirst({ where: { id, tenantId } }) : null;
  },

  async softDelete(tx: Tx, tenantId: string, id: string) {
    const { count } = await tx.entity.updateMany({ where: { id, tenantId, deletedAt: null }, data: { deletedAt: new Date() } });
    return count > 0;
  },

  tags(tenantId: string) {
    return prisma.$queryRaw<{ tag: string; n: bigint }[]>(Prisma.sql`
      SELECT unnest(tags) AS tag, count(*) AS n FROM entities
      WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 30`);
  },
};
