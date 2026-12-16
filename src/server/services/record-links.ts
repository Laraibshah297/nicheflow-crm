import { dealRepository } from "@/server/repositories/deal.repository";
import { entityRepository } from "@/server/repositories/entity.repository";
import type { Tx } from "@/server/repositories/transaction";
import type { ServiceContext } from "@/types/context";
import { NotFoundError, ValidationError } from "./errors";

/**
 * Resolve + verify the record a note/task attaches to. Both ids must belong to ctx.tenantId,
 * and a deal implies its entity (so the item also shows on the entity timeline).
 */
export async function resolveLinks(tx: Tx, ctx: ServiceContext, entityId?: string | null, dealId?: string | null) {
  let resolvedEntityId = entityId || undefined;
  if (dealId) {
    const deal = await dealRepository.findById(ctx.tenantId, dealId, tx);
    if (!deal) throw new NotFoundError(ctx.terminology.deal.singular);
    if (resolvedEntityId && resolvedEntityId !== deal.entityId) throw new ValidationError("Record mismatch.");
    resolvedEntityId = deal.entityId;
  }
  if (resolvedEntityId) {
    if (!(await entityRepository.findById(ctx.tenantId, resolvedEntityId, tx))) throw new NotFoundError(ctx.terminology.entity.singular);
  }
  return { entityId: resolvedEntityId ?? null, dealId: dealId || null };
}
