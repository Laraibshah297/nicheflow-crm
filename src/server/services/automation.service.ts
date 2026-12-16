import { allDayInstant } from "@/lib/tasks";
import type { Prisma } from "@prisma/client";
import { matchesConditions } from "@/lib/automation-match";
import { addDaysIso, todayIn } from "@/lib/kpi";
import {
  automationActionSchema,
  automationInputSchema,
  automationTriggerSchema,
  keyFromLabel,
  type AutomationActionData,
  type AutomationInput,
  type AutomationTriggerData,
} from "@/lib/validation/settings";
import { auditRepository } from "@/server/repositories/audit.repository";
import { automationRepository } from "@/server/repositories/automation.repository";
import { taskRepository } from "@/server/repositories/task.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import type { NicheKey, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { enqueueEvent, toJson, type EventActor, type EventScope } from "./webhook-outbox";
import { uniqueKey } from "./settings.service";

type Row = { id: string; key: string; name: string; trigger: unknown; action: unknown };
type Subject = { entityId?: string | null; dealId?: string | null; ownerId?: string | null };
type Scope = EventScope & { actorId: string | null; timezone?: string };

const parse = (row: Row) => {
  const trigger = automationTriggerSchema.safeParse(row.trigger);
  const action = automationActionSchema.safeParse(row.action);
  return trigger.success && action.success ? { trigger: trigger.data, action: action.data } : null;
};

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);

/** Perform one automation action inside `tx`; returns what happened for the audit row. */
async function perform(tx: Tx, scope: Scope, row: Row, action: AutomationActionData, subject: Subject, data: Record<string, unknown>, triggerEvent?: string) {
  if (action.type === "emit_webhook") {
    // The core already emitted `triggerEvent`; re-emitting the same name would double-deliver.
    if (action.event === triggerEvent) return { skipped: "same event as trigger" };
    const r = await enqueueEvent(tx, scope, action.event, { ...data, automation: { key: row.key, name: row.name } });
    return { event: action.event, queued: r.queued };
  }
  // All-day task on the local calendar day N days from now (12:00 UTC convention, see lib/tasks).
  const due = allDayInstant(addDaysIso(todayIn(scope.timezone ?? "UTC"), action.dueInDays));
  const task = await taskRepository.create(tx, scope.tenantId, {
    title: action.title,
    priority: action.priority,
    dueAt: due,
    dueAllDay: true,
    assigneeId: subject.ownerId ?? scope.actorId,
    entityId: subject.entityId ?? null,
    dealId: subject.dealId ?? null,
    description: `Created by automation "${row.name}".`,
  });
  return { taskId: task.id };
}

/**
 * Automations engine (docs/02 §3.5). Event triggers run inside the business transaction that
 * emitted the event (so they commit or roll back with it); `date_field_due` triggers run from the
 * daily cron and are de-duplicated per (automation, record, local day) by AutomationRun.
 */
export const AutomationService = {
  async onEvent(tx: Tx, ctx: EventActor, event: string, data: Record<string, unknown>) {
    const rows = await automationRepository.forEvent(tx, ctx.tenantId, event);
    if (!rows.length) return 0;
    const today = todayIn(ctx.timezone ?? "UTC");
    const deal = obj(data.deal);
    const entity = obj(data.entity);
    const stageKey = str(obj(data.toStage)?.key) ?? str(obj(data.stage)?.key);
    let pipelineKey: string | null | undefined;
    let fired = 0;
    for (const row of rows) {
      const parsed = parse(row);
      if (!parsed || parsed.trigger.type !== "event") continue;
      const t = parsed.trigger;
      if (t.stageKey && t.stageKey !== stageKey) continue;
      if (t.pipelineKey) {
        const pid = str(deal?.pipelineId);
        if (pipelineKey === undefined) pipelineKey = pid ? await automationRepository.pipelineKey(tx, ctx.tenantId, pid) : null;
        if (t.pipelineKey !== pipelineKey) continue;
      }
      const subjectData = (deal ? obj(deal.customData) : null) ?? obj(entity?.customData);
      if (!matchesConditions(t.where, subjectData, today)) continue;
      const subject: Subject = { dealId: str(deal?.id), entityId: str(entity?.id) ?? str(deal?.entityId), ownerId: str(deal?.ownerId) ?? str(entity?.ownerId) };
      const result = await perform(tx, { ...ctx, actorId: ctx.membershipId }, row, parsed.action, subject, data, event);
      await auditRepository.record(tx, ctx.tenantId, {
        actorId: ctx.membershipId,
        action: "run",
        resourceType: "Automation",
        resourceId: row.id,
        changes: toJson({ trigger: event, subject, result }),
      });
      fired++;
    }
    return fired;
  },

  /** Daily sweep for date_field_due automations. Idempotent: safe to run several times a day. */
  async runDaily(now = new Date(), opts: { tenantIds?: string[] } = {}) {
    const automations = await automationRepository.dueDateAutomations(opts.tenantIds);
    const stats = { automations: automations.length, matched: 0, fired: 0, errors: 0 };
    for (const a of automations) {
      const parsed = parse(a);
      if (!parsed || parsed.trigger.type !== "date_field_due") continue;
      const { trigger, action } = parsed;
      const today = todayIn(a.tenant.timezone, now);
      // offsetDays -14 = "14 days before the date": today + 14 is the date we're looking for.
      const dueOn = addDaysIso(today, -trigger.offsetDays);
      const records = await automationRepository.recordsDueOn(a.tenantId, trigger.target, trigger.fieldKey, dueOn);
      stats.matched += records.length;
      const scope: Scope = {
        tenantId: a.tenantId,
        slug: a.tenant.slug,
        niche: a.tenant.nicheKey as NicheKey,
        terminology: a.tenant.terminology as Terminology,
        actorId: null,
        timezone: a.tenant.timezone,
      };
      for (const r of records) {
        try {
          await withTransaction(async (tx) => {
            if (!(await automationRepository.claimRun(tx, a.tenantId, a.id, trigger.target, r.id, today))) return;
            const record = { id: r.id, name: r.name, customData: r.customData };
            const data = {
              ...(trigger.target === "DEAL" ? { deal: { ...record, entityId: r.entityId } } : { entity: record }),
              field: { key: trigger.fieldKey },
              dueDate: r.dueValue,
              daysUntilDue: -trigger.offsetDays,
            };
            const subject: Subject = trigger.target === "DEAL" ? { dealId: r.id, entityId: r.entityId, ownerId: r.ownerId } : { entityId: r.id, ownerId: r.ownerId };
            const result = await perform(tx, scope, a, action, subject, data);
            await auditRepository.record(tx, a.tenantId, {
              actorId: null,
              action: "run",
              resourceType: "Automation",
              resourceId: a.id,
              changes: toJson({ trigger: "date_field_due", firedOn: today, subject, result }),
            });
            stats.fired++;
          });
        } catch (e) {
          stats.errors++;
          console.error("[automations] daily run failed", { automationId: a.id, recordId: r.id, error: e instanceof Error ? e.message : e });
        }
      }
    }
    return stats;
  },

  // ── Settings CRUD ─────────────────────────────────────────────────────────
  async list(ctx: ServiceContext, now = new Date()) {
    const [rows, activity] = await Promise.all([
      automationRepository.list(ctx.tenantId),
      automationRepository.activity(ctx.tenantId, new Date(now.getTime() - 30 * 86_400_000)),
    ]);
    return rows.map((r) => {
      const parsed = parse(r);
      const act = activity.get(r.id);
      return {
        id: r.id,
        key: r.key,
        name: r.name,
        enabled: r.enabled,
        trigger: (parsed?.trigger ?? null) as AutomationTriggerData | null,
        action: (parsed?.action ?? null) as AutomationActionData | null,
        invalid: !parsed,
        lastRunAt: act?.lastRunAt?.toISOString() ?? null,
        runs30d: act?.runs30d ?? 0,
      };
    });
  },

  async upsert(ctx: ServiceContext, raw: AutomationInput) {
    const input = automationInputSchema.parse(raw);
    const data = {
      name: input.name,
      trigger: input.trigger as unknown as Prisma.InputJsonValue,
      action: input.action as unknown as Prisma.InputJsonValue,
      enabled: input.enabled,
    };
    return withTransaction(async (tx) => {
      if (input.id) {
        const row = await automationRepository.find(tx, ctx.tenantId, input.id);
        if (!row) throw new NotFoundError("Automation");
        await automationRepository.update(tx, ctx.tenantId, row.id, data);
        await AuditService.record(tx, ctx, {
          action: "update",
          resourceType: "Automation",
          resourceId: row.id,
          changes: diff({ name: row.name, trigger: row.trigger, action: row.action, enabled: row.enabled }, data),
        });
        return { id: row.id };
      }
      const keys = await automationRepository.keys(tx, ctx.tenantId);
      if (keys.length >= 50) throw new ValidationError("A workspace can have at most 50 automations.");
      const created = await automationRepository.create(tx, ctx.tenantId, { ...data, key: uniqueKey(keyFromLabel(input.name), keys) });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Automation", resourceId: created.id, changes: { name: input.name } });
      return { id: created.id };
    });
  },

  async setEnabled(ctx: ServiceContext, id: string, enabled: boolean) {
    return withTransaction(async (tx) => {
      const row = await automationRepository.find(tx, ctx.tenantId, id);
      if (!row) throw new NotFoundError("Automation");
      await automationRepository.update(tx, ctx.tenantId, id, { enabled });
      await AuditService.record(tx, ctx, { action: "update", resourceType: "Automation", resourceId: id, changes: { enabled: [row.enabled, enabled] } });
    });
  },

  async remove(ctx: ServiceContext, id: string) {
    return withTransaction(async (tx) => {
      const row = await automationRepository.find(tx, ctx.tenantId, id);
      if (!row) throw new NotFoundError("Automation");
      await automationRepository.remove(tx, ctx.tenantId, id);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Automation", resourceId: id, changes: { name: row.name, key: row.key } });
    });
  },
};

export type AutomationRowView = Awaited<ReturnType<typeof AutomationService.list>>[number];
