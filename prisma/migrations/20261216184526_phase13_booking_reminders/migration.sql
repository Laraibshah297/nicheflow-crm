-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "manageTokenEnc" TEXT,
ADD COLUMN     "reminderSentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "bookings_reminderSentAt_startsAt_idx" ON "bookings"("reminderSentAt", "startsAt");

