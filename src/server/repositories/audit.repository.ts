import type { Prisma } from "@prisma/client";
import type { Tx } from "./transaction";

/** Append-only: there is deliberately no update/delete method. */
export const auditRepository = {
  record(tx: Tx, tenantId: string, row: Omit<Prisma.AuditLogUncheckedCreateInput, "tenantId">) {
    return tx.auditLog.create({ data: { ...row, tenantId } });
  },
};
