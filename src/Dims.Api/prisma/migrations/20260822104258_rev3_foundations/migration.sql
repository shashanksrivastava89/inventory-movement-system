-- AlterTable
ALTER TABLE "DemoRequest" ADD COLUMN     "clonedFromRequestId" TEXT,
ADD COLUMN     "fulfilledAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "MovementLeg" ADD COLUMN     "deInstallRequestedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "InAppNotification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "entityType" TEXT,
    "entityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "InAppNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InAppNotification_userId_readAt_idx" ON "InAppNotification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "InAppNotification_userId_createdAt_idx" ON "InAppNotification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DemoRequest_clonedFromRequestId_idx" ON "DemoRequest"("clonedFromRequestId");

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_clonedFromRequestId_fkey" FOREIGN KEY ("clonedFromRequestId") REFERENCES "DemoRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InAppNotification" ADD CONSTRAINT "InAppNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The papers that arrive from outside DIMS, plus optional proof of a movement.
-- The seed creates these on a fresh database; this is for the ones already
-- running, so an environment does not have to be rebuilt to gain a paper type.
INSERT INTO "DocumentType" ("code", "label", "sortOrder", "isActive") VALUES
  ('WAYBILL_SLIP', 'Carrier waybill slip (the pickup response)', 120, true),
  ('EWAY_BILL_COPY', 'E-way bill copy', 130, true),
  ('DISPATCH_EVIDENCE', 'Dispatch evidence', 140, true),
  ('DELIVERY_EVIDENCE', 'Delivery evidence', 150, true)
ON CONFLICT ("code") DO NOTHING;
