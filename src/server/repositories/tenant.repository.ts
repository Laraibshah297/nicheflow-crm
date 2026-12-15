import type { Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export interface CreateTenantData {
  name: string;
  slug: string;
  nicheKey: string;
  nicheVersion: number;
  terminology: Prisma.InputJsonValue;
  customBlueprint?: Prisma.InputJsonValue;
  settings: Prisma.InputJsonValue;
  currency: string;
  timezone: string;
  country?: string | null;
}

export const tenantRepository = {
  /** Creates the tenant and the creator's OWNER membership. */
  async createWithOwner(tx: Tx, data: CreateTenantData, userId: string) {
    const tenant = await tx.tenant.create({ data });
    const membership = await tx.membership.create({
      data: { tenantId: tenant.id, userId, role: "OWNER" },
    });
    return { tenant, membership };
  },

  async addMember(tx: Tx, tenantId: string, userId: string, role: Role) {
    return tx.membership.upsert({
      where: { tenantId_userId: { tenantId, userId } },
      create: { tenantId, userId, role },
      update: { role },
    });
  },

  slugExists(slug: string) {
    return prisma.tenant.findUnique({ where: { slug }, select: { id: true } }).then(Boolean);
  },

  /** Membership-checked lookup: returns null unless `userId` belongs to the workspace. */
  findMembershipBySlug(slug: string, userId: string) {
    return prisma.membership.findFirst({
      where: { userId, tenant: { slug, deletedAt: null } },
      include: { tenant: true },
    });
  },

  listForUser(userId: string) {
    return prisma.membership.findMany({
      where: { userId, tenant: { deletedAt: null } },
      include: { tenant: { select: { id: true, name: true, slug: true, nicheKey: true } } },
      orderBy: { createdAt: "asc" },
    });
  },
};
