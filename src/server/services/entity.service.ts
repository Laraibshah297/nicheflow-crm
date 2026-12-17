import { can, ForbiddenError } from "@/lib/rbac";
import { parseCustomFilters } from "@/lib/custom-filters";
import { buildEntityFormSchema, ENTITY_PAGE_SIZE, type EntityInput } from "@/lib/validation/records";
import { activityRepository } from "@/server/repositories/activity.repository";
import { configRepository } from "@/server/repositories/config.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { PlanService } from "./plan.service";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { ownerScope } from "./visibility";
import { toJson, WebhookService } from "./webhook.service";
import { NotificationService } from "./notification.service";

/** Tell a record's new owner (not when you assign it to yourself). */
async function notifyEntityOwner(tx: Tx, ctx: ServiceContext, e: { id: string; name: string; ownerId: string | null; phone: string | null; email: string | null }) {
  if (!e.ownerId) return;
  const t = ctx.terminology;
  const facts: Array<[string, string]> = [];
  if (e.phone) facts.push(["Phone", e.phone]);
  if (e.email) facts.push(["Email", e.email]);
  await NotificationService.notify(tx, {
    tenantId: ctx.tenantId, actorMembershipId: ctx.membershipId, membershipId: e.ownerId, type: "entity.assigned",
    title: `${t.entity.singular} assigned to you: ${e.name}`,
    path: `/w/${ctx.slug}/entities?open=${e.id}`,
    facts,
    ctaLabel: `Open ${t.entity.singular.toLowerCase()}`,
  });
}

const memberName = (m: { user: { name: string | null; email: string } } | null | undefined) =>
  m ? (m.user.name ?? m.user.email) : null;

async function entityDefs(tenantId: string) {
  return (await configRepository.fieldDefinitions(tenantId)).filter((d) => d.target === "ENTITY");
}

async function assertMember(tx: Tx, ctx: ServiceContext, membershipId: string | null | undefined) {
  if (membershipId && !(await tenantRepository.isMember(tx, ctx.tenantId, membershipId))) {
    throw new ValidationError("Owner must be a member of this workspace.");
  }
}

/** Public shape of an entity in events/payloads. */
const entityPayload = (e: { id: string; name: string; kind: string; email: string | null; phone: string | null; tags: string[]; customData: unknown }) => ({
  id: e.id, name: e.name, kind: e.kind, email: e.email, phone: e.phone, tags: e.tags, customData: e.customData,
});

export const EntityService = {
  /** List with search, tag, owner and custom-field filters (URL params `f.<key>[.gte|.lte]`). */
  async list(ctx: ServiceContext, params: Record<string, string | string[] | undefined>, opts: { limit?: number; withTotal?: boolean } = {}) {
    const one = (k: string) => (Array.isArray(params[k]) ? params[k]?.[0] : params[k]) as string | undefined;
    const [defs, scope] = await Promise.all([entityDefs(ctx.tenantId), ownerScope(ctx)]);
    const filters = parseCustomFilters(params, defs);
    const page = await entityRepository.list(ctx.tenantId, {
      q: one("q")?.slice(0, 100),
      tag: one("tag")?.slice(0, 40),
      ownerId: scope ?? (one("owner") === "me" ? ctx.membershipId : undefined),
      filters,
      cursor: one("cursor"),
      limit: opts.limit ?? ENTITY_PAGE_SIZE,
      withTotal: opts.withTotal,
    });
    return {
      total: page.total,
      nextCursor: page.nextCursor,
      activeFilters: filters,
      items: page.items.map((e) => ({
        id: e.id,
        kind: e.kind,
        name: e.name,
        email: e.email,
        phone: e.phone,
        tags: e.tags,
        customData: (e.customData ?? {}) as Record<string, unknown>,
        owner: memberName(e.owner),
        openDeals: e._count.deals,
        ownerId: e.ownerId,
        createdAt: e.createdAt,
      })),
    };
  },

  /** Drawer DTO (Decimals → numbers so it can cross into client components). */
  async detail(ctx: ServiceContext, id: string) {
    const e = await entityRepository.findDetail(ctx.tenantId, id, await ownerScope(ctx));
    if (!e) return null;
    return {
      id: e.id,
      kind: e.kind,
      name: e.name,
      email: e.email,
      phone: e.phone,
      tags: e.tags,
      source: e.source,
      ownerId: e.ownerId,
      owner: memberName(e.owner),
      customData: (e.customData ?? {}) as Record<string, unknown>,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      deals: e.deals.map((d) => ({
        id: d.id, title: d.title, value: Number(d.value), status: d.status, pipeline: d.pipeline.name, pipelineKey: d.pipeline.key,
        stage: d.stage, createdAt: d.createdAt,
      })),
      bookings: e.bookings.map((b) => ({ id: b.id, title: b.title, startsAt: b.startsAt, endsAt: b.endsAt, resource: b.resource, status: b.status })),
      invoices: e.invoices.map((i) => ({ id: i.id, kind: i.kind, number: i.number, status: i.status, total: Number(i.total), issuedAt: i.issuedAt })),
      activities: e.activities.map((a) => ({
        id: a.id, type: a.type, body: a.body, meta: a.meta as Record<string, unknown>, occurredAt: a.occurredAt,
        author: a.author ? (a.author.user.name ?? a.author.user.email) : null, dealTitle: a.deal?.title ?? null,
      })),
      tasks: e.tasks.map((t) => ({
        id: t.id, title: t.title, dueAt: t.dueAt, dueAllDay: t.dueAllDay, completedAt: t.completedAt, priority: t.priority, assignee: memberName(t.assignee),
      })),
    };
  },

  async create(ctx: ServiceContext, raw: EntityInput) {
    const input = buildEntityFormSchema(await entityDefs(ctx.tenantId)).parse(raw);
    const ownerId = input.ownerId || ctx.membershipId;
    return withTransaction(async (tx) => {
      await assertMember(tx, ctx, ownerId);
      await PlanService.assertRoom(tx, ctx.tenantId, "records");
      const entity = await entityRepository.create(tx, ctx.tenantId, {
        kind: input.kind,
        name: input.name,
        email: input.email || null,
        phone: input.phone || null,
        tags: input.tags,
        ownerId,
        source: "manual",
        customData: toJson(input.customData),
      });
      await activityRepository.create(tx, ctx.tenantId, {
        type: "SYSTEM", entityId: entity.id, authorId: ctx.membershipId, body: `${ctx.terminology.entity.singular} created`,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Entity", resourceId: entity.id });
      await WebhookService.emit(tx, ctx, "entity.created", { entity: entityPayload(entity) });
      if (entity.ownerId) await notifyEntityOwner(tx, ctx, entity);
      return entity;
    });
  },

  async update(ctx: ServiceContext, id: string, raw: EntityInput) {
    const input = buildEntityFormSchema(await entityDefs(ctx.tenantId)).parse(raw);
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await entityRepository.findById(ctx.tenantId, id, tx);
      if (!before || (scope && before.ownerId !== scope)) throw new NotFoundError(ctx.terminology.entity.singular);
      const ownerId = input.ownerId || before.ownerId;
      if (ownerId !== before.ownerId && !can(ctx.role, "records.reassign")) throw new ForbiddenError("Only managers can reassign records.");
      await assertMember(tx, ctx, ownerId);

      // Merge so values of archived/unknown-to-this-form fields are preserved.
      const customData = { ...((before.customData ?? {}) as Record<string, unknown>), ...input.customData };
      const after = await entityRepository.update(tx, ctx.tenantId, id, {
        kind: input.kind,
        name: input.name,
        email: input.email || null,
        phone: input.phone || null,
        tags: input.tags,
        ownerId,
        customData: toJson(customData),
      });
      if (!after) throw new NotFoundError(ctx.terminology.entity.singular);

      const pick = (e: typeof before) => ({ kind: e.kind, name: e.name, email: e.email, phone: e.phone, tags: e.tags, ownerId: e.ownerId });
      const changes = {
        ...diff(pick(before), pick(after)),
        ...Object.fromEntries(
          Object.entries(diff(before.customData as Record<string, unknown>, customData)).map(([k, v]) => [`customData.${k}`, v]),
        ),
      };
      if (Object.keys(changes).length) {
        await AuditService.record(tx, ctx, { action: "update", resourceType: "Entity", resourceId: id, changes });
        await WebhookService.emit(tx, ctx, "entity.updated", { entity: entityPayload(after), changes });
      }
      if (after.ownerId && after.ownerId !== before.ownerId) await notifyEntityOwner(tx, ctx, after);
      return after;
    });
  },

  async remove(ctx: ServiceContext, id: string) {
    if (!can(ctx.role, "records.delete")) throw new ForbiddenError();
    return withTransaction(async (tx) => {
      if (!(await entityRepository.softDelete(tx, ctx.tenantId, id))) throw new NotFoundError(ctx.terminology.entity.singular);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Entity", resourceId: id });
    });
  },

  /** Id + name only (e.g. to prefill the deal form). Respects staff visibility. */
  async summary(ctx: ServiceContext, id: string) {
    const [e, scope] = await Promise.all([entityRepository.findById(ctx.tenantId, id), ownerScope(ctx)]);
    return e && (!scope || e.ownerId === scope) ? { id: e.id, name: e.name } : null;
  },

  /** Picker search (deal form). Respects staff visibility. */
  async search(ctx: ServiceContext, q: string) {
    return entityRepository.search(ctx.tenantId, q.slice(0, 100), await ownerScope(ctx));
  },

  tags: (ctx: ServiceContext) => entityRepository.tags(ctx.tenantId).then((r) => r.map((t) => t.tag)),
};

export type EntityList = Awaited<ReturnType<typeof EntityService.list>>;
export type EntityListItem = EntityList["items"][number];
export type EntityDetail = NonNullable<Awaited<ReturnType<typeof EntityService.detail>>>;
