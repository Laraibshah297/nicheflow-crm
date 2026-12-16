import { prisma } from "@/lib/prisma";
import { bookingScopeWhere } from "./booking.repository";
import { taskScopeWhere } from "./task.repository";

const name = { user: { select: { name: true, email: true } } } as const;

/**
 * Global search (⌘K). One small query per record type, run in parallel, every one scoped by
 * tenantId and soft-delete, and by `scope` (a membership id) for staff who only see their own
 * records — the same visibility rules as the list pages.
 */
export const searchRepository = {
  async global(tenantId: string, term: string, scope: string | undefined, limit = 5) {
    const q = term.trim();
    const like = { contains: q, mode: "insensitive" as const };
    const digits = q.replace(/[\s\-()]/g, "");
    const phone = digits.length >= 4 && /^\+?\d+$/.test(digits) ? [{ phone: { contains: digits } }] : [];
    const own = scope ? { ownerId: scope } : {};

    const [entities, deals, invoices, bookings, tasks] = await Promise.all([
      prisma.entity.findMany({
        where: { tenantId, deletedAt: null, ...own, OR: [{ name: like }, { email: like }, ...phone] },
        select: { id: true, name: true, kind: true, email: true, phone: true },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: limit,
      }),
      prisma.deal.findMany({
        where: { tenantId, deletedAt: null, ...own, entity: { deletedAt: null }, OR: [{ title: like }, { entity: { name: like } }] },
        select: { id: true, title: true, status: true, value: true, stage: { select: { name: true } }, pipeline: { select: { key: true } }, entity: { select: { name: true } } },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: limit,
      }),
      prisma.invoice.findMany({
        where: { tenantId, entity: { deletedAt: null, ...own }, OR: [{ number: like }, { entity: { name: like } }] },
        select: { id: true, kind: true, number: true, status: true, total: true, currency: true, entity: { select: { name: true } } },
        orderBy: [{ issuedAt: "desc" }, { id: "asc" }],
        take: limit,
      }),
      prisma.booking.findMany({
        where: { tenantId, deletedAt: null, entity: { deletedAt: null }, ...bookingScopeWhere(scope), AND: [{ OR: [{ title: like }, { entity: { name: like } }] }] },
        select: { id: true, title: true, startsAt: true, status: true, entity: { select: { name: true } } },
        orderBy: [{ startsAt: "desc" }, { id: "asc" }],
        take: limit,
      }),
      prisma.task.findMany({
        where: {
          tenantId,
          ...taskScopeWhere(scope),
          AND: [{ OR: [{ title: like }, { entity: { name: like } }] }, { OR: [{ entityId: null }, { entity: { deletedAt: null } }] }],
        },
        select: { id: true, title: true, dueAt: true, completedAt: true, assignee: { select: name } },
        orderBy: [{ completedAt: { sort: "desc", nulls: "first" } }, { dueAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        take: limit,
      }),
    ]);
    return { entities, deals, invoices, bookings, tasks };
  },
};
