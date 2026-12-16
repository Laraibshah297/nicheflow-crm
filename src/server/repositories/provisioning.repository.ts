import type { Prisma } from "@prisma/client";
import type { Tx } from "./transaction";

/**
 * Writes that materialise a Niche Blueprint into tenant-owned rows.
 * Every method is tenant-scoped (tenantId is always the second argument and always written).
 * Config writes use `skipDuplicates` on (tenantId, key) uniques → provisioning is idempotent.
 */
export const provisioningRepository = {
  async upsertPipeline(tx: Tx, tenantId: string, data: { key: string; name: string; position: number; isDefault: boolean }) {
    return tx.pipeline.upsert({
      where: { tenantId_key: { tenantId, key: data.key } },
      create: { tenantId, ...data },
      update: {},
    });
  },

  async createStages(
    tx: Tx,
    tenantId: string,
    pipelineId: string,
    stages: Omit<Prisma.PipelineStageCreateManyInput, "tenantId" | "pipelineId">[],
  ) {
    await tx.pipelineStage.createMany({
      data: stages.map((s) => ({ ...s, tenantId, pipelineId })),
      skipDuplicates: true,
    });
    return tx.pipelineStage.findMany({ where: { tenantId, pipelineId }, orderBy: { position: "asc" } });
  },

  createFieldDefinitions(tx: Tx, tenantId: string, defs: Omit<Prisma.CustomFieldDefinitionCreateManyInput, "tenantId">[]) {
    return tx.customFieldDefinition.createMany({ data: defs.map((d) => ({ ...d, tenantId })), skipDuplicates: true });
  },

  createKpis(tx: Tx, tenantId: string, kpis: Omit<Prisma.KpiDefinitionCreateManyInput, "tenantId">[]) {
    return tx.kpiDefinition.createMany({ data: kpis.map((k) => ({ ...k, tenantId })), skipDuplicates: true });
  },

  createAutomations(tx: Tx, tenantId: string, rows: Omit<Prisma.AutomationCreateManyInput, "tenantId">[]) {
    return tx.automation.createMany({ data: rows.map((a) => ({ ...a, tenantId })), skipDuplicates: true });
  },

  hasEntities(tx: Tx, tenantId: string) {
    return tx.entity.findFirst({ where: { tenantId }, select: { id: true } }).then(Boolean);
  },

  createEntity(tx: Tx, tenantId: string, data: Omit<Prisma.EntityUncheckedCreateInput, "tenantId">) {
    return tx.entity.create({ data: { ...data, tenantId } });
  },

  createDeal(tx: Tx, tenantId: string, data: Omit<Prisma.DealUncheckedCreateInput, "tenantId">) {
    return tx.deal.create({ data: { ...data, tenantId } });
  },

  createBooking(tx: Tx, tenantId: string, data: Omit<Prisma.BookingUncheckedCreateInput, "tenantId">) {
    return tx.booking.create({ data: { ...data, tenantId } });
  },

  createActivities(tx: Tx, tenantId: string, rows: Omit<Prisma.ActivityCreateManyInput, "tenantId">[]) {
    return tx.activity.createMany({ data: rows.map((r) => ({ ...r, tenantId })) });
  },

  createTasks(tx: Tx, tenantId: string, rows: Omit<Prisma.TaskCreateManyInput, "tenantId">[]) {
    return tx.task.createMany({ data: rows.map((r) => ({ ...r, tenantId })) });
  },

  async createInvoices(tx: Tx, tenantId: string, rows: Omit<Prisma.InvoiceCreateManyInput, "tenantId" | "currency">[]) {
    if (!rows.length) return { count: 0 };
    const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { currency: true } });
    return tx.invoice.createMany({ data: rows.map((r) => ({ ...r, tenantId, currency: t.currency })), skipDuplicates: true });
  },

  createAuditLog(tx: Tx, tenantId: string, row: Omit<Prisma.AuditLogCreateManyInput, "tenantId">) {
    return tx.auditLog.create({ data: { ...row, tenantId } });
  },
};
