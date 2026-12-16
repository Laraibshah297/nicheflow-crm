import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/** UTC instant → the timestamp-without-zone form the columns store. */
const ts = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

const include = {
  entity: { select: { id: true, name: true, phone: true, ownerId: true } },
  deal: { select: { id: true, title: true, pipeline: { select: { key: true } } } },
  assignee: { select: { id: true, user: { select: { name: true, email: true } } } },
} as const;

export type TaskRow = Prisma.TaskGetPayload<{ include: typeof include }>;

export type TaskListParams = {
  status: "open" | "done";
  assigneeId?: string;
  /** staff visibility: tasks assigned to, or on records owned by, this member */
  scope?: string;
  entityId?: string;
  dealId?: string;
  limit?: number;
  cursor?: string;
};

const scopeWhere = (scope?: string): Prisma.TaskWhereInput =>
  scope ? { OR: [{ assigneeId: scope }, { entity: { ownerId: scope } }, { deal: { ownerId: scope } }] } : {};

export const taskRepository = {
  create(tx: Tx, tenantId: string, data: Omit<Prisma.TaskUncheckedCreateInput, "tenantId">) {
    return tx.task.create({ data: { ...data, tenantId }, include });
  },

  findById(tenantId: string, id: string, db: Tx = prisma, scope?: string) {
    return db.task.findFirst({ where: { id, tenantId, ...scopeWhere(scope) }, include });
  },

  list(tenantId: string, p: TaskListParams) {
    const open = p.status === "open";
    return prisma.task.findMany({
      where: {
        tenantId,
        completedAt: open ? null : { not: null },
        ...(p.assigneeId ? { assigneeId: p.assigneeId } : {}),
        ...(p.entityId ? { entityId: p.entityId } : {}),
        ...(p.dealId ? { dealId: p.dealId } : {}),
        ...scopeWhere(p.scope),
      },
      include,
      orderBy: open
        ? [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }]
        : [{ completedAt: "desc" }, { id: "asc" }],
      take: p.limit ?? 300,
      ...(p.cursor ? { cursor: { id: p.cursor }, skip: 1 } : {}),
    });
  },

  async update(tx: Tx, tenantId: string, id: string, data: Prisma.TaskUncheckedUpdateManyInput) {
    const { count } = await tx.task.updateMany({ where: { id, tenantId }, data });
    return count ? tx.task.findFirst({ where: { id, tenantId }, include }) : null;
  },

  async setCompleted(tx: Tx, tenantId: string, id: string, completed: boolean) {
    const { count } = await tx.task.updateMany({
      where: { id, tenantId },
      // Reopening re-arms the task.due reminder.
      data: completed ? { completedAt: new Date() } : { completedAt: null, dueNotifiedAt: null },
    });
    return count > 0;
  },

  async remove(tx: Tx, tenantId: string, id: string) {
    const { count } = await tx.task.deleteMany({ where: { id, tenantId } });
    return count > 0;
  },

  /**
   * Claim open tasks whose `task.due` moment has arrived (cross-tenant cron; the documented
   * exception to tenant-first queries). Timed tasks: due within the next hour. All-day tasks:
   * 09:00 on the due date in the workspace time zone. Marks them notified in the same statement,
   * so a task fires once even with overlapping cron runs.
   */
  /** `tenantIds` narrows the sweep (tests); production sweeps every tenant. */
  claimDue(tx: Tx, now: Date, limit: number, tenantIds?: string[]) {
    const only = tenantIds ? Prisma.sql`AND t."tenantId" IN (${Prisma.join(tenantIds)})` : Prisma.empty;
    const soon = new Date(now.getTime() + 3_600_000);
    return tx.$queryRaw<Array<{ id: string; tenantId: string }>>`
      UPDATE tasks SET "dueNotifiedAt" = ${ts(now)}
      WHERE id IN (
        SELECT t.id FROM tasks t JOIN tenants tn ON tn.id = t."tenantId"
        WHERE t."completedAt" IS NULL AND t."dueNotifiedAt" IS NULL AND t."dueAt" IS NOT NULL AND tn."deletedAt" IS NULL ${only}
          AND (
            (NOT t."dueAllDay" AND t."dueAt" <= ${ts(soon)})
            OR (t."dueAllDay" AND ((date_trunc('day', t."dueAt") + interval '9 hours') AT TIME ZONE tn.timezone) AT TIME ZONE 'UTC' <= ${ts(now)})
          )
        ORDER BY t."dueAt"
        LIMIT ${limit}
        FOR UPDATE OF t SKIP LOCKED
      )
      RETURNING id, "tenantId"`;
  },

  loadMany(tx: Tx, ids: string[]) {
    return tx.task.findMany({
      where: { id: { in: ids } },
      include: { ...include, tenant: { select: { id: true, slug: true, nicheKey: true, terminology: true, timezone: true } } },
    });
  },
};
export { scopeWhere as taskScopeWhere };
