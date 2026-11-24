-- AlterTable
ALTER TABLE "DemoCase" ADD COLUMN     "closedReasonCode" TEXT;

-- AlterTable
ALTER TABLE "DemoRequest" ADD COLUMN     "demonstrationAt" TIMESTAMP(3),
ADD COLUMN     "tenderNumber" TEXT,
ADD COLUMN     "venue" TEXT;

-- AlterTable
ALTER TABLE "GeneratedDocument" ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledReason" TEXT;

-- AlterTable
ALTER TABLE "MovementLeg" ADD COLUMN     "caseLogRequestedAt" TIMESTAMP(3),
ADD COLUMN     "serviceCaseNumber" TEXT,
ADD COLUMN     "workOrderNumber" TEXT;
