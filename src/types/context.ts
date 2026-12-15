import type { Role } from "@/lib/rbac";
import type { NicheKey, Terminology } from "./blueprint";

/**
 * What services need to know about the caller. The app layer's TenantContext satisfies this
 * structurally, so services never import from next/* or src/server/auth.
 */
export type ServiceContext = {
  tenantId: string;
  slug: string;
  niche: NicheKey;
  terminology: Terminology;
  membershipId: string;
  role: Role;
};
