import { can, ForbiddenError } from "@/lib/rbac";
import { dueInstant, dueLabel, taskDue, type DueWhen } from "@/lib/tasks";
import { createTaskSchema, type CreateTaskInput } from "@/lib/validation/records";
import { taskRepository, type TaskRow } from "@/server/repositories/task.repository";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { NicheKey, Terminology } from "@/types/blueprint";
import type { ServiceContext } from "@/types/context";
import { AuditService, diff } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import { resolveLinks } from "./record-links";
import { ownerScope } from "./visibility";
import { NotificationService } from "./notification.service";
import { enqueueEvent } from "./webhook-outbox";

const memberName = (m: { user: { name: string | null; email: string } } | null | undefined) => (m ? (m.user.name ?? m.user.email) : null);
const tz = (ctx: ServiceContext) => ctx.timezone ?? "UTC";

function view(t: TaskRow, zone: string, now = new Date()) {
  const due = taskDue(t.dueAt, t.dueAllDay, zone, now);
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    priority: t.priority,
    dueAt: t.dueAt?.toISOString() ?? null,
    dueAllDay: t.dueAllDay,
    dueDate: due.date,
    dueTime: due.time,
    when: t.completedAt ? ("none" as DueWhen) : due.when,
    completedAt: t.completedAt?.toISOString() ?? null,
    assignee: t.assignee ? { id: t.assignee.id, name: memberName(t.assignee) } : null,
    entity: t.entity ? { id: t.entity.id, name: t.entity.name } : null,
    deal: t.deal ? { id: t.deal.id, title: t.deal.title, pipelineKey: t.deal.pipeline.key } : null,
  };
}
export type TaskView = ReturnType<typeof view>;

/** Public shape in webhook payloads. */
const taskPayload = (t: TaskRow) => ({
  task: {
    id: t.id, title: t.title, description: t.description, priority: t.priority,
    dueAt: t.dueAt?.toISOString() ?? null, allDay: t.dueAllDay, completedAt: t.completedAt?.toISOString() ?? null,
  },
  assignee: t.assignee ? { id: t.assignee.id, name: memberName(t.assignee), email: t.assignee.user.email } : null,
  entity: t.entity ? { id: t.entity.id, name: t.entity.name, phone: t.entity.phone } : null,
  deal: t.deal ? { id: t.deal.id, title: t.deal.title } : null,
});

const GROUPS: Array<{ key: DueWhen; label: string }> = [
  { key: "overdue", label: "Overdue" },
  { key: "today", label: "Today" },
  { key: "soon", label: "Next 7 days" },
  { key: "later", label: "Later" },
  { key: "none", label: "No due date" },
];

/** "You were assigned …" / "… is due" for the task's assignee (never for your own action). */
function taskNotice(t: TaskRow, slug: string, zone: string, terms: Terminology, kind: "task.assigned" | "task.due") {
  const facts: Array<[string, string]> = [];
  if (t.dueAt) facts.push(["Due", dueLabel(t.dueAt, t.dueAllDay, zone)]);
  if (t.entity) facts.push([terms.entity.singular, t.entity.name]);
  if (t.deal) facts.push([terms.deal.singular, t.deal.title]);
  facts.push(["Priority", t.priority.charAt(0) + t.priority.slice(1).toLowerCase()]);
  const noun = terms.task.singular;
  return {
    type: kind,
    title: kind === "task.assigned" ? `New ${noun.toLowerCase()}: ${t.title}` : `${noun} due: ${t.title}`,
    body: t.description?.slice(0, 300) ?? null,
    path: `/w/${slug}/tasks?open=${t.id}`,
    facts,
    ctaLabel: `Open ${noun.toLowerCase()}`,
  };
}

async function assertAssignee(ctx: ServiceContext, tx: Parameters<typeof tenantRepository.isMember>[0], id: string | null) {
  if (id && !(await tenantRepository.isMember(tx, ctx.tenantId, id))) throw new ValidationError("Assignee must be a workspace member.");
}

export const TaskService = {
  /** Tasks page. `assignee`: "me" (default) | "all" | membership id. Staff scoped by visibility. */
  async list(ctx: ServiceContext, params: { view?: string; assignee?: string }) {
    const status: "open" | "done" = params.view === "done" ? "done" : "open";
    const scope = await ownerScope(ctx);
    const assignee = params.assignee === "all" ? "all" : params.assignee && params.assignee !== "me" ? params.assignee.slice(0, 40) : "me";
    const rows = await taskRepository.list(ctx.tenantId, {
      status,
      scope,
      assigneeId: assignee === "all" ? undefined : assignee === "me" ? ctx.membershipId : assignee,
      limit: status === "done" ? 100 : 300,
    });
    const now = new Date();
    const items = rows.map((t) => view(t, tz(ctx), now));
    const groups = status === "done"
      ? [{ key: "done", label: "Recently completed", tasks: items }]
      : GROUPS.map((g) => ({ key: g.key as string, label: g.label, tasks: items.filter((t) => t.when === g.key) })).filter((g) => g.tasks.length);
    return { status, assignee, total: items.length, overdue: items.filter((t) => t.when === "overdue").length, groups };
  },

  /** REST: one record's tasks (or a member's), cursor-paged. */
  async listFor(ctx: ServiceContext, p: { status: "open" | "done"; entityId?: string; dealId?: string; assigneeId?: string; cursor?: string; limit: number }) {
    const rows = await taskRepository.list(ctx.tenantId, { ...p, scope: await ownerScope(ctx), limit: p.limit + 1 });
    const page = rows.slice(0, p.limit);
    return { items: page.map((t) => view(t, tz(ctx))), nextCursor: rows.length > p.limit ? page[page.length - 1]?.id : null };
  },

  async detail(ctx: ServiceContext, id: string) {
    const t = await taskRepository.findById(ctx.tenantId, id, undefined, await ownerScope(ctx));
    return t ? view(t, tz(ctx)) : null;
  },

  async create(ctx: ServiceContext, raw: CreateTaskInput) {
    const input = createTaskSchema.parse(raw);
    return withTransaction(async (tx) => {
      const links = await resolveLinks(tx, ctx, input.entityId, input.dealId);
      const assigneeId = input.assigneeId || ctx.membershipId;
      await assertAssignee(ctx, tx, assigneeId);
      const due = input.dueAt ? dueInstant(input.dueAt, input.dueTime || undefined, tz(ctx)) : { dueAt: null, dueAllDay: true };
      const task = await taskRepository.create(tx, ctx.tenantId, {
        title: input.title,
        description: input.description || null,
        priority: input.priority,
        ...due,
        assigneeId,
        ...links,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Task", resourceId: task.id });
      if (task.assigneeId) {
        await NotificationService.notify(tx, {
          tenantId: ctx.tenantId, actorMembershipId: ctx.membershipId, membershipId: task.assigneeId,
          ...taskNotice(task, ctx.slug, tz(ctx), ctx.terminology, "task.assigned"),
        });
      }
      return view(task, tz(ctx));
    });
  },

  async update(ctx: ServiceContext, id: string, raw: CreateTaskInput) {
    const input = createTaskSchema.parse(raw);
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      const before = await taskRepository.findById(ctx.tenantId, id, tx, scope);
      if (!before) throw new NotFoundError("Task");
      const links = await resolveLinks(tx, ctx, input.entityId, input.dealId);
      const assigneeId = input.assigneeId || null;
      if (assigneeId !== before.assigneeId && ctx.role === "STAFF" && assigneeId !== ctx.membershipId && before.assigneeId !== ctx.membershipId) {
        throw new ForbiddenError("Only managers can reassign other people's tasks.");
      }
      await assertAssignee(ctx, tx, assigneeId);
      const due = input.dueAt ? dueInstant(input.dueAt, input.dueTime || undefined, tz(ctx)) : { dueAt: null, dueAllDay: true };
      const dueChanged = (before.dueAt?.getTime() ?? null) !== (due.dueAt?.getTime() ?? null) || before.dueAllDay !== due.dueAllDay;
      const after = await taskRepository.update(tx, ctx.tenantId, id, {
        title: input.title,
        description: input.description || null,
        priority: input.priority,
        ...due,
        ...(dueChanged ? { dueNotifiedAt: null } : {}),
        assigneeId,
        ...links,
      });
      if (!after) throw new NotFoundError("Task");
      const pick = (t: TaskRow) => ({
        title: t.title, description: t.description, priority: t.priority, dueAt: t.dueAt?.toISOString() ?? null,
        dueAllDay: t.dueAllDay, assigneeId: t.assigneeId, entityId: t.entityId, dealId: t.dealId,
      });
      const changes = diff(pick(before), pick(after));
      if (Object.keys(changes).length) await AuditService.record(tx, ctx, { action: "update", resourceType: "Task", resourceId: id, changes });
      if (after.assigneeId && after.assigneeId !== before.assigneeId) {
        await NotificationService.notify(tx, {
          tenantId: ctx.tenantId, actorMembershipId: ctx.membershipId, membershipId: after.assigneeId,
          ...taskNotice(after, ctx.slug, tz(ctx), ctx.terminology, "task.assigned"),
        });
      }
      return view(after, tz(ctx));
    });
  },

  async setCompleted(ctx: ServiceContext, id: string, completed: boolean) {
    const scope = await ownerScope(ctx);
    return withTransaction(async (tx) => {
      if (scope && !(await taskRepository.findById(ctx.tenantId, id, tx, scope))) throw new NotFoundError("Task");
      if (!(await taskRepository.setCompleted(tx, ctx.tenantId, id, completed))) throw new NotFoundError("Task");
      await AuditService.record(tx, ctx, { action: completed ? "complete" : "reopen", resourceType: "Task", resourceId: id });
    });
  },

  /** Managers+, or the task's own assignee. */
  async remove(ctx: ServiceContext, id: string) {
    return withTransaction(async (tx) => {
      const t = await taskRepository.findById(ctx.tenantId, id, tx);
      if (!t) throw new NotFoundError("Task");
      if (!can(ctx.role, "records.delete") && t.assigneeId !== ctx.membershipId) throw new ForbiddenError("Only managers can delete other people's tasks.");
      await taskRepository.remove(tx, ctx.tenantId, id);
      await AuditService.record(tx, ctx, { action: "delete", resourceType: "Task", resourceId: id, changes: { title: t.title } });
    });
  },

  /**
   * Cron (every minute): emit `task.due` once per task — timed tasks an hour ahead, all-day tasks
   * at 09:00 local on the day. Claim + enqueue share one transaction, so an event is never lost or
   * doubled. Webhooks only: automations do not run on cron-emitted task.due. The assignee also gets a
   * notification (and an email unless they opted out).
   */
  async emitDue(now = new Date(), opts: { batch?: number; tenantIds?: string[] } = {}) {
    const batch = opts.batch ?? 200;
    let emitted = 0;
    for (let i = 0; i < 10; i++) {
      const n = await withTransaction(async (tx) => {
        const claimed = await taskRepository.claimDue(tx, now, batch, opts.tenantIds);
        if (!claimed.length) return 0;
        for (const t of await taskRepository.loadMany(tx, claimed.map((c) => c.id))) {
          const scope = { tenantId: t.tenant.id, slug: t.tenant.slug, niche: t.tenant.nicheKey as NicheKey, terminology: t.tenant.terminology as unknown as Terminology };
          await enqueueEvent(tx, scope, "task.due", taskPayload(t));
          if (t.assigneeId) {
            await NotificationService.notify(tx, {
              tenantId: t.tenant.id, actorMembershipId: null, membershipId: t.assigneeId,
              ...taskNotice(t, t.tenant.slug, t.tenant.timezone, scope.terminology, "task.due"),
            });
          }
        }
        return claimed.length;
      });
      emitted += n;
      if (n < batch) break;
    }
    return emitted;
  },
};
