import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/** Pass the caller's transaction, or nothing to use the shared client. */
export type PlanDb = Tx | undefined;
const c = (db: PlanDb) => db ?? prisma;
const PLAN_SELECT = { plan: true, planUntil: true, planTrial: true } as const;

/** Plan fields and usage counts (docs/02 §6k). Tenant-scoped except the operator's list. */
export const planRepository = {
  planFields(db: PlanDb, tenantId: string) {
    return c(db).tenant.findFirst({ where: { id: tenantId }, select: PLAN_SELECT });
  },

  /** Serialise limit checks in one workspace (held until the caller's transaction ends). */
  async lockTenant(tx: Tx, tenantId: string) {
    await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`;
  },

  /** Members plus open invitations: an invite reserves a seat. */
  async seats(db: PlanDb, tenantId: string, now: Date) {
    const [members, invites] = await Promise.all([
      c(db).membership.count({ where: { tenantId } }),
      c(db).invitation.count({ where: { tenantId, acceptedAt: null, expiresAt: { gt: now } } }),
    ]);
    return { members, invites };
  },

  /** Live records; sample (demo) data doesn't count. */
  records(db: PlanDb, tenantId: string) {
    return c(db).entity.count({ where: { tenantId, deletedAt: null, isDemo: false } });
  },

  /**
   * Every booking made since `since`, cancelled or deleted ones too (so the allowance can't be
   * recycled). History brought in by a CSV import (source "import", starting before it was
   * imported) doesn't count.
   */
  async bookingsSince(db: PlanDb, tenantId: string, since: Date) {
    const [row] = await c(db).$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM bookings
      WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since}
        AND (source IS DISTINCT FROM 'import' OR "startsAt" >= "createdAt")`;
    return Number(row?.n ?? 0);
  },

  // ── Operator (platform admin) ─────────────────────────────────────────────
  adminList(query: string, take = 100) {
    const q = query.trim();
    return prisma.tenant.findMany({
      where: {
        deletedAt: null,
        ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { slug: { contains: q, mode: "insensitive" } }, { memberships: { some: { role: "OWNER", user: { email: { contains: q, mode: "insensitive" } } } } }] } : {}),
      },
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        name: true,
        slug: true,
        nicheKey: true,
        createdAt: true,
        planNote: true,
        ...PLAN_SELECT,
        memberships: { where: { role: "OWNER" }, select: { user: { select: { email: true } } }, take: 3 },
        _count: { select: { memberships: true, entities: { where: { deletedAt: null, isDemo: false } } } },
      },
    });
  },

  bySlug(slug: string) {
    return prisma.tenant.findFirst({ where: { slug, deletedAt: null }, select: { id: true, name: true, slug: true, planNote: true, ...PLAN_SELECT } });
  },

  setPlan(tx: Tx, tenantId: string, data: { plan: string; planUntil: Date | null; planTrial: boolean; planNote: string | null }) {
    return tx.tenant.update({ where: { id: tenantId }, data: { ...data, planNoticeKey: null }, select: { id: true } });
  },

  // ── Plan emails ───────────────────────────────────────────────────────────
  /** Paid/trial workspaces whose end date falls in [from, to). */
  endingBetween(from: Date, to: Date) {
    return prisma.tenant.findMany({
      where: { deletedAt: null, plan: { not: "free" }, planUntil: { gte: from, lt: to } },
      select: { id: true, name: true, slug: true, planNoticeKey: true, ...PLAN_SELECT },
    });
  },

  /** Only the first caller for a given key gets true. */
  async claimNotice(tenantId: string, key: string) {
    const { count } = await prisma.tenant.updateMany({
      where: { id: tenantId, OR: [{ planNoticeKey: null }, { planNoticeKey: { not: key } }] },
      data: { planNoticeKey: key },
    });
    return count === 1;
  },

  ownerEmails(tenantId: string) {
    return prisma.membership.findMany({ where: { tenantId, role: "OWNER" }, select: { user: { select: { email: true, name: true } } } });
  },
};
