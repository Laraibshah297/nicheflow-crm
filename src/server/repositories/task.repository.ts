import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export const taskRepository = {
  create(tx: Tx, tenantId: string, data: Omit<Prisma.TaskUncheckedCreateInput, "tenantId">) {
    return tx.task.create({ data: { ...data, tenantId } });
  },
  findById(tenantId: string, id: string) {
    return prisma.task.findFirst({ where: { id, tenantId } });
  },
  async setCompleted(tx: Tx, tenantId: string, id: string, completed: boolean) {
    const { count } = await tx.task.updateMany({ where: { id, tenantId }, data: { completedAt: completed ? new Date() : null } });
    return count > 0;
  },
};
