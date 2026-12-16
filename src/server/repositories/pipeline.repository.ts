import { prisma } from "@/lib/prisma";
import type { Tx } from "./transaction";

export const pipelineRepository = {
  /** Stage with its pipeline id; null unless it belongs to this tenant. */
  findStage(tenantId: string, stageId: string, db: Tx | typeof prisma = prisma) {
    return db.pipelineStage.findFirst({ where: { id: stageId, tenantId } });
  },

  /** A pipeline by key, or the tenant's default (then first) pipeline when key is missing/unknown. */
  async findForBoard(tenantId: string, key?: string) {
    const include = { stages: { where: { tenantId }, orderBy: { position: "asc" as const } } };
    if (key) {
      const p = await prisma.pipeline.findFirst({ where: { tenantId, key }, include });
      if (p) return p;
    }
    return prisma.pipeline.findFirst({
      where: { tenantId },
      orderBy: [{ isDefault: "desc" }, { position: "asc" }],
      include,
    });
  },

  /** A stage by its stable key, within a pipeline (by id). */
  stageByKey(tenantId: string, pipelineId: string, key: string) {
    return prisma.pipelineStage.findFirst({ where: { tenantId, pipelineId, key } });
  },

  /** Pipelines with their stages, for the REST API. */
  withStages(tenantId: string) {
    return prisma.pipeline.findMany({
      where: { tenantId },
      orderBy: { position: "asc" },
      select: {
        id: true, key: true, name: true, isDefault: true,
        stages: { where: { tenantId }, orderBy: { position: "asc" }, select: { id: true, key: true, name: true, probability: true, isWon: true, isLost: true } },
      },
    });
  },

  list(tenantId: string) {
    return prisma.pipeline.findMany({ where: { tenantId }, orderBy: { position: "asc" }, select: { id: true, key: true, name: true } });
  },
};
