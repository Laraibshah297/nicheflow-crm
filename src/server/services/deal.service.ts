import type { Deal, PipelineStage } from "@prisma/client";
import { parseCustomFilters } from "@/lib/custom-filters";
import { POSITION_STEP, positionBetween, spacedPositions } from "@/lib/fractional";
import { can, ForbiddenError } from "@/lib/rbac";
import {
  BOARD_LIMIT, buildDealFormSchema, moveDealSchema, quickAddDealSchema,
  type DealInput, type MoveDealInput, type QuickAddDealInput,
} from "@/lib/validation/deals";
import { activityRepository } from "@/server/repositories/activity.repository";
import { configRepository } from "@/server/repositories/config.repository";
import { dealRepository } from "@/server/repositories/deal.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { pipelineRepository } from "@/server/repositories/pipeline.repository";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { PlanService } from "./plan.service";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { ownerScope } from "./visibility";
import { toJson, WebhookService } from "./webhook.service";
import { NotificationService } from "./notification.service";

type Params = Record<string, string | string[] | undefined>;
type StageRow = Pick<PipelineStage, "id" | "key" | "name" | "pipelineId" | "isWon" | "isLost" | "probability">;

const one = (params: Params, k: string) => (Array.isArray(params[k]) ? params[k]?.[0] : params[k]) as string | undefined;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const memberName = (m: { user: { name: string | null; email: string } } | null | undefined) =>
  m ? (m.user.name ?? m.user.email) : null;

async function dealDefs(tenantId: string) {
  return (await configRepository.fieldDefinitions(tenantId)).filter((d) => d.target === "DEAL");
}

const statusFor = (stage: Pick<StageRow, "isWon" | "isLost">) => (stage.isWon ? "WON" : stage.isLost ? "LOST" : "OPEN") as Deal["status"];

/** Public shapes for webhook payloads (docs/05 §5). */
const dealPayload = (d: Deal) => ({
  id: d.id, title: d.title, value: d.value.toString(), status: d.status, pipelineId: d.pipelineId, stageId: d.stageId,
  entityId: d.entityId, ownerId: d.ownerId, expectedCloseAt: iso(d.expectedCloseAt), closedAt: iso(d.closedAt), customData: d.customData,
});
const stagePayload = (s: StageRow) => ({ id: s.id, key: s.key, name: s.name, isWon: s.isWon, isLost: s.isLost, probability: s.probability });
const entityPayload = (e: { id: string; name: string; email: string | null; phone: string | null }) => ({ id: e.id, name: e.name, email: e.email, phone: e.phone });

/**
 * Fractional position for a card dropped into `stageId` after `beforeId` / before `afterId`.
 * Reads the column inside the transaction, so a stale client still gets a sensible slot:
 * neighbours that moved away are ignored, and the column is re-spaced when gaps run out.
 */
async function placeInColumn(tx: Tx, tenantId: string, stageId: string, dealId: string, beforeId: string | null, afterId: string | null) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const column = await dealRepository.column(tx, tenantId, stageId, dealId);
    let index = column.length; // default: bottom
    const b = beforeId ? column.findIndex((c) => c.id === beforeId) : -1;
    const a = afterId ? column.findIndex((c) => c.id === afterId) : -1;
    if (b >= 0) index = b + 1;
    else if (a >= 0) index = a;
    else if (afterId && !beforeId) index = 0; // "drop at top" whose old neighbour is gone

    const pos = positionBetween(column[index - 1]?.position, column[index]?.position);
    if (pos !== null) return pos;
    await dealRepository.setPositions(tx, tenantId, column.map((c, i) => ({ id: c.id, position: spacedPositions(column.length)[i] })));
  }
  throw new Error("Could not place card"); // unreachable: a re-spaced column always has room
}

/** Stage transition side effects shared by board moves and form edits. */
async function changeStage(tx: Tx, ctx: ServiceContext, before: Deal, from: StageRow, to: StageRow, position: number) {
  const status = statusFor(to);
  const closedAt = status === "OPEN" ? null : before.status === status && before.closedAt ? before.closedAt : new Date();
  const after = await dealRepository.update(tx, ctx.tenantId, before.id, { stageId: to.id, position, status, closedAt });
  if (!after) throw new NotFoundError(ctx.terminology.deal.singular);

  await activityRepository.create(tx, ctx.tenantId, {
    type: "STAGE_CHANGE",
    dealId: after.id,
    entityId: after.entityId,
    authorId: ctx.membershipId,
    body: `Moved from ${from.name} to ${to.name}`,
    meta: toJson({ fromStageId: from.id, toStageId: to.id, from: from.key, to: to.key }),
  });
  await AuditService.record(tx, ctx, {
    action: "stage_change",
    resourceType: "Deal",
    resourceId: after.id,
    changes: { stage: [from.key, to.key], ...(before.status !== status ? { status: [before.status, status] } : {}) },
  });

  const entity = await entityRepository.findById(ctx.tenantId, after.entityId, tx);
  const base = { deal: dealPayload(after), entity: entity ? entityPayload(entity) : null };
  await WebhookService.emit(tx, ctx, "stage.changed", {
    ...base, fromStage: stagePayload(from), toStage: stagePayload(to), movedBy: { membershipId: ctx.membershipId, role: ctx.role },
  });
  if (status !== "OPEN" && before.status !== status) {
    await WebhookService.emit(tx, ctx, status === "WON" ? "deal.won" : "deal.lost", { ...base, stage: stagePayload(to) });
  }
  return after;
}

/** Tell a deal's new owner (not when you assign it to yourself). */
async function notifyDealOwner(tx: Tx, ctx: ServiceContext, d: Deal, entityName: string | null) {
  if (!d.ownerId) return;
  const t = ctx.terminology;
  const facts: Array<[string, string]> = [];
  if (entityName) facts.push([t.entity.singular, entityName]);
  facts.push(["Value", d.value.toString()]);
  await NotificationService.notify(tx, {
    tenantId: ctx.tenantId, actorMembershipId: ctx.membershipId, membershipId: d.ownerId, type: "deal.assigned",
    title: `${t.deal.singular} assigned to you: ${d.title}`,
    path: `/w/${ctx.slug}/pipeline?open=${d.id}`,
    facts,
    ctaLabel: `Open ${t.deal.singular.toLowerCase()}`,
  });
}

async function requireStage(tx: Tx, ctx: ServiceContext, stageId: string) {
  const stage = await pipelineRepository.findStage(ctx.tenantId, stageId, tx);
  if (!stage) throw new ValidationError("That stage doesn't exist in this workspace.");
  return stage;
}

async function requireVisibleEntity(tx: Tx, ctx: ServiceContext, entityId: string, scope: string | undefined) {
  const entity = await entityRepository.findById(ctx.tenantId, entityId, tx);
  if (!entity || (scope && entity.ownerId !== scope)) throw new NotFoundError(ctx.terminology.entity.singular);
  return entity;
}

async function assertMember(tx: Tx, ctx: ServiceContext, membershipId: string | null | undefined) {
  if (membershipId && !(await tenantRepository.isMember(tx, ctx.tenantId, membershipId))) {
    throw new ValidationError("Owner must be a member of this workspace.");
  }
}

/** List/REST/CSV filters from URL params: pipeline, stage, status, entityId, owner=me, q, f.<key>. */
async function pageFilters(ctx: ServiceContext, params: Params) {
  const [defs, scope] = await Promise.all([dealDefs(ctx.tenantId), ownerScope(ctx)]);
  const status = one(params, "status");
  return {
    pipelineKey: one(params, "pipeline")?.slice(0, 60),
    stageKey: one(params, "stage")?.slice(0, 60),
    status: status === "OPEN" || status === "WON" || status === "LOST" ? (status as "OPEN" | "WON" | "LOST") : undefined,
    entityId: one(params, "entityId")?.slice(0, 40),
    ownerId: scope ?? (one(params, "owner") === "me" ? ctx.membershipId : undefined),
    q: one(params, "q")?.slice(0, 100),
    filters: parseCustomFilters(params, defs),
  };
}

/** Rows per page in the deals list view. */
export const DEAL_LIST_PAGE = 50;

export const DealService = {
  /** REST list: `pipeline`, `stage` (keys), `status`, `entityId`, `f.<key>[.op]` custom filters. */
  async page(ctx: ServiceContext, params: Params, p: { cursor?: string; limit: number }) {
    const rows = await dealRepository.page(ctx.tenantId, { ...(await pageFilters(ctx, params)), cursor: p.cursor, limit: p.limit + 1 });
    const page = rows.slice(0, p.limit);
    return {
      items: page.map((d) => ({
        id: d.id, title: d.title, value: d.value.toFixed(2), status: d.status,
        pipeline: d.pipeline, stage: d.stage, entity: d.entity, owner: d.owner ? { id: d.owner.id, name: memberName(d.owner) } : null,
        expectedCloseAt: d.expectedCloseAt?.toISOString().slice(0, 10) ?? null, closedAt: d.closedAt?.toISOString() ?? null,
        customData: (d.customData ?? {}) as Record<string, unknown>, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
      })),
      nextCursor: rows.length > p.limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  },

  /** List view for one pipeline (`?pipeline`, default otherwise): a cursor page + totals of the whole filtered set. */
  async listView(ctx: ServiceContext, params: Params) {
    const pipeline = await pipelineRepository.findForBoard(ctx.tenantId, one(params, "pipeline")?.slice(0, 60));
    if (!pipeline) return null;
    const scoped = { ...params, pipeline: pipeline.key };
    const [page, totals] = await Promise.all([
      DealService.page(ctx, scoped, { cursor: one(params, "cursor")?.slice(0, 40), limit: DEAL_LIST_PAGE }),
      DealService.pageTotals(ctx, scoped),
    ]);
    return {
      pipeline: { id: pipeline.id, key: pipeline.key, name: pipeline.name, firstStageId: pipeline.stages[0]?.id },
      ...page,
      totals,
    };
  },

  /** Count + value of the filtered list (list view header). */
  async pageTotals(ctx: ServiceContext, params: Params) {
    return dealRepository.pageTotals(ctx.tenantId, await pageFilters(ctx, params));
  },

  /** Stage id from stable keys: `stageKey` within `pipelineKey` (default pipeline when omitted; first stage when no stageKey). */
  async resolveStage(ctx: ServiceContext, p: { pipelineKey?: string; pipelineId?: string; stageKey?: string }) {
    const pipelines = await pipelineRepository.withStages(ctx.tenantId);
    const pipeline = p.pipelineId
      ? pipelines.find((x) => x.id === p.pipelineId)
      : p.pipelineKey
        ? pipelines.find((x) => x.key === p.pipelineKey)
        : (pipelines.find((x) => x.isDefault) ?? pipelines[0]);
    if (!pipeline) throw new ValidationError(`Unknown pipeline "${p.pipelineKey ?? ""}".`);
    const stage = p.stageKey ? pipeline.stages.find((s) => s.key === p.stageKey) : pipeline.stages[0];
    if (!stage) throw new ValidationError(`Unknown stage "${p.stageKey ?? ""}" in pipeline "${pipeline.key}".`);
    return stage.id;
  },

  pipelinesWithStages: (ctx: ServiceContext) => pipelineRepository.withStages(ctx.tenantId),

  /**
   * Board for one pipeline (`?pipeline=<key>`, default pipeline otherwise) with search, owner and
   * DEAL custom-field filters. Dates are ISO strings: the DTO is also served as JSON to the client.
   */
  async board(ctx: ServiceContext, params: Params) {
    const pipeline = await pipelineRepository.findForBoard(ctx.tenantId, one(params, "pipeline")?.slice(0, 60));
    if (!pipeline) return null;
    const [defs, scope] = await Promise.all([dealDefs(ctx.tenantId), ownerScope(ctx)]);
    const filters = parseCustomFilters(params, defs);
    const { items, truncated } = await dealRepository.board(ctx.tenantId, {
      pipelineId: pipeline.id,
      q: one(params, "q")?.slice(0, 100),
      ownerId: scope ?? (one(params, "owner") === "me" ? ctx.membershipId : undefined),
      filters,
      limit: BOARD_LIMIT,
    });
    const cardKeys = defs.filter((d) => d.showOnCard).map((d) => d.key);
    const requiredKeys = defs.filter((d) => d.required).map((d) => d.key);
    const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

    return {
      pipeline: { id: pipeline.id, key: pipeline.key, name: pipeline.name },
      stages: pipeline.stages.map((s) => ({
        id: s.id, key: s.key, name: s.name, color: s.color, probability: s.probability, isWon: s.isWon, isLost: s.isLost,
      })),
      deals: items.map((d) => {
        const data = (d.customData ?? {}) as Record<string, unknown>;
        return {
          id: d.id,
          title: d.title,
          value: Number(d.value),
          stageId: d.stageId,
          status: d.status,
          entity: { id: d.entity.id, name: d.entity.name },
          owner: d.owner ? { id: d.owner.id, name: memberName(d.owner) ?? "" } : null,
          expectedCloseAt: iso(d.expectedCloseAt),
          customData: Object.fromEntries(cardKeys.filter((k) => !isEmpty(data[k])).map((k) => [k, data[k]])),
          incomplete: requiredKeys.some((k) => isEmpty(data[k])),
          openTasks: d._count.tasks,
        };
      }),
      truncated,
      activeFilters: filters,
      generatedAt: Date.now(),
    };
  },

  pipelines: (ctx: ServiceContext) => pipelineRepository.list(ctx.tenantId),

  /** Drawer DTO (Decimals → numbers so it can cross into client components). */
  /** Picker options for forms that link to a deal (bookings, invoices). */
  async forEntity(ctx: ServiceContext, entityId: string) {
    const rows = await dealRepository.forEntity(ctx.tenantId, entityId, await ownerScope(ctx));
    return rows.map((d) => ({ id: d.id, title: d.title, status: d.status, value: Number(d.value) }));
  },

  async detail(ctx: ServiceContext, id: string) {
    const d = await dealRepository.findDetail(ctx.tenantId, id, await ownerScope(ctx));
    if (!d) return null;
    return {
      id: d.id,
      title: d.title,
      value: Number(d.value),
      status: d.status,
      entityId: d.entityId,
      entity: d.entity,
      pipeline: d.pipeline,
      stage: { id: d.stage.id, key: d.stage.key, name: d.stage.name, color: d.stage.color, probability: d.stage.probability, isWon: d.stage.isWon, isLost: d.stage.isLost },
      stageId: d.stageId,
      ownerId: d.ownerId,
      owner: memberName(d.owner),
      expectedCloseAt: d.expectedCloseAt,
      closedAt: d.closedAt,
      customData: (d.customData ?? {}) as Record<string, unknown>,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      bookings: d.bookings.map((b) => ({ id: b.id, title: b.title, startsAt: b.startsAt, endsAt: b.endsAt, resource: b.resource, status: b.status })),
      invoices: d.invoices.map((i) => ({ id: i.id, kind: i.kind, number: i.number, status: i.status, total: Number(i.total), issuedAt: i.issuedAt })),
      activities: d.activities.map((a) => ({
        id: a.id, type: a.type, body: a.body, meta: a.meta as Record<string, unknown>, occurredAt: a.occurredAt,
        author: a.author ? (a.author.user.name ?? a.author.user.email) : null, dealTitle: null,
      })),
      tasks: d.tasks.map((t) => ({
        id: t.id, title: t.title, dueAt: t.dueAt, dueAllDay: t.dueAllDay, completedAt: t.completedAt, priority: t.priority, assignee: memberName(t.assignee),
      })),
    };
  },

  async create(ctx: ServiceContext, raw: DealInput) {
    const input = buildDealFormSchema(await dealDefs(ctx.tenantId)).parse(raw);
    const scope = await ownerScope(ctx);
    const ownerId = input.ownerId || ctx.membershipId;
    return withTransaction(async (tx) => {
      const stage = await requireStage(tx, ctx, input.stageId);
      const entity = await requireVisibleEntity(tx, ctx, input.entityId, scope);
      await assertMember(tx, ctx, ownerId);
      await dealRepository.lockStage(tx, ctx.tenantId, stage.id);
      const last = await dealRepository.edgePosition(tx, ctx.tenantId, stage.id, "last");
      const status = statusFor(stage);
      const deal = await dealRepository.create(tx, ctx.tenantId, {
        pipelineId: stage.pipelineId,
        stageId: stage.id,
        entityId: entity.id,
        title: input.title,
        value: input.value,
        status,
        closedAt: status === "OPEN" ? null : new Date(),
        position: (last ?? 0) + POSITION_STEP,
        ownerId,
        expectedCloseAt: input.expectedCloseAt ? new Date(`${input.expectedCloseAt}T12:00:00Z`) : null,
        customData: toJson(input.customData),
      });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM", dealId: deal.id, entityId: entity.id, authorId: ctx.membershipId,
        body: `${ctx.terminology.deal.singular} created in ${stage.name}`,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Deal", resourceId: deal.id });
      await WebhookService.emit(tx, ctx, "deal.created", { deal: dealPayload(deal), entity: entityPayload(entity), stage: stagePayload(stage) });
      if (deal.ownerId) await notifyDealOwner(tx, ctx, deal, entity.name);
      return deal;
    });
  },

  async update(ctx: ServiceContext, id: string, raw: DealInput) {
    const input = buildDealFormSchema(await dealDefs(ctx.tenantId)).parse(raw);
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await dealRepository.findById(ctx.tenantId, id, tx, scope);
      if (!before) throw new NotFoundError(ctx.terminology.deal.singular);
      const ownerId = input.ownerId || before.ownerId;
      if (ownerId !== before.ownerId && !can(ctx.role, "records.reassign")) throw new ForbiddenError("Only managers can reassign records.");
      await assertMember(tx, ctx, ownerId);
      if (input.entityId !== before.entityId) await requireVisibleEntity(tx, ctx, input.entityId, scope);

      const customData = { ...((before.customData ?? {}) as Record<string, unknown>), ...input.customData };
      let after = await dealRepository.update(tx, ctx.tenantId, id, {
        title: input.title,
        entityId: input.entityId,
        value: input.value,
        ownerId,
        expectedCloseAt: input.expectedCloseAt ? new Date(`${input.expectedCloseAt}T12:00:00Z`) : null,
        customData: toJson(customData),
      });
      if (!after) throw new NotFoundError(ctx.terminology.deal.singular);

      const pick = (d: Deal) => ({
        title: d.title, entityId: d.entityId, value: d.value.toString(), ownerId: d.ownerId, expectedCloseAt: iso(d.expectedCloseAt),
      });
      const changes = {
        ...diff(pick(before), pick(after)),
        ...Object.fromEntries(
          Object.entries(diff(before.customData as Record<string, unknown>, customData)).map(([k, v]) => [`customData.${k}`, v]),
        ),
      };
      if (Object.keys(changes).length) {
        await AuditService.record(tx, ctx, { action: "update", resourceType: "Deal", resourceId: id, changes });
      }
      if (after.ownerId && after.ownerId !== before.ownerId) await notifyDealOwner(tx, ctx, after, null);

      // Stage picked in the form: same rules and events as a board move (card goes to the bottom).
      if (input.stageId !== before.stageId) {
        const [from, to] = await Promise.all([requireStage(tx, ctx, before.stageId), requireStage(tx, ctx, input.stageId)]);
        if (to.pipelineId !== before.pipelineId) throw new ValidationError("A card can only move between stages of its own pipeline.");
        await dealRepository.lockStage(tx, ctx.tenantId, to.id);
        const position = await placeInColumn(tx, ctx.tenantId, to.id, id, null, null);
        after = await changeStage(tx, ctx, after, from, to, position);
      }
      return after;
    });
  },

  /** Board drag-and-drop (docs/02 §4). Same column = reorder only; new column = stage change. */
  async move(ctx: ServiceContext, raw: MoveDealInput) {
    const input = moveDealSchema.parse(raw);
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const deal = await dealRepository.findById(ctx.tenantId, input.dealId, tx, scope);
      if (!deal) throw new NotFoundError(ctx.terminology.deal.singular);
      const to = await pipelineRepository.findStage(ctx.tenantId, input.toStageId, tx);
      if (!to) throw new NotFoundError("Stage");
      if (to.pipelineId !== deal.pipelineId) throw new ValidationError("A card can only move between stages of its own pipeline.");

      await dealRepository.lockStage(tx, ctx.tenantId, to.id);
      const position = await placeInColumn(tx, ctx.tenantId, to.id, deal.id, input.beforeId, input.afterId);
      if (to.id === deal.stageId) {
        const after = await dealRepository.update(tx, ctx.tenantId, deal.id, { position });
        if (!after) throw new NotFoundError(ctx.terminology.deal.singular);
        return { deal: after, stageChanged: false };
      }
      const from = await requireStage(tx, ctx, deal.stageId);
      return { deal: await changeStage(tx, ctx, deal, from, to, position), stageChanged: true };
    });
  },

  /** Column quick-add: name + phone (+ value). Reuses an existing record with the same phone. */
  async quickAdd(ctx: ServiceContext, raw: QuickAddDealInput) {
    const input = quickAddDealSchema.parse(raw);
    return withTransaction(async (tx) => {
      const stage = await requireStage(tx, ctx, input.stageId);
      const phone = input.phone ? input.phone.replace(/[\s()-]/g, "") : "";
      let entity = phone ? await entityRepository.findByPhone(tx, ctx.tenantId, phone) : null;
      const reused = Boolean(entity);
      if (!entity) {
        await PlanService.assertRoom(tx, ctx.tenantId, "records");
        entity = await entityRepository.create(tx, ctx.tenantId, {
          kind: "PERSON", name: input.name, phone: phone || null, ownerId: ctx.membershipId, source: "quick_add", customData: {},
        });
        await activityRepository.create(tx, ctx.tenantId, {
          type: "SYSTEM", entityId: entity.id, authorId: ctx.membershipId, body: `${ctx.terminology.entity.singular} created`,
        });
        await AuditService.record(tx, ctx, { action: "create", resourceType: "Entity", resourceId: entity.id });
        await WebhookService.emit(tx, ctx, "entity.created", { entity: { ...entityPayload(entity), kind: entity.kind, tags: entity.tags, customData: {} } });
      }
      await dealRepository.lockStage(tx, ctx.tenantId, stage.id);
      const last = await dealRepository.edgePosition(tx, ctx.tenantId, stage.id, "last");
      const status = statusFor(stage);
      const deal = await dealRepository.create(tx, ctx.tenantId, {
        pipelineId: stage.pipelineId,
        stageId: stage.id,
        entityId: entity.id,
        title: input.name,
        value: input.value ?? 0,
        status,
        closedAt: status === "OPEN" ? null : new Date(),
        position: (last ?? 0) + POSITION_STEP,
        ownerId: ctx.membershipId,
        customData: {},
      });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM", dealId: deal.id, entityId: entity.id, authorId: ctx.membershipId,
        body: `${ctx.terminology.deal.singular} created in ${stage.name}`,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Deal", resourceId: deal.id, changes: { via: "quick_add" } });
      await WebhookService.emit(tx, ctx, "deal.created", { deal: dealPayload(deal), entity: entityPayload(entity), stage: stagePayload(stage) });
      return { deal, entity, reusedEntity: reused };
    });
  },

  async remove(ctx: ServiceContext, id: string) {
    if (!can(ctx.role, "records.delete")) throw new ForbiddenError();
    return withTransaction(async (tx) => {
      if (!(await dealRepository.softDelete(tx, ctx.tenantId, id))) throw new NotFoundError(ctx.terminology.deal.singular);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Deal", resourceId: id });
    });
  },
};

export type Board = NonNullable<Awaited<ReturnType<typeof DealService.board>>>;
export type BoardCard = Board["deals"][number];
export type BoardStage = Board["stages"][number];
export type DealDetail = NonNullable<Awaited<ReturnType<typeof DealService.detail>>>;
