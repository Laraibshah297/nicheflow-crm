import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/** Rows per page when streaming the full data export. */
const EXPORT_PAGE = 500;

const page = { orderBy: { id: "asc" as const }, take: EXPORT_PAGE };
const after = (cursor?: string): { cursor?: { id: string }; skip?: number } => (cursor ? { cursor: { id: cursor }, skip: 1 } : {});

/**
 * Workspace-level administration: sample data, deletion, retention purge and the owner's data
 * export. Everything is scoped by tenantId except the retention purge, a system job (like the
 * webhook dispatcher) that runs across tenants from the daily cron.
 */
export const workspaceAdminRepository = {
  demoCounts(tenantId: string, db: Tx | typeof prisma = prisma) {
    const demo = { tenantId, isDemo: true };
    return Promise.all([
      db.entity.count({ where: demo }),
      db.deal.count({ where: { tenantId, entity: demo } }),
      db.booking.count({ where: { tenantId, entity: demo } }),
      db.invoice.count({ where: { tenantId, entity: demo } }),
    ]).then(([entities, deals, bookings, invoices]) => ({ entities, deals, bookings, invoices }));
  },

  /** Hard delete: deals, bookings, invoices, tasks and activities cascade from the entity. */
  deleteDemo(tx: Tx, tenantId: string) {
    return tx.entity.deleteMany({ where: { tenantId, isDemo: true } });
  },

  async softDeleteTenant(tx: Tx, tenantId: string, now: Date) {
    await tx.tenant.updateMany({ where: { id: tenantId, deletedAt: null }, data: { deletedAt: now } });
    await tx.apiKey.updateMany({ where: { tenantId, revokedAt: null }, data: { revokedAt: now } });
    await tx.webhookEndpoint.updateMany({ where: { tenantId }, data: { enabled: false, disabledReason: "Workspace deleted" } });
    await tx.invitation.deleteMany({ where: { tenantId, acceptedAt: null } });
  },

  /** System job: hard-delete what has been soft-deleted for longer than the retention window. */
  async purge(before: Date, tenantIds?: string[]) {
    const old = { deletedAt: { lt: before } };
    const only = tenantIds ? { tenantId: { in: tenantIds } } : {};
    const [tenants, entities, deals, bookings] = await prisma.$transaction([
      prisma.tenant.deleteMany({ where: { ...old, ...(tenantIds ? { id: { in: tenantIds } } : {}) } }),
      prisma.entity.deleteMany({ where: { ...old, ...only } }),
      prisma.deal.deleteMany({ where: { ...old, ...only } }),
      prisma.booking.deleteMany({ where: { ...old, ...only } }),
    ]);
    return { tenants: tenants.count, entities: entities.count, deals: deals.count, bookings: bookings.count };
  },

  // ── Owner data export: one tenant-scoped, id-ordered page per call ──
  exportWorkspace(tenantId: string) {
    return prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { id: true, name: true, slug: true, nicheKey: true, currency: true, timezone: true, country: true, terminology: true, settings: true, createdAt: true },
    });
  },
  exportMembers(tenantId: string) {
    return prisma.membership.findMany({
      where: { tenantId },
      select: { id: true, role: true, createdAt: true, user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    });
  },
  exportConfig(tenantId: string) {
    return Promise.all([
      prisma.pipeline.findMany({ where: { tenantId }, include: { stages: { where: { tenantId }, orderBy: { position: "asc" } } }, orderBy: { position: "asc" } }),
      prisma.customFieldDefinition.findMany({ where: { tenantId }, orderBy: [{ target: "asc" }, { position: "asc" }] }),
      prisma.kpiDefinition.findMany({ where: { tenantId }, orderBy: { position: "asc" } }),
      prisma.automation.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } }),
      prisma.webhookEndpoint.findMany({
        where: { tenantId },
        select: { id: true, url: true, description: true, events: true, enabled: true, createdAt: true },
      }),
    ]).then(([pipelines, fields, kpis, automations, webhooks]) => ({ pipelines, fields, kpis, automations, webhooks }));
  },
  entities: (tenantId: string, cursor?: string) => prisma.entity.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
  deals: (tenantId: string, cursor?: string) => prisma.deal.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
  bookings: (tenantId: string, cursor?: string) => prisma.booking.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
  activities: (tenantId: string, cursor?: string) => prisma.activity.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
  tasks: (tenantId: string, cursor?: string) => prisma.task.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
  invoices: (tenantId: string, cursor?: string) => prisma.invoice.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
  auditLog: (tenantId: string, cursor?: string) => prisma.auditLog.findMany({ where: { tenantId }, ...page, ...after(cursor) }),
};

export const WORKSPACE_EXPORT_PAGE = EXPORT_PAGE;
