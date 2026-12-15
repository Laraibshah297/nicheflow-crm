import { configRepository } from "@/server/repositories/config.repository";
import { overviewRepository } from "@/server/repositories/overview.repository";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import type { FieldTarget, FieldType, FieldValidation, NicheKey } from "@/types/blueprint";

/** Structural subset of TenantContext — keeps services free of next/* imports. */
export type TenantScope = { tenantId: string };

export type WorkspaceField = {
  id: string;
  target: FieldTarget;
  key: string;
  label: string;
  type: FieldType;
  validation: FieldValidation | null;
  placeholder: string | null;
  helpText: string | null;
  options: string[];
  required: boolean;
  section: string | null;
  showOnCard: boolean;
  filterable: boolean;
};

export const WorkspaceService = {
  /** Serializable config handed to <NicheProvider>. */
  async getConfig(ctx: TenantScope) {
    const [pipelines, fields, bookingResources, members] = await Promise.all([
      configRepository.pipelinesWithStages(ctx.tenantId),
      configRepository.fieldDefinitions(ctx.tenantId),
      configRepository.bookingResources(ctx.tenantId),
      tenantRepository.listMembers(ctx.tenantId),
    ]);
    return {
      pipelines: pipelines.map((p) => ({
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
        })),
      })),
      fields: fields.map<WorkspaceField>((f) => ({
        id: f.id,
        target: f.target,
        key: f.key,
        label: f.label,
        type: f.type,
        validation: (f.validation ?? null) as FieldValidation | null,
        placeholder: f.placeholder,
        helpText: f.helpText,
        options: Array.isArray(f.options) ? (f.options as string[]) : [],
        required: f.required,
        section: f.section,
        showOnCard: f.showOnCard,
        filterable: f.filterable,
      })),
      bookingResources,
      members: members.map((m) => ({ id: m.id, name: m.user.name ?? m.user.email, role: m.role })),
    };
  },

  async getOverview(ctx: TenantScope) {
    const [counts, totals, pipelines] = await Promise.all([
      overviewRepository.counts(ctx.tenantId),
      overviewRepository.stageTotals(ctx.tenantId),
      configRepository.pipelinesWithStages(ctx.tenantId),
    ]);
    const byStage = new Map(totals.map((t) => [t.stageId, t]));
    return {
      counts,
      pipelines: pipelines.map((p) => ({
        id: p.id,
        name: p.name,
        stages: p.stages.map((s) => ({
          id: s.id,
          name: s.name,
          color: s.color,
          isWon: s.isWon,
          isLost: s.isLost,
          count: byStage.get(s.id)?._count._all ?? 0,
          value: Number(byStage.get(s.id)?._sum.value ?? 0),
        })),
      })),
    };
  },

  async listForUser(userId: string) {
    const rows = await tenantRepository.listForUser(userId);
    return rows.map((m) => ({
      slug: m.tenant.slug,
      name: m.tenant.name,
      niche: m.tenant.nicheKey as NicheKey,
      role: m.role,
    }));
  },
};

export type WorkspaceConfig = Awaited<ReturnType<typeof WorkspaceService.getConfig>>;
export type WorkspaceSummary = Awaited<ReturnType<typeof WorkspaceService.listForUser>>[number];
