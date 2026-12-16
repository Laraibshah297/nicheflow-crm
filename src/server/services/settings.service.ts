import type { Prisma } from "@prisma/client";
import {
  deleteStageSchema,
  fieldDefinitionInputSchema,
  generalSettingsSchema,
  keyFromLabel,
  pipelineRenameSchema,
  reorderFieldsSchema,
  reorderStagesSchema,
  stageInputSchema,
  terminologySchema,
  type FieldDefinitionInput,
  type GeneralSettingsInput,
  type StageInput,
  type TerminologyInput,
} from "@/lib/validation/settings";
import { JsonNull, settingsRepository } from "@/server/repositories/settings.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { FieldTarget, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";

/** First free key: `base`, `base_2`, `base_3`, … */
export function uniqueKey(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base.slice(0, 44)}_${i}`)) return `${base.slice(0, 44)}_${i}`;
}

const stageStatus = (s: { isWon: boolean; isLost: boolean }) => (s.isWon ? "WON" : s.isLost ? "LOST" : "OPEN") as "OPEN" | "WON" | "LOST";

/**
 * Settings (docs/05 §3): workspace basics, terminology, pipeline stages, custom fields.
 * Authorisation (ADMIN capabilities) happens in the action layer; every write is audited.
 */
export const SettingsService = {
  // ── General ───────────────────────────────────────────────────────────────
  async general(ctx: ServiceContext) {
    const t = await settingsRepository.general(ctx.tenantId);
    if (!t) throw new NotFoundError("Workspace");
    const settings = (t.settings ?? {}) as { staffSeesAllRecords?: boolean; bookingResources?: unknown };
    return {
      name: t.name,
      timezone: t.timezone,
      currency: t.currency,
      staffSeesAllRecords: settings.staffSeesAllRecords !== false,
      bookingResources: Array.isArray(settings.bookingResources) ? settings.bookingResources.filter((r): r is string => typeof r === "string") : [],
    };
  },

  async updateGeneral(ctx: ServiceContext, raw: GeneralSettingsInput) {
    const input = generalSettingsSchema.parse(raw);
    return withTransaction(async (tx) => {
      const before = await settingsRepository.lockTenant(tx, ctx.tenantId);
      if (!before) throw new NotFoundError("Workspace");
      const prevSettings = (before.settings ?? {}) as Record<string, unknown>;
      const settings = { ...prevSettings, staffSeesAllRecords: input.staffSeesAllRecords, bookingResources: input.bookingResources };
      await settingsRepository.updateTenant(tx, ctx.tenantId, {
        name: input.name,
        timezone: input.timezone,
        currency: input.currency,
        settings: settings as Prisma.InputJsonValue,
      });
      const changes = diff(
        {
          name: before.name,
          timezone: before.timezone,
          currency: before.currency,
          staffSeesAllRecords: prevSettings.staffSeesAllRecords !== false,
          bookingResources: Array.isArray(prevSettings.bookingResources) ? prevSettings.bookingResources : [],
        },
        input,
      );
      if (Object.keys(changes).length) await AuditService.record(tx, ctx, { action: "update", resourceType: "Tenant", resourceId: ctx.tenantId, changes });
      return input;
    });
  },

  // ── Terminology ───────────────────────────────────────────────────────────
  async updateTerminology(ctx: ServiceContext, raw: TerminologyInput) {
    const terms = terminologySchema.parse(raw) as Terminology;
    return withTransaction(async (tx) => {
      const before = await settingsRepository.lockTenant(tx, ctx.tenantId);
      if (!before) throw new NotFoundError("Workspace");
      await settingsRepository.updateTenant(tx, ctx.tenantId, { terminology: terms as unknown as Prisma.InputJsonValue });
      const changes = diff(before.terminology as Record<string, unknown>, terms);
      if (Object.keys(changes).length) await AuditService.record(tx, ctx, { action: "update", resourceType: "Terminology", resourceId: ctx.tenantId, changes });
      return terms;
    });
  },

  // ── Pipelines & stages ────────────────────────────────────────────────────
  async pipelines(ctx: ServiceContext) {
    const rows = await settingsRepository.pipelines(ctx.tenantId);
    return rows.map((p) => ({
      id: p.id,
      key: p.key,
      name: p.name,
      isDefault: p.isDefault,
      stages: p.stages.map((s) => ({
        id: s.id,
        key: s.key,
        name: s.name,
        color: s.color,
        probability: s.probability,
        isWon: s.isWon,
        isLost: s.isLost,
        dealCount: s._count.deals,
      })),
    }));
  },

  async renamePipeline(ctx: ServiceContext, raw: { pipelineId: string; name: string }) {
    const input = pipelineRenameSchema.parse(raw);
    return withTransaction(async (tx) => {
      const p = await settingsRepository.pipeline(tx, ctx.tenantId, input.pipelineId);
      if (!p) throw new NotFoundError("Pipeline");
      await settingsRepository.renamePipeline(tx, ctx.tenantId, p.id, input.name);
      await AuditService.record(tx, ctx, { action: "update", resourceType: "Pipeline", resourceId: p.id, changes: diff({ name: p.name }, { name: input.name }) });
    });
  },

  async upsertStage(ctx: ServiceContext, raw: StageInput) {
    const input = stageInputSchema.parse(raw);
    // Terminal stages have fixed probabilities so the weighted forecast stays meaningful.
    const probability = input.isWon ? 100 : input.isLost ? 0 : input.probability;
    return withTransaction(async (tx) => {
      const pipeline = await settingsRepository.pipeline(tx, ctx.tenantId, input.pipelineId);
      if (!pipeline) throw new NotFoundError("Pipeline");
      for (const flag of ["isWon", "isLost"] as const) {
        const other = input[flag] && pipeline.stages.find((s) => s[flag] && s.id !== input.id);
        if (other)
          throw new ValidationError(`"${other.name}" is already the ${flag === "isWon" ? "won" : "lost"} stage. Unmark it first.`);
      }

      if (input.id) {
        const stage = pipeline.stages.find((s) => s.id === input.id);
        if (!stage) throw new NotFoundError("Stage");
        const data = { name: input.name, color: input.color, probability, isWon: input.isWon, isLost: input.isLost };
        await settingsRepository.updateStage(tx, ctx.tenantId, stage.id, data);
        let reclassified = 0;
        if (stageStatus(stage) !== stageStatus(input)) reclassified = await settingsRepository.syncDealStatus(tx, ctx.tenantId, stage.id, stageStatus(input));
        await AuditService.record(tx, ctx, {
          action: "update",
          resourceType: "PipelineStage",
          resourceId: stage.id,
          changes: { ...diff({ name: stage.name, color: stage.color, probability: stage.probability, isWon: stage.isWon, isLost: stage.isLost }, data), ...(reclassified ? { dealsReclassified: reclassified } : {}) },
        });
        return { id: stage.id, key: stage.key, reclassified };
      }

      if (pipeline.stages.length >= 20) throw new ValidationError("A pipeline can have at most 20 stages.");
      const key = uniqueKey(keyFromLabel(input.name), pipeline.stages.map((s) => s.key));
      const created = await settingsRepository.createStage(tx, ctx.tenantId, {
        pipelineId: pipeline.id,
        key,
        name: input.name,
        color: input.color,
        probability,
        isWon: input.isWon,
        isLost: input.isLost,
        position: pipeline.stages.length,
      });
      // New open stages slot in before the won/lost columns; terminal stages go last.
      const order = pipeline.stages.map((s) => s.id);
      const firstTerminal = pipeline.stages.findIndex((s) => s.isWon || s.isLost);
      order.splice(input.isWon || input.isLost || firstTerminal < 0 ? order.length : firstTerminal, 0, created.id);
      await settingsRepository.setStagePositions(tx, ctx.tenantId, pipeline.id, order);
      await AuditService.record(tx, ctx, { action: "create", resourceType: "PipelineStage", resourceId: created.id, changes: { key, name: input.name } });
      return { id: created.id, key, reclassified: 0 };
    });
  },

  async reorderStages(ctx: ServiceContext, raw: { pipelineId: string; ids: string[] }) {
    const input = reorderStagesSchema.parse(raw);
    return withTransaction(async (tx) => {
      const pipeline = await settingsRepository.pipeline(tx, ctx.tenantId, input.pipelineId);
      if (!pipeline) throw new NotFoundError("Pipeline");
      const current = pipeline.stages.map((s) => s.id);
      if (input.ids.length !== current.length || new Set(input.ids).size !== current.length || !input.ids.every((i) => current.includes(i)))
        throw new ValidationError("The stage list changed — reload and try again.");
      await settingsRepository.setStagePositions(tx, ctx.tenantId, pipeline.id, input.ids);
      await AuditService.record(tx, ctx, { action: "update", resourceType: "Pipeline", resourceId: pipeline.id, changes: { stageOrder: [current, input.ids] } });
    });
  },

  async deleteStage(ctx: ServiceContext, raw: { id: string; moveDealsToStageId?: string }) {
    const input = deleteStageSchema.parse(raw);
    return withTransaction(async (tx) => {
      const stage = await settingsRepository.stage(tx, ctx.tenantId, input.id);
      if (!stage) throw new NotFoundError("Stage");
      const pipeline = await settingsRepository.pipeline(tx, ctx.tenantId, stage.pipelineId);
      if (!pipeline) throw new NotFoundError("Pipeline");
      if (pipeline.stages.length <= 2) throw new ValidationError("A pipeline needs at least 2 stages.");
      const deals = await settingsRepository.countDealsOnStage(tx, ctx.tenantId, stage.id);
      if (deals > 0) {
        const target = pipeline.stages.find((s) => s.id === input.moveDealsToStageId && s.id !== stage.id);
        if (!target) throw new ValidationError(`Choose a stage to move this stage's ${deals} deal${deals === 1 ? "" : "s"} to.`);
        await settingsRepository.moveAllDeals(tx, ctx.tenantId, stage.id, { id: target.id, status: stageStatus(target) });
      }
      await settingsRepository.deleteStage(tx, ctx.tenantId, stage.id);
      await settingsRepository.setStagePositions(tx, ctx.tenantId, pipeline.id, pipeline.stages.filter((s) => s.id !== stage.id).map((s) => s.id));
      await AuditService.record(tx, ctx, {
        action: "delete",
        resourceType: "PipelineStage",
        resourceId: stage.id,
        changes: { key: stage.key, name: stage.name, movedDeals: deals, movedTo: input.moveDealsToStageId ?? null },
      });
      return { movedDeals: deals };
    });
  },

  // ── Custom fields ─────────────────────────────────────────────────────────
  async fields(ctx: ServiceContext) {
    const rows = await settingsRepository.fields(ctx.tenantId);
    return rows.map((f) => {
      const v = (f.validation ?? {}) as { min?: number; max?: number; pattern?: string; patternMessage?: string };
      return {
        id: f.id,
        target: f.target as FieldTarget,
        key: f.key,
        label: f.label,
        type: f.type,
        options: Array.isArray(f.options) ? (f.options as string[]) : [],
        required: f.required,
        showOnCard: f.showOnCard,
        filterable: f.filterable,
        placeholder: f.placeholder ?? undefined,
        helpText: f.helpText ?? undefined,
        section: f.section ?? undefined,
        min: v.min,
        max: v.max,
        pattern: v.pattern,
        patternMessage: v.patternMessage,
        isSystem: f.isSystem,
        archived: f.archivedAt !== null,
      };
    });
  },

  async upsertField(ctx: ServiceContext, raw: FieldDefinitionInput) {
    const input = fieldDefinitionInputSchema.parse(raw);
    const isSelect = input.type === "select" || input.type === "multiselect";
    const validation = Object.fromEntries(
      Object.entries({ min: input.min, max: input.max, pattern: input.pattern, patternMessage: input.patternMessage }).filter(([, v]) => v !== undefined),
    );
    const data = {
      label: input.label,
      required: input.required,
      showOnCard: input.showOnCard,
      filterable: input.filterable,
      placeholder: input.placeholder ?? null,
      helpText: input.helpText ?? null,
      section: input.section ?? null,
      options: isSelect ? input.options : JsonNull,
      validation: Object.keys(validation).length ? validation : JsonNull,
    };
    return withTransaction(async (tx) => {
      if (input.id) {
        const def = await settingsRepository.field(tx, ctx.tenantId, input.id);
        if (!def) throw new NotFoundError("Field");
        // Key, target and type are fixed: stored values in customData depend on them.
        if (def.type !== input.type || def.target !== input.target) throw new ValidationError("A field's type and record type can't be changed. Archive it and add a new field.");
        await settingsRepository.updateField(tx, ctx.tenantId, def.id, data);
        const before = { label: def.label, required: def.required, showOnCard: def.showOnCard, filterable: def.filterable, options: def.options ?? null, validation: def.validation ?? null, section: def.section, helpText: def.helpText, placeholder: def.placeholder };
        const after = { ...data, options: isSelect ? input.options : null, validation: Object.keys(validation).length ? validation : null };
        await AuditService.record(tx, ctx, { action: "update", resourceType: "CustomFieldDefinition", resourceId: def.id, changes: diff(before, after) });
        return { id: def.id, key: def.key };
      }
      const existing = await settingsRepository.fieldKeys(tx, ctx.tenantId, input.target);
      if (existing.length >= 150) throw new ValidationError("A record type can have at most 150 fields.");
      const key = uniqueKey(keyFromLabel(input.label), existing.map((f) => f.key));
      const created = await settingsRepository.createField(tx, ctx.tenantId, {
        ...data,
        target: input.target,
        key,
        type: input.type,
        isSystem: false,
        position: existing.reduce((m, f) => Math.max(m, f.position + 1), 0),
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "CustomFieldDefinition", resourceId: created.id, changes: { key, label: input.label, type: input.type, target: input.target } });
      return { id: created.id, key };
    });
  },

  async setFieldArchived(ctx: ServiceContext, id: string, archived: boolean) {
    return withTransaction(async (tx) => {
      const def = await settingsRepository.field(tx, ctx.tenantId, id);
      if (!def) throw new NotFoundError("Field");
      await settingsRepository.updateField(tx, ctx.tenantId, def.id, { archivedAt: archived ? new Date() : null });
      await AuditService.record(tx, ctx, { action: archived ? "archive" : "restore", resourceType: "CustomFieldDefinition", resourceId: def.id, changes: { key: def.key } });
    });
  },

  async reorderFields(ctx: ServiceContext, raw: { target: FieldTarget; ids: string[] }) {
    const input = reorderFieldsSchema.parse(raw);
    return withTransaction(async (tx) => {
      const current = await settingsRepository.fieldKeys(tx, ctx.tenantId, input.target);
      if (input.ids.length > current.length) throw new ValidationError("The field list changed — reload and try again.");
      await settingsRepository.setFieldPositions(tx, ctx.tenantId, input.target, input.ids);
    });
  },
};

export type SettingsPipeline = Awaited<ReturnType<typeof SettingsService.pipelines>>[number];
export type SettingsField = Awaited<ReturnType<typeof SettingsService.fields>>[number];
export type GeneralSettings = Awaited<ReturnType<typeof SettingsService.general>>;
