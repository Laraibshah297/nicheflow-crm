-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "manageTokenHash" TEXT,
ADD COLUMN     "source" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "bookings_manageTokenHash_key" ON "bookings"("manageTokenHash");

