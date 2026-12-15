import type { Prisma } from "@prisma/client";
import type { Tx } from "./transaction";

export const activityRepository = {
  create(tx: Tx, tenantId: string, data: Omit<Prisma.ActivityUncheckedCreateInput, "tenantId">) {
    return tx.activity.create({ data: { ...data, tenantId } });
  },
};
