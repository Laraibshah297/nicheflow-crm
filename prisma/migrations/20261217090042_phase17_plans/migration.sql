-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "plan" TEXT NOT NULL DEFAULT 'free',
ADD COLUMN     "planNote" TEXT,
ADD COLUMN     "planNoticeKey" TEXT,
ADD COLUMN     "planTrial" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "planUntil" TIMESTAMP(3);


-- Workspaces created before plans existed keep everything they had: Business, no end date.
UPDATE "tenants" SET "plan" = 'business', "planNote" = 'Created before plans (grandfathered)';

CREATE INDEX "tenants_planUntil_idx" ON "tenants"("planUntil");
