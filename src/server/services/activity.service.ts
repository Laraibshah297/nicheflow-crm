import { logActivitySchema } from "@/lib/validation/records";
import { activityRepository } from "@/server/repositories/activity.repository";
import { withTransaction } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { resolveLinks } from "./record-links";
import type { z } from "zod";

export { TaskService } from "./task.service";

export const ActivityService = {
  async log(ctx: ServiceContext, raw: z.input<typeof logActivitySchema>) {
    const input = logActivitySchema.parse(raw);
    return withTransaction(async (tx) => {
      const links = await resolveLinks(tx, ctx, input.entityId, input.dealId);
      return activityRepository.create(tx, ctx.tenantId, { type: input.type, body: input.body, authorId: ctx.membershipId, ...links });
    });
  },
};
