-- AlterEnum
ALTER TYPE "ReservationStatus" ADD VALUE 'REQUESTED';

-- AlterTable
ALTER TABLE "DemoRequest" ADD COLUMN     "returnByDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "DemoRequestLine" ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedByUserId" TEXT,
ADD COLUMN     "reviewedGstRate" DECIMAL(5,2),
ADD COLUMN     "reviewedHsnCode" TEXT,
ADD COLUMN     "reviewedRateReason" TEXT,
ADD COLUMN     "struckAt" TIMESTAMP(3),
ADD COLUMN     "struckReason" TEXT;

-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "contactEmail" TEXT;

-- AlterTable
ALTER TABLE "MovementLeg" ADD COLUMN     "cancellationNote" TEXT,
ADD COLUMN     "cancellationRequestedAt" TIMESTAMP(3),
ADD COLUMN     "cancellationRequestedByUserId" TEXT,
ADD COLUMN     "docketSentAt" TIMESTAMP(3),
ADD COLUMN     "ewayBillRequestedAt" TIMESTAMP(3),
ADD COLUMN     "pickupRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Reservation" ALTER COLUMN "expiresAt" DROP NOT NULL;

-- AlterTable
ALTER TABLE "ShipToAddress" ADD COLUMN     "contactEmail" TEXT;

-- CreateIndex
CREATE INDEX "DemoRequestLine_preferredAssetId_idx" ON "DemoRequestLine"("preferredAssetId");

-- AddForeignKey
ALTER TABLE "DemoRequestLine" ADD CONSTRAINT "DemoRequestLine_preferredAssetId_fkey" FOREIGN KEY ("preferredAssetId") REFERENCES "DemoAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- The carrier pickup request stops being a paper a human has to upload.
--
-- The system now generates the pickup request sheet itself at challan time, so
-- demanding a scanned copy of the same form before a return can move would be
-- asking people to feed the machine its own output. The document type stays —
-- anything already attached remains attached and legible — it just stops
-- blocking.
-- ---------------------------------------------------------------------------
UPDATE "CategoryDocumentRequirement"
SET "isMandatory" = false
WHERE "documentTypeCode" = 'CARRIER_PICKUP_REQUEST';
