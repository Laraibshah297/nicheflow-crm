import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export const dealRepository = {
  findById(tenantId: string, id: string, db: Tx | typeof prisma = prisma) {
    return db.deal.findFirst({ where: { id, tenantId, deletedAt: null } });
  },
};
