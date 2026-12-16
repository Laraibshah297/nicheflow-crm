-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "dueAllDay" BOOLEAN NOT NULL DEFAULT true;

-- Existing due dates were date-only; normalise them to the 12:00 UTC convention.
UPDATE "tasks" SET "dueAt" = date_trunc('day', "dueAt") + interval '12 hours' WHERE "dueAt" IS NOT NULL;
