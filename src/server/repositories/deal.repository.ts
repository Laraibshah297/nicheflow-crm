import { Prisma } from "@prisma/client";
import type { CustomFilter } from "@/lib/custom-filters";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

type Db = Tx | typeof prisma;

export type DealBoardParams = {
  pipelineId: string;
  q?: string;
  ownerId?: string;
  filters?: CustomFilter[];
  limit: number;
};

const memberSelect = { select: { id: true, user: { select: { name: true, email: true } } } } as const;

/** customData filters → Prisma JSON path filters. Keys were whitelisted by parseCustomFilters. */
async function customWhere(tenantId: string, filters: CustomFilter[]): Promise<Prisma.DealWhereInput[]> {
  const out: Prisma.DealWhereInput[] = [];
  for (const f of filters) {
    const path = [f.key];
    if (f.op === "eq") out.push({ customData: { path, equals: f.value } });
    else if (f.op === "contains") out.push({ customData: { path, array_contains: [f.value] } });
    else if (f.op === "gte") out.push({ customData: { path, gte: f.value } });
    else if (f.op === "lte") out.push({ customData: { path, lte: f.value } });
    else if (f.op === "icontains") {
      const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT id FROM deals
        WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL
          AND "customData"->>${f.key} ILIKE ${"%" + String(f.value).replace(/[%_\\]/g, "\\$&") + "%"}
        LIMIT 5000`);
      out.push({ id: { in: rows.map((r) => r.id) } });
    }
  }
  return out;
}

export type DealPageParams = {
  pipelineKey?: string;
  stageKey?: string;
  status?: "OPEN" | "WON" | "LOST";
  entityId?: string;
  ownerId?: string;
  q?: string;
  filters?: CustomFilter[];
  cursor?: string;
  limit: number;
};

async function pageWhere(tenantId: string, p: Omit<DealPageParams, "cursor" | "limit">): Promise<Prisma.DealWhereInput> {
  const custom = p.filters?.length ? await customWhere(tenantId, p.filters) : [];
  const q = p.q?.trim();
  return {
    tenantId,
    deletedAt: null,
    entity: { deletedAt: null },
    ...(p.pipelineKey ? { pipeline: { key: p.pipelineKey } } : {}),
    ...(p.stageKey ? { stage: { key: p.stageKey } } : {}),
    ...(p.status ? { status: p.status } : {}),
    ...(p.entityId ? { entityId: p.entityId } : {}),
    ...(p.ownerId ? { ownerId: p.ownerId } : {}),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { entity: { name: { contains: q, mode: "insensitive" } } },
            { entity: { phone: { contains: q.replace(/\s+/g, "") } } },
          ],
        }
      : {}),
    ...(custom.length ? { AND: custom } : {}),
  };
}

export const dealRepository = {
  /** List view, REST and CSV: newest first, cursor-paged. */
  async page(tenantId: string, p: DealPageParams) {
    return prisma.deal.findMany({
      where: await pageWhere(tenantId, p),
      include: {
        pipeline: { select: { id: true, key: true, name: true } },
        stage: { select: { id: true, key: true, name: true, isWon: true, isLost: true, color: true } },
        entity: { select: { id: true, name: true } },
        owner: memberSelect,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: p.limit,
      ...(p.cursor ? { cursor: { id: p.cursor }, skip: 1 } : {}),
    });
  },

  /** Count + value of the same filtered set (list view header). */
  async pageTotals(tenantId: string, p: Omit<DealPageParams, "cursor" | "limit">) {
    const r = await prisma.deal.aggregate({ where: await pageWhere(tenantId, p), _count: { _all: true }, _sum: { value: true } });
    return { count: r._count._all, value: Number(r._sum.value ?? 0) };
  },

  /** Scoped lookup. `ownerId` narrows to one owner (staff who only see their own records). */
  findById(tenantId: string, id: string, db: Db = prisma, ownerId?: string) {
    return db.deal.findFirst({ where: { id, tenantId, deletedAt: null, ...(ownerId ? { ownerId } : {}) } });
  },

  /** A record's deals for pickers (bookings, invoices): open first, then newest. */
  forEntity(tenantId: string, entityId: string, ownerId?: string) {
    return prisma.deal.findMany({
      where: { tenantId, entityId, deletedAt: null, ...(ownerId ? { ownerId } : {}) },
      select: { id: true, title: true, status: true, value: true },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 50,
    });
  },

  /** Every open card of one pipeline, in column order. */
  async board(tenantId: string, p: DealBoardParams) {
    const q = p.q?.trim();
    const where: Prisma.DealWhereInput = {
      tenantId,
      pipelineId: p.pipelineId,
      deletedAt: null,
      entity: { deletedAt: null },
      ...(p.ownerId ? { ownerId: p.ownerId } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { entity: { name: { contains: q, mode: "insensitive" } } },
              { entity: { phone: { contains: q.replace(/\s+/g, "") } } },
            ],
          }
        : {}),
      AND: await customWhere(tenantId, p.filters ?? []),
    };
    const rows = await prisma.deal.findMany({
      where,
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: p.limit + 1,
      include: {
        entity: { select: { id: true, name: true } },
        owner: memberSelect,
        _count: { select: { tasks: { where: { completedAt: null } } } },
      },
    });
    return { items: rows.slice(0, p.limit), truncated: rows.length > p.limit };
  },

  findDetail(tenantId: string, id: string, ownerId?: string) {
    return prisma.deal.findFirst({
      where: { id, tenantId, deletedAt: null, ...(ownerId ? { ownerId } : {}) },
      include: {
        entity: { select: { id: true, name: true, phone: true, email: true } },
        owner: memberSelect,
        pipeline: { select: { id: true, key: true, name: true } },
        stage: true,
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
          include: { assignee: memberSelect },
        },
      },
    });
  },

  create(tx: Tx, tenantId: string, data: Omit<Prisma.DealUncheckedCreateInput, "tenantId">) {
    return tx.deal.create({ data: { ...data, tenantId } });
  },

  /** Scoped update: returns null if the row isn't in this tenant (or is deleted). */
  async update(tx: Tx, tenantId: string, id: string, data: Prisma.DealUncheckedUpdateInput) {
    const { count } = await tx.deal.updateMany({ where: { id, tenantId, deletedAt: null }, data });
    return count ? tx.deal.findFirst({ where: { id, tenantId } }) : null;
  },

  async softDelete(tx: Tx, tenantId: string, id: string) {
    const { count } = await tx.deal.updateMany({ where: { id, tenantId, deletedAt: null }, data: { deletedAt: new Date() } });
    return count > 0;
  },

  /** Live deals of these records in one pipeline (import duplicate check: same record + title). */
  forEntities(tx: Tx, tenantId: string, pipelineId: string, entityIds: string[]) {
    if (!entityIds.length) return Promise.resolve([]);
    return tx.deal.findMany({
      where: { tenantId, pipelineId, deletedAt: null, entityId: { in: entityIds } },
      orderBy: { createdAt: "asc" },
      select: { id: true, entityId: true, title: true, stageId: true, status: true, closedAt: true, customData: true },
    });
  },

  /** Edge of a column (for appending new cards). */
  async edgePosition(tx: Tx, tenantId: string, stageId: string, edge: "first" | "last") {
    const row = await tx.deal.findFirst({
      where: { tenantId, stageId, deletedAt: null },
      orderBy: { position: edge === "first" ? "asc" : "desc" },
      select: { position: true },
    });
    return row?.position ?? null;
  },

  /** A column's cards in order (id + position), optionally leaving one card out. */
  column(tx: Tx, tenantId: string, stageId: string, excludeId?: string) {
    return tx.deal.findMany({
      where: { tenantId, stageId, deletedAt: null, ...(excludeId ? { id: { not: excludeId } } : {}) },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true, position: true },
    });
  },

  async setPositions(tx: Tx, tenantId: string, rows: { id: string; position: number }[]) {
    for (const r of rows) await tx.deal.updateMany({ where: { id: r.id, tenantId }, data: { position: r.position } });
  },

  /** Row-locks a column for the rest of the transaction so concurrent moves into it serialise. */
  async lockStage(tx: Tx, tenantId: string, stageId: string) {
    await tx.$queryRaw`SELECT id FROM pipeline_stages WHERE id = ${stageId} AND "tenantId" = ${tenantId} FOR UPDATE`;
  },
};
