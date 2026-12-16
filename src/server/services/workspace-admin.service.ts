import { can, ForbiddenError } from "@/lib/rbac";
import { withTransaction } from "@/server/repositories/transaction";
import { WORKSPACE_EXPORT_PAGE, workspaceAdminRepository as repo } from "@/server/repositories/workspace-admin.repository";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { ValidationError } from "./errors";

/** Soft-deleted workspaces and records are hard-deleted after this many days (daily cron). */
export const RETENTION_DAYS = 30;

type Pager<T> = (tenantId: string, cursor?: string) => Promise<T[]>;

export const WorkspaceAdminService = {
  /** Sample records still in the workspace (0 once cleared). */
  demoCounts: (ctx: ServiceContext) => repo.demoCounts(ctx.tenantId),

  /** "Clear sample data": deletes the onboarding sample records and everything linked to them. ADMIN+. */
  async clearDemo(ctx: ServiceContext) {
    if (!can(ctx.role, "settings.general")) throw new ForbiddenError();
    return withTransaction(async (tx) => {
      const counts = await repo.demoCounts(ctx.tenantId, tx);
      if (counts.entities === 0) return counts;
      await repo.deleteDemo(tx, ctx.tenantId);
      await AuditService.record(tx, ctx, { action: "demo.cleared", resourceType: "Tenant", resourceId: ctx.tenantId, changes: counts });
      return counts;
    });
  },

  /**
   * Owner only. Soft-deletes the workspace (it disappears for every member at once), revokes API
   * keys, disables webhooks and drops pending invites. Data is purged after RETENTION_DAYS.
   */
  async deleteWorkspace(ctx: ServiceContext, confirmSlug: string) {
    if (!can(ctx.role, "workspace.delete")) throw new ForbiddenError("Only the workspace owner can delete it.");
    if (confirmSlug.trim() !== ctx.slug) throw new ValidationError(`Type ${ctx.slug} to confirm.`);
    const now = new Date();
    await withTransaction(async (tx) => {
      await AuditService.record(tx, ctx, { action: "workspace.deleted", resourceType: "Tenant", resourceId: ctx.tenantId, changes: { purgeAfterDays: RETENTION_DAYS } });
      await repo.softDeleteTenant(tx, ctx.tenantId, now);
    });
    return { purgeAfter: new Date(now.getTime() + RETENTION_DAYS * 86_400_000) };
  },

  /** Daily cron: hard-delete workspaces and records soft-deleted more than RETENTION_DAYS ago. */
  purgeExpired(now = new Date(), opts: { tenantIds?: string[] } = {}) {
    return repo.purge(new Date(now.getTime() - RETENTION_DAYS * 86_400_000), opts.tenantIds);
  },

  /** Throws before streaming so the route can answer 403. */
  assertCanExport(ctx: ServiceContext) {
    if (!can(ctx.role, "workspace.export")) throw new ForbiddenError("Only the workspace owner can export all data.");
  },

  /**
   * Owner's full data export (GDPR "right to data portability"): one JSON document streamed in
   * chunks — workspace, members, configuration and every record table, page by page. Webhook
   * secrets, password hashes and API key hashes are never included.
   */
  async *exportAll(ctx: ServiceContext): AsyncGenerator<string> {
    this.assertCanExport(ctx);
    const j = (v: unknown) => JSON.stringify(v);
    const [workspace, members, config] = await Promise.all([repo.exportWorkspace(ctx.tenantId), repo.exportMembers(ctx.tenantId), repo.exportConfig(ctx.tenantId)]);
    yield `{"format":"nicheflow.workspace-export","version":1,"exportedAt":${j(new Date())},"workspace":${j(workspace)},"members":${j(
      members.map((m) => ({ id: m.id, role: m.role, name: m.user.name, email: m.user.email, joinedAt: m.createdAt })),
    )},"config":${j(config)}`;

    const tables: [string, Pager<{ id: string }>][] = [
      ["entities", repo.entities], ["deals", repo.deals], ["bookings", repo.bookings], ["activities", repo.activities],
      ["tasks", repo.tasks], ["invoices", repo.invoices], ["auditLog", repo.auditLog],
    ];
    const counts: Record<string, number> = {};
    for (const [name, pager] of tables) {
      yield `,"${name}":[`;
      let cursor: string | undefined;
      let n = 0;
      for (;;) {
        const rows = await pager(ctx.tenantId, cursor);
        if (rows.length) yield (n ? "," : "") + rows.map(j).join(",");
        n += rows.length;
        if (rows.length < WORKSPACE_EXPORT_PAGE) break;
        cursor = rows[rows.length - 1].id;
      }
      counts[name] = n;
      yield "]";
    }
    yield "}\n";
    await withTransaction((tx) => AuditService.record(tx, ctx, { action: "workspace.exported", resourceType: "Tenant", resourceId: ctx.tenantId, changes: counts }));
  },
};
