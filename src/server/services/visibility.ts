import { tenantRepository } from "@/server/repositories/tenant.repository";
import type { ServiceContext } from "@/types/context";

/**
 * Record visibility (PRD §5 footnote 1). With `staffSeesAllRecords: false`, STAFF only see and
 * change records they own. Returns the owner id to scope queries by, or undefined for "all".
 */
export async function ownerScope(ctx: ServiceContext): Promise<string | undefined> {
  if (ctx.role !== "STAFF") return undefined;
  const settings = await tenantRepository.settings(ctx.tenantId);
  return settings.staffSeesAllRecords === false ? ctx.membershipId : undefined;
}
