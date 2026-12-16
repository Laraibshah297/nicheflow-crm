-- AlterTable
ALTER TABLE "entities" ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "entities_tenantId_isDemo_idx" ON "entities"("tenantId", "isDemo");

-- Backfill: records seeded before this column existed and still tagged with the default demo source.
UPDATE "entities" SET "isDemo" = true WHERE "source" = 'demo';
