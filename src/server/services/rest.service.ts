import { z } from "zod";
import type { InvoiceKind, InvoiceStatus } from "@prisma/client";
import { ActivityService } from "./activity.service";
import { BookingService, type BookingView } from "./booking.service";
import { DealService } from "./deal.service";
import { EntityService } from "./entity.service";
import { NotFoundError } from "./errors";
import { InvoiceService } from "./invoice.service";
import { TaskService } from "./task.service";
import type { ApiContext } from "./api-key.service";

/**
 * REST v1 resource operations (docs/05 §4). Thin adapters over the domain services: they accept
 * partial PATCH bodies by merging onto the current record, resolve stable keys (pipeline/stage) to
 * ids, and serialise to the public JSON shapes. All RBAC, visibility, validation, audit and events
 * stay in the domain services.
 */

type Body = Record<string, unknown>;
type Params = Record<string, string | string[] | undefined>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const has = (b: Body, k: string) => Object.prototype.hasOwnProperty.call(b, k);
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** `custom[key]=v` / `custom[key][gte]=v` → the app's `f.key` / `f.key.gte` filter params. */
export function translateCustomParams(search: URLSearchParams): Params {
  const out: Params = {};
  for (const [k, v] of search) {
    const m = k.match(/^custom\[([a-z0-9_]{1,60})\](?:\[(gte|lte)\])?$/);
    out[m ? `f.${m[1]}${m[2] ? `.${m[2]}` : ""}` : k] = v;
  }
  return out;
}

async function entityJson(ctx: ApiContext, id: string) {
  const e = await EntityService.detail(ctx, id);
  if (!e) throw new NotFoundError(ctx.terminology.entity.singular);
  return {
    id: e.id, kind: e.kind, name: e.name, email: e.email, phone: e.phone, tags: e.tags, source: e.source,
    owner: e.ownerId ? { id: e.ownerId, name: e.owner } : null, customData: e.customData,
    createdAt: e.createdAt.toISOString(), updatedAt: e.updatedAt.toISOString(),
    deals: e.deals.map((d) => ({ id: d.id, title: d.title, value: d.value.toFixed(2), status: d.status, pipeline: d.pipelineKey, stage: d.stage })),
  };
}

async function dealJson(ctx: ApiContext, id: string) {
  const d = await DealService.detail(ctx, id);
  if (!d) throw new NotFoundError(ctx.terminology.deal.singular);
  return {
    id: d.id, title: d.title, value: d.value.toFixed(2), status: d.status,
    pipeline: { id: d.pipeline.id, key: d.pipeline.key, name: d.pipeline.name },
    stage: d.stage, entity: d.entity, owner: d.ownerId ? { id: d.ownerId, name: d.owner } : null,
    expectedCloseAt: d.expectedCloseAt?.toISOString().slice(0, 10) ?? null, closedAt: d.closedAt?.toISOString() ?? null,
    customData: d.customData, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
  };
}

const bookingJson = (b: BookingView) => ({
  id: b.id, title: b.title, status: b.status, startsAt: b.startsAt, endsAt: b.endsAt,
  date: b.date, startTime: b.startTime, endTime: b.endTime, durationMinutes: b.durationMinutes,
  resource: b.resource, notes: b.notes, customData: b.customData, entity: b.entity, deal: b.deal, assignee: b.assignee,
});

const dealPatchSchema = z.object({ stageKey: z.string().max(60).optional(), pipelineKey: z.string().max(60).optional() }).passthrough();

export const RestService = {
  me(ctx: ApiContext) {
    return {
      workspace: { slug: ctx.slug, name: ctx.workspaceName, niche: ctx.niche, currency: ctx.currency, timezone: ctx.timezone },
      member: { id: ctx.membershipId, role: ctx.role },
      apiKey: ctx.apiKey,
      terminology: ctx.terminology,
    };
  },

  // ── Entities ──
  async listEntities(ctx: ApiContext, params: Params, limit: number) {
    const page = await EntityService.list(ctx, params, { limit });
    return {
      data: page.items.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
      total: page.total,
      nextCursor: page.nextCursor ?? null,
    };
  },
  getEntity: entityJson,
  async createEntity(ctx: ApiContext, b: Body) {
    const e = await EntityService.create(ctx, { ...b, customData: obj(b.customData) } as Parameters<typeof EntityService.create>[1]);
    return entityJson(ctx, e.id);
  },
  async patchEntity(ctx: ApiContext, id: string, b: Body) {
    const cur = await entityJson(ctx, id);
    await EntityService.update(ctx, id, {
      kind: (has(b, "kind") ? b.kind : cur.kind) as "PERSON" | "ORGANIZATION",
      name: str(has(b, "name") ? b.name : cur.name),
      email: str(has(b, "email") ? b.email : cur.email),
      phone: str(has(b, "phone") ? b.phone : cur.phone),
      ownerId: str(has(b, "ownerId") ? b.ownerId : cur.owner?.id),
      tags: (has(b, "tags") ? b.tags : cur.tags) as string[],
      customData: { ...cur.customData, ...obj(b.customData) },
    });
    return entityJson(ctx, id);
  },

  // ── Deals ──
  async listDeals(ctx: ApiContext, params: Params, p: { cursor?: string; limit: number }) {
    const page = await DealService.page(ctx, params, p);
    return { data: page.items, nextCursor: page.nextCursor };
  },
  getDeal: dealJson,
  async createDeal(ctx: ApiContext, b: Body) {
    const stageId = str(b.stageId) || (await DealService.resolveStage(ctx, { pipelineKey: str(b.pipelineKey) || undefined, stageKey: str(b.stageKey) || undefined }));
    const d = await DealService.create(ctx, {
      title: str(b.title), entityId: str(b.entityId), stageId, value: b.value as number,
      expectedCloseAt: str(b.expectedCloseAt), ownerId: str(b.ownerId), customData: obj(b.customData),
    });
    return dealJson(ctx, d.id);
  },
  /** Partial update; `stageKey` (or `stageId`) moves the deal with the same events as a board move. */
  async patchDeal(ctx: ApiContext, id: string, raw: Body) {
    const b = dealPatchSchema.parse(raw);
    const cur = await dealJson(ctx, id);
    const stageId = str(b.stageId) || (b.stageKey ? await DealService.resolveStage(ctx, { pipelineId: cur.pipeline.id, stageKey: b.stageKey }) : cur.stage.id);
    await DealService.update(ctx, id, {
      title: str(has(b, "title") ? b.title : cur.title),
      entityId: str(has(b, "entityId") ? b.entityId : cur.entity.id),
      stageId,
      value: (has(b, "value") ? b.value : cur.value) as number,
      expectedCloseAt: str(has(b, "expectedCloseAt") ? b.expectedCloseAt : cur.expectedCloseAt),
      ownerId: str(has(b, "ownerId") ? b.ownerId : cur.owner?.id),
      customData: { ...cur.customData, ...obj(b.customData) },
    });
    return dealJson(ctx, id);
  },
  pipelines: (ctx: ApiContext) => DealService.pipelinesWithStages(ctx),

  // ── Activities ──
  async createActivity(ctx: ApiContext, b: Body) {
    const a = await ActivityService.log(ctx, {
      type: b.type as "NOTE", body: str(b.body), entityId: str(b.entityId) || undefined, dealId: str(b.dealId) || undefined,
    });
    return { id: a.id, type: a.type, body: a.body, entityId: a.entityId, dealId: a.dealId, occurredAt: a.occurredAt.toISOString() };
  },

  // ── Bookings ──
  async listBookings(ctx: ApiContext, p: { from: Date; to: Date; entityId?: string }) {
    return { data: (await BookingService.range(ctx, p)).map(bookingJson) };
  },
  async getBooking(ctx: ApiContext, id: string) {
    const b = await BookingService.detail(ctx, id);
    if (!b) throw new NotFoundError(ctx.terminology.booking.singular);
    return bookingJson(b);
  },
  async createBooking(ctx: ApiContext, b: Body) {
    return bookingJson(await BookingService.create(ctx, { ...b, customData: obj(b.customData) } as Parameters<typeof BookingService.create>[1]));
  },
  async patchBooking(ctx: ApiContext, id: string, b: Body) {
    const cur = await RestService.getBooking(ctx, id);
    const pick = <T>(k: string, v: T) => (has(b, k) ? b[k] : v);
    return bookingJson(
      await BookingService.update(ctx, id, {
        entityId: str(pick("entityId", cur.entity.id)),
        dealId: str(pick("dealId", cur.deal?.id)),
        title: str(pick("title", cur.title)),
        date: str(pick("date", cur.date)),
        startTime: str(pick("startTime", cur.startTime)),
        durationMinutes: pick("durationMinutes", cur.durationMinutes) as number,
        resource: str(pick("resource", cur.resource)),
        assigneeId: str(pick("assigneeId", cur.assignee?.id)),
        status: pick("status", cur.status) as BookingView["status"],
        notes: str(pick("notes", cur.notes)),
        customData: { ...cur.customData, ...obj(b.customData) },
      }),
    );
  },

  // ── Tasks ──
  async listTasks(ctx: ApiContext, p: { status: "open" | "done"; entityId?: string; dealId?: string; assignee?: string; cursor?: string; limit: number }) {
    const assigneeId = p.assignee === "me" ? ctx.membershipId : p.assignee;
    const page = await TaskService.listFor(ctx, { ...p, assigneeId });
    return { data: page.items, nextCursor: page.nextCursor };
  },
  async createTask(ctx: ApiContext, b: Body) {
    return TaskService.create(ctx, {
      title: str(b.title), description: str(b.description), dueAt: str(b.dueDate ?? b.dueAt), dueTime: str(b.dueTime),
      priority: (b.priority ?? "MEDIUM") as "MEDIUM", assigneeId: str(b.assigneeId), entityId: str(b.entityId), dealId: str(b.dealId),
    });
  },

  // ── Invoices ──
  async listInvoices(ctx: ApiContext, p: { kind?: InvoiceKind; status?: InvoiceStatus; entityId?: string; dealId?: string; cursor?: string; limit: number }) {
    const page = await InvoiceService.listFor(ctx, { ...p, statuses: p.status ? [p.status] : undefined });
    return { data: page.items, nextCursor: page.nextCursor };
  },
  async getInvoice(ctx: ApiContext, id: string) {
    const i = await InvoiceService.detailPayload(ctx, id);
    if (!i) throw new NotFoundError("Invoice");
    return i;
  },
};
