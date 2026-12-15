import { createTaskSchema, logActivitySchema, type CreateTaskInput } from "@/lib/validation/records";
import { activityRepository } from "@/server/repositories/activity.repository";
import { dealRepository } from "@/server/repositories/deal.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import { tenantRepository } from "@/server/repositories/tenant.repository";
import { taskRepository } from "@/server/repositories/task.repository";
import { withTransaction, type Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { AuditService } from "./audit.service";
import { NotFoundError, ValidationError } from "./errors";
import type { z } from "zod";

/**
 * Resolve + verify the record a note/task attaches to. Both ids must belong to ctx.tenantId,
 * and a deal implies its entity (so the activity also shows on the entity timeline).
 */
async function resolveLinks(tx: Tx, ctx: ServiceContext, entityId?: string, dealId?: string) {
  let resolvedEntityId = entityId;
  if (dealId) {
    const deal = await dealRepository.findById(ctx.tenantId, dealId, tx);
    if (!deal) throw new NotFoundError(ctx.terminology.deal.singular);
    if (entityId && entityId !== deal.entityId) throw new ValidationError("Record mismatch.");
    resolvedEntityId = deal.entityId;
  }
  if (resolvedEntityId) {
    if (!(await entityRepository.findById(ctx.tenantId, resolvedEntityId, tx))) throw new NotFoundError(ctx.terminology.entity.singular);
  }
  return { entityId: resolvedEntityId, dealId };
}

export const ActivityService = {
  async log(ctx: ServiceContext, raw: z.input<typeof logActivitySchema>) {
    const input = logActivitySchema.parse(raw);
    return withTransaction(async (tx) => {
      const links = await resolveLinks(tx, ctx, input.entityId, input.dealId);
      return activityRepository.create(tx, ctx.tenantId, { type: input.type, body: input.body, authorId: ctx.membershipId, ...links });
    });
  },
};

export const TaskService = {
  async create(ctx: ServiceContext, raw: CreateTaskInput) {
    const input = createTaskSchema.parse(raw);
    return withTransaction(async (tx) => {
      const links = await resolveLinks(tx, ctx, input.entityId, input.dealId);
      const assigneeId = input.assigneeId || ctx.membershipId;
      if (!(await tenantRepository.isMember(tx, ctx.tenantId, assigneeId))) throw new ValidationError("Assignee must be a workspace member.");
      const task = await taskRepository.create(tx, ctx.tenantId, {
        title: input.title,
        priority: input.priority,
        // Date-only due dates are stored at noon UTC so they never shift a calendar day across timezones.
        dueAt: input.dueAt ? new Date(`${input.dueAt}T12:00:00Z`) : null,
        assigneeId,
        ...links,
      });
      await AuditService.record(tx, ctx, { action: "create", resourceType: "Task", resourceId: task.id });
      return task;
    });
  },

  async setCompleted(ctx: ServiceContext, id: string, completed: boolean) {
    return withTransaction(async (tx) => {
      if (!(await taskRepository.setCompleted(tx, ctx.tenantId, id, completed))) throw new NotFoundError("Task");
      await AuditService.record(tx, ctx, { action: completed ? "complete" : "reopen", resourceType: "Task", resourceId: id });
    });
  },
};
