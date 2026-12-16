import { Prisma, type FieldTarget } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

/**
 * Tenant configuration writes (Settings). Every method takes tenantId first and scopes by it,
 * including updates/deletes (updateMany/deleteMany with { id, tenantId }).
 */
export const settingsRepository = {
  // ── Tenant ────────────────────────────────────────────────────────────────
  general(tenantId: string) {
    return prisma.tenant.findFirst({
      where: { id: tenantId, deletedAt: null },
      select: { name: true, timezone: true, currency: true, settings: true, terminology: true, nicheKey: true },
    });
  },
  lockTenant(tx: Tx, tenantId: string) {
    return tx.tenant.findFirst({ where: { id: tenantId }, select: { name: true, timezone: true, currency: true, settings: true, terminology: true } });
  },
  updateTenant(tx: Tx, tenantId: string, data: Pick<Prisma.TenantUpdateManyMutationInput, "name" | "timezone" | "currency" | "settings" | "terminology">) {
    return tx.tenant.updateMany({ where: { id: tenantId }, data });
  },

  // ── Pipelines & stages ────────────────────────────────────────────────────
  pipelines(tenantId: string) {
    return prisma.pipeline.findMany({
      where: { tenantId },
      orderBy: { position: "asc" },
      include: {
        stages: {
          where: { tenantId },
          orderBy: { position: "asc" },
          include: { _count: { select: { deals: { where: { deletedAt: null } } } } },
        },
      },
    });
  },
  pipeline(tx: Tx, tenantId: string, pipelineId: string) {
    return tx.pipeline.findFirst({ where: { id: pipelineId, tenantId }, include: { stages: { where: { tenantId }, orderBy: { position: "asc" } } } });
  },
  renamePipeline(tx: Tx, tenantId: string, pipelineId: string, name: string) {
    return tx.pipeline.updateMany({ where: { id: pipelineId, tenantId }, data: { name } });
  },
  stage(tx: Tx, tenantId: string, id: string) {
    return tx.pipelineStage.findFirst({ where: { id, tenantId } });
  },
  createStage(tx: Tx, tenantId: string, data: Omit<Prisma.PipelineStageUncheckedCreateInput, "tenantId">) {
    return tx.pipelineStage.create({ data: { ...data, tenantId } });
  },
  updateStage(tx: Tx, tenantId: string, id: string, data: Prisma.PipelineStageUpdateManyMutationInput) {
    return tx.pipelineStage.updateMany({ where: { id, tenantId }, data });
  },
  /** Keep "at most one won / one lost stage per pipeline". */
  clearFlag(tx: Tx, tenantId: string, pipelineId: string, flag: "isWon" | "isLost", exceptId?: string) {
    return tx.pipelineStage.updateMany({
      where: { tenantId, pipelineId, [flag]: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { [flag]: false },
    });
  },
  async setStagePositions(tx: Tx, tenantId: string, pipelineId: string, ids: string[]) {
    for (const [i, id] of ids.entries()) await tx.pipelineStage.updateMany({ where: { id, tenantId, pipelineId }, data: { position: i } });
  },
  deleteStage(tx: Tx, tenantId: string, id: string) {
    return tx.pipelineStage.deleteMany({ where: { id, tenantId } });
  },
  /** All deals on a stage, soft-deleted included (the FK is RESTRICT). */
  countDealsOnStage(tx: Tx, tenantId: string, stageId: string) {
    return tx.deal.count({ where: { tenantId, stageId } });
  },
  /** Re-derive status/closedAt for every deal on a stage after its won/lost flag changed. */
  syncDealStatus(tx: Tx, tenantId: string, stageId: string, status: "OPEN" | "WON" | "LOST") {
    return tx.$executeRaw`
      UPDATE deals SET status = ${status}::"DealStatus",
        "closedAt" = CASE WHEN ${status} = 'OPEN' THEN NULL ELSE COALESCE("closedAt", now()) END,
        "updatedAt" = now()
      WHERE "tenantId" = ${tenantId} AND "stageId" = ${stageId} AND status <> ${status}::"DealStatus"`;
  },
  /** Move every deal from one stage to the end of another (same pipeline), keeping relative order. */
  moveAllDeals(tx: Tx, tenantId: string, fromStageId: string, to: { id: string; status: "OPEN" | "WON" | "LOST" }) {
    return tx.$executeRaw`
      WITH base AS (
        SELECT COALESCE(MAX(position), 0) AS p FROM deals WHERE "tenantId" = ${tenantId} AND "stageId" = ${to.id}
      ), moved AS (
        SELECT id, row_number() OVER (ORDER BY position, id) AS rn FROM deals WHERE "tenantId" = ${tenantId} AND "stageId" = ${fromStageId}
      )
      UPDATE deals d SET "stageId" = ${to.id}, position = base.p + moved.rn * 1000,
        status = ${to.status}::"DealStatus",
        "closedAt" = CASE WHEN ${to.status} = 'OPEN' THEN NULL ELSE COALESCE(d."closedAt", now()) END,
        "updatedAt" = now()
      FROM moved, base WHERE d.id = moved.id AND d."tenantId" = ${tenantId}`;
  },

  // ── Custom fields ─────────────────────────────────────────────────────────
  fields(tenantId: string) {
    return prisma.customFieldDefinition.findMany({ where: { tenantId }, orderBy: [{ target: "asc" }, { position: "asc" }] });
  },
  field(tx: Tx, tenantId: string, id: string) {
    return tx.customFieldDefinition.findFirst({ where: { id, tenantId } });
  },
  fieldKeys(tx: Tx, tenantId: string, target: FieldTarget) {
    return tx.customFieldDefinition.findMany({ where: { tenantId, target }, select: { key: true, position: true } });
  },
  createField(tx: Tx, tenantId: string, data: Omit<Prisma.CustomFieldDefinitionUncheckedCreateInput, "tenantId">) {
    return tx.customFieldDefinition.create({ data: { ...data, tenantId } });
  },
  updateField(tx: Tx, tenantId: string, id: string, data: Prisma.CustomFieldDefinitionUpdateManyMutationInput) {
    return tx.customFieldDefinition.updateMany({ where: { id, tenantId }, data });
  },
  async setFieldPositions(tx: Tx, tenantId: string, target: FieldTarget, ids: string[]) {
    for (const [i, id] of ids.entries()) await tx.customFieldDefinition.updateMany({ where: { id, tenantId, target }, data: { position: i } });
  },
  /** Distinct custom events emitted by this tenant's automations (for the webhook event picker). */
  automationEvents(tenantId: string) {
    return prisma.automation
      .findMany({ where: { tenantId }, select: { action: true } })
      .then((rows) =>
        rows
          .map((r) => (r.action as { type?: string; event?: unknown }))
          .filter((a) => a.type === "emit_webhook" && typeof a.event === "string")
          .map((a) => a.event as string),
      );
  },
};

export const JsonNull = Prisma.JsonNull;
