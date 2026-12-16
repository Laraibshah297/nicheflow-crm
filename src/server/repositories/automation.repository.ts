import { randomUUID } from "node:crypto";
import type { FieldTarget, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export type DueRecord = { id: string; name: string; ownerId: string | null; entityId: string | null; dueValue: string; customData: unknown };

export const automationRepository = {
  list(tenantId: string) {
    return prisma.automation.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
  },
  find(tx: Tx, tenantId: string, id: string) {
    return tx.automation.findFirst({ where: { id, tenantId } });
  },
  keys(tx: Tx, tenantId: string) {
    return tx.automation.findMany({ where: { tenantId }, select: { key: true } }).then((r) => r.map((x) => x.key));
  },
  create(tx: Tx, tenantId: string, data: { key: string; name: string; trigger: Prisma.InputJsonValue; action: Prisma.InputJsonValue; enabled: boolean }) {
    return tx.automation.create({ data: { ...data, tenantId } });
  },
  update(tx: Tx, tenantId: string, id: string, data: Prisma.AutomationUpdateManyMutationInput) {
    return tx.automation.updateMany({ where: { id, tenantId }, data });
  },
  remove(tx: Tx, tenantId: string, id: string) {
    return tx.automation.deleteMany({ where: { id, tenantId } });
  },
  /** Enabled event-triggered automations for one event (JSON path filter on trigger). */
  forEvent(tx: Tx, tenantId: string, event: string) {
    return tx.automation.findMany({
      where: { tenantId, enabled: true, AND: [{ trigger: { path: ["type"], equals: "event" } }, { trigger: { path: ["event"], equals: event } }] },
      orderBy: { createdAt: "asc" },
    });
  },
  pipelineKey(tx: Tx, tenantId: string, pipelineId: string) {
    return tx.pipeline.findFirst({ where: { id: pipelineId, tenantId }, select: { key: true } }).then((p) => p?.key ?? null);
  },
  /** Last time each automation fired (from its "run" audit rows) and how often in 30 days. */
  async activity(tenantId: string, since: Date) {
    const rows = await prisma.auditLog.groupBy({
      by: ["resourceId"],
      where: { tenantId, resourceType: "Automation", action: "run", createdAt: { gte: since } },
      _max: { createdAt: true },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.resourceId, { lastRunAt: r._max.createdAt, runs30d: r._count._all }]));
  },

  // ── Daily sweep (system worker) ───────────────────────────────────────────
  /** Every enabled date_field_due automation with the tenant data needed to act on it. */
  dueDateAutomations(tenantIds?: string[]) {
    return prisma.automation.findMany({
      where: { enabled: true, trigger: { path: ["type"], equals: "date_field_due" }, tenant: { deletedAt: null }, ...(tenantIds ? { tenantId: { in: tenantIds } } : {}) },
      include: { tenant: { select: { id: true, slug: true, nicheKey: true, terminology: true, timezone: true } } },
    });
  },
  /** Live records whose date custom field equals `date` (YYYY-MM-DD; datetime values match on their day). Deals: open only. */
  recordsDueOn(tenantId: string, target: FieldTarget, fieldKey: string, date: string): Promise<DueRecord[]> {
    if (target === "DEAL")
      return prisma.$queryRaw<DueRecord[]>`
        SELECT d.id, d.title AS name, d."ownerId", d."entityId", d."customData" ->> ${fieldKey} AS "dueValue", d."customData"
        FROM deals d JOIN entities e ON e.id = d."entityId" AND e."deletedAt" IS NULL
        WHERE d."tenantId" = ${tenantId} AND d."deletedAt" IS NULL AND d.status = 'OPEN'
          AND left(d."customData" ->> ${fieldKey}, 10) = ${date}
        ORDER BY d."createdAt" LIMIT 1000`;
    return prisma.$queryRaw<DueRecord[]>`
      SELECT e.id, e.name, e."ownerId", NULL AS "entityId", e."customData" ->> ${fieldKey} AS "dueValue", e."customData"
      FROM entities e
      WHERE e."tenantId" = ${tenantId} AND e."deletedAt" IS NULL AND left(e."customData" ->> ${fieldKey}, 10) = ${date}
      ORDER BY e."createdAt" LIMIT 1000`;
  },
  /** Idempotency claim: true only the first time (automation, record, day) is seen. */
  async claimRun(tx: Tx, tenantId: string, automationId: string, subjectType: FieldTarget, subjectId: string, firedOn: string) {
    const n = await tx.$executeRaw`
      INSERT INTO automation_runs (id, "tenantId", "automationId", "subjectType", "subjectId", "firedOn")
      VALUES (${`run_${randomUUID()}`}, ${tenantId}, ${automationId}, ${subjectType}::"FieldTarget", ${subjectId}, ${firedOn})
      ON CONFLICT ("automationId", "subjectId", "firedOn") DO NOTHING`;
    return n > 0;
  },
};
