-- AlterEnum
ALTER TYPE "LegStatus" ADD VALUE 'RELEASED';

-- AlterTable
ALTER TABLE "MovementLeg" ADD COLUMN     "releaseNote" TEXT,
ADD COLUMN     "releasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FollowUp" (
    "id" TEXT NOT NULL,
    "demoCaseId" TEXT NOT NULL,
    "movementLegId" TEXT,
    "kind" TEXT NOT NULL,
    "note" TEXT,
    "recipients" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "raisedByName" TEXT,
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FollowUp_demoCaseId_raisedAt_idx" ON "FollowUp"("demoCaseId", "raisedAt");

-- CreateIndex
CREATE INDEX "FollowUp_movementLegId_raisedAt_idx" ON "FollowUp"("movementLegId", "raisedAt");

-- CreateIndex
CREATE INDEX "FollowUp_raisedAt_idx" ON "FollowUp"("raisedAt");

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_demoCaseId_fkey" FOREIGN KEY ("demoCaseId") REFERENCES "DemoCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE CASCADE ON UPDATE CASCADE;
