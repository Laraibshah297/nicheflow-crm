import { prisma } from "@/lib/prisma";

/** Read the tenant's materialised niche config. Every query is scoped by tenantId. */
export const configRepository = {
  pipelinesWithStages(tenantId: string) {
    return prisma.pipeline.findMany({
      where: { tenantId },
      orderBy: { position: "asc" },
      include: { stages: { where: { tenantId }, orderBy: { position: "asc" } } },
    });
  },
  fieldDefinitions(tenantId: string) {
    return prisma.customFieldDefinition.findMany({
      where: { tenantId, archivedAt: null },
      orderBy: [{ target: "asc" }, { position: "asc" }],
    });
  },
  kpiDefinitions(tenantId: string) {
    return prisma.kpiDefinition.findMany({ where: { tenantId }, orderBy: { position: "asc" } });
  },
  bookingResources(tenantId: string) {
    return prisma.tenant
      .findFirst({ where: { id: tenantId }, select: { settings: true } })
      .then((t) => {
        const r = (t?.settings as { bookingResources?: unknown } | null)?.bookingResources;
        return Array.isArray(r) ? r.filter((x): x is string => typeof x === "string") : [];
      });
  },
};
