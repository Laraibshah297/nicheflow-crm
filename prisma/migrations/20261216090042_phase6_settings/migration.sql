-- AlterTable
ALTER TABLE "webhook_endpoints" ADD COLUMN     "disabledReason" TEXT;

-- CreateTable
CREATE TABLE "automation_runs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "subjectType" "FieldTarget" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "firedOn" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_runs_tenantId_createdAt_idx" ON "automation_runs"("tenantId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "automation_runs_automationId_subjectId_firedOn_key" ON "automation_runs"("automationId", "subjectId", "firedOn");

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
