-- CreateEnum
CREATE TYPE "RoleKey" AS ENUM ('REQUESTOR', 'SALES_ADMIN', 'APPROVER', 'FINANCE_ASSETS', 'FINANCE_INDIA', 'SYS_ADMIN');

-- CreateEnum
CREATE TYPE "Division" AS ENUM ('LSG', 'CDG');

-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('FORWARD', 'RETURN');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'AT_RISK', 'CLOSED', 'CONVERTED_TO_SALE');

-- CreateEnum
CREATE TYPE "LegStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'AWAITING_STOCK', 'VALIDATED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED', 'DISPATCHED', 'DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE', 'RETURN_REQUESTED', 'RETURN_IN_TRANSIT', 'GRN_RECORDED', 'ONWARD_LEG_RAISED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'AWAITING_STOCK', 'VALIDATED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'FULFILLED');

-- CreateEnum
CREATE TYPE "AssetCustodyStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'COMMITTED', 'IN_TRANSIT_OUT', 'AT_DESTINATION', 'IN_TRANSIT_IN', 'BLOCKED', 'WITH_SERVICE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ApprovalTaskStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ApprovalChannel" AS ENUM ('APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "NumberAllocationStatus" AS ENUM ('USED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ValuationSource" AS ENUM ('NBV', 'SUPPLIED_NIL_VALUE', 'OVERRIDE');

-- CreateEnum
CREATE TYPE "LegAgeingBasis" AS ENUM ('DISPATCH', 'INSTALLATION');

-- CreateEnum
CREATE TYPE "LocationType" AS ENUM ('WAREHOUSE', 'REGIONAL_OFFICE', 'CUSTOMER', 'VENUE', 'SERVICE');

-- CreateEnum
CREATE TYPE "ReasonDomain" AS ENUM ('CANCELLATION', 'BLOCK', 'REJECTION', 'OVERRIDE', 'VERIFICATION');

-- CreateEnum
CREATE TYPE "ImportSourceChannel" AS ENUM ('UPLOAD', 'SHAREPOINT', 'EMAIL');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('RECEIVED', 'VALIDATING', 'APPLIED', 'PARTIALLY_APPLIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationLevel" AS ENUM ('LEG', 'CASE');

-- CreateTable
CREATE TABLE "AppUser" (
    "id" TEXT NOT NULL,
    "entraObjectId" TEXT,
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "division" "Division",
    "defaultLocationId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppRoleAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roleKey" "RoleKey" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppRoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Location" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "LocationType" NOT NULL,
    "addressLines" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL,
    "pincode" TEXT,
    "gstin" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "isOriginWarehouse" BOOLEAN NOT NULL DEFAULT false,
    "carrierClientCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "catalogueNumber" TEXT NOT NULL,
    "materialNumber" TEXT,
    "description" TEXT NOT NULL,
    "hsnCode" TEXT,
    "gstRate" DECIMAL(5,2),
    "hsnSource" TEXT,
    "gstRateAsOf" TIMESTAMP(3),
    "isSerialisedByDefault" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "sapCustomerCode" TEXT,
    "name" TEXT NOT NULL,
    "gstin" TEXT,
    "stateCode" TEXT,
    "addressLines" TEXT,
    "city" TEXT,
    "pincode" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "email" TEXT,
    "isSapSourced" BOOLEAN NOT NULL DEFAULT true,
    "hasGstinExemptionLetter" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipToAddress" (
    "id" TEXT NOT NULL,
    "customerId" TEXT,
    "partyType" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "addressLines" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL,
    "pincode" TEXT,
    "gstin" TEXT,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShipToAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoAsset" (
    "id" TEXT NOT NULL,
    "companyCode" TEXT NOT NULL,
    "assetNumber" TEXT NOT NULL,
    "assetSubNumber" TEXT NOT NULL DEFAULT '0000',
    "assetClass" TEXT,
    "description1" TEXT NOT NULL,
    "description2" TEXT,
    "serialNumber" TEXT,
    "serialNumberRaw" TEXT,
    "inventoryNumber" TEXT,
    "productId" TEXT,
    "costCentre" TEXT,
    "profitCentre" TEXT,
    "plant" TEXT,
    "division" "Division",
    "isSerialised" BOOLEAN NOT NULL DEFAULT true,
    "isAccessory" BOOLEAN NOT NULL DEFAULT false,
    "netBookValue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "nilValueSubstitute" DECIMAL(18,2),
    "nbvAsOf" TIMESTAMP(3),
    "acquisitionValue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "deactivationDate" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DemoAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetStatus" (
    "assetId" TEXT NOT NULL,
    "status" "AssetCustodyStatus" NOT NULL DEFAULT 'AVAILABLE',
    "currentLocationId" TEXT,
    "currentCustodyType" TEXT,
    "currentCaseId" TEXT,
    "currentLegId" TEXT,
    "blockReasonCode" TEXT,
    "blockNote" TEXT,
    "blockedByUserId" TEXT,
    "blockedAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssetStatus_pkey" PRIMARY KEY ("assetId")
);

-- CreateTable
CREATE TABLE "AssetStatusHistory" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "fromStatus" "AssetCustodyStatus",
    "toStatus" "AssetCustodyStatus" NOT NULL,
    "fromLocationId" TEXT,
    "toLocationId" TEXT,
    "caseId" TEXT,
    "legId" TEXT,
    "reason" TEXT,
    "actorUserId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssetStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reservation" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "demoRequestId" TEXT NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reservedByUserId" TEXT NOT NULL,
    "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "releaseReason" TEXT,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AvailabilitySubscription" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "demoRequestId" TEXT,
    "subscriberUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "AvailabilitySubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryMaster" (
    "categoryCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "orderType" TEXT,
    "legMaxDurationDays" INTEGER,
    "legAgeingBasis" "LegAgeingBasis" NOT NULL DEFAULT 'DISPATCH',
    "caseStatutoryLimitDays" INTEGER NOT NULL DEFAULT 180,
    "requiresInstallationCase" BOOLEAN NOT NULL DEFAULT false,
    "requiresEvaluationAgreement" BOOLEAN NOT NULL DEFAULT false,
    "excludeFromLegEscalation" BOOLEAN NOT NULL DEFAULT false,
    "onwardLegRequiresApproval" BOOLEAN NOT NULL DEFAULT true,
    "onwardLegRequiresDocuments" BOOLEAN NOT NULL DEFAULT true,
    "approverRoleKey" TEXT,
    "closureEvidenceKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CategoryMaster_pkey" PRIMARY KEY ("categoryCode")
);

-- CreateTable
CREATE TABLE "DocumentType" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "DocumentType_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "CategoryDocumentRequirement" (
    "id" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "documentTypeCode" TEXT NOT NULL,
    "isMandatory" BOOLEAN NOT NULL DEFAULT true,
    "appliesWhen" JSONB,
    "phase" TEXT NOT NULL DEFAULT 'REQUEST',

    CONSTRAINT "CategoryDocumentRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalMatrix" (
    "id" TEXT NOT NULL,
    "division" "Division",
    "requestingFunction" TEXT,
    "categoryCode" TEXT NOT NULL,
    "isOnwardLeg" BOOLEAN,
    "approverUserId" TEXT,
    "approverRoleKey" TEXT,
    "delegateUserId" TEXT,
    "escalationUserId" TEXT,
    "escalateAfterHours" INTEGER NOT NULL DEFAULT 48,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),

    CONSTRAINT "ApprovalMatrix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NumberingSeries" (
    "seriesCode" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "sequenceWidth" INTEGER NOT NULL DEFAULT 3,
    "suffixPattern" TEXT,
    "resetPolicy" TEXT NOT NULL DEFAULT 'FINANCIAL_YEAR',
    "periodKey" TEXT NOT NULL,
    "nextValue" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NumberingSeries_pkey" PRIMARY KEY ("seriesCode")
);

-- CreateTable
CREATE TABLE "NumberAllocation" (
    "id" TEXT NOT NULL,
    "seriesCode" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "sequenceValue" INTEGER NOT NULL,
    "formattedNumber" TEXT NOT NULL,
    "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allocatedByUserId" TEXT,
    "movementLegId" TEXT,
    "status" "NumberAllocationStatus" NOT NULL DEFAULT 'USED',
    "cancelledReasonCode" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "ewayBillCancelled" BOOLEAN NOT NULL DEFAULT false,
    "ewayBillCancellationRef" TEXT,

    CONSTRAINT "NumberAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReasonCode" (
    "code" TEXT NOT NULL,
    "domain" "ReasonDomain" NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ReasonCode_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "DemoRequest" (
    "id" TEXT NOT NULL,
    "requestRef" TEXT NOT NULL,
    "demoCaseId" TEXT,
    "isOnwardLeg" BOOLEAN NOT NULL DEFAULT false,
    "categoryCode" TEXT NOT NULL,
    "division" "Division" NOT NULL,
    "requestingFunction" TEXT NOT NULL,
    "requestorUserId" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "customerId" TEXT,
    "shipToAddressId" TEXT,
    "shipFromLocationId" TEXT,
    "shipToPartyType" TEXT NOT NULL DEFAULT 'Customer',
    "endUserLocation" TEXT,
    "requiredByDate" TIMESTAMP(3),
    "boxCount" INTEGER,
    "approxWeightKg" DECIMAL(10,2),
    "noticePeriodAcknowledged" BOOLEAN NOT NULL DEFAULT false,
    "remarks" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'DRAFT',
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DemoRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoRequestLine" (
    "id" TEXT NOT NULL,
    "demoRequestId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantityRequested" INTEGER NOT NULL DEFAULT 1,
    "preferredAssetId" TEXT,

    CONSTRAINT "DemoRequestLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalTask" (
    "id" TEXT NOT NULL,
    "demoRequestId" TEXT NOT NULL,
    "approverUserId" TEXT NOT NULL,
    "matrixRowId" TEXT,
    "delegateUserId" TEXT,
    "status" "ApprovalTaskStatus" NOT NULL DEFAULT 'PENDING',
    "tokenHash" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "tokenUsedAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "escalatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalDecision" (
    "id" TEXT NOT NULL,
    "approvalTaskId" TEXT NOT NULL,
    "decision" TEXT NOT NULL,
    "reason" TEXT,
    "channel" "ApprovalChannel" NOT NULL DEFAULT 'APP',
    "decidedByUserId" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoCase" (
    "id" TEXT NOT NULL,
    "caseRef" TEXT NOT NULL,
    "categoryCode" TEXT NOT NULL,
    "division" "Division" NOT NULL,
    "requestorUserId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "customerId" TEXT,
    "originLocationId" TEXT NOT NULL,
    "status" "CaseStatus" NOT NULL DEFAULT 'OPEN',
    "firstDispatchedAt" TIMESTAMP(3),
    "grnAt" TIMESTAMP(3),
    "statutoryLimitDays" INTEGER NOT NULL DEFAULT 180,
    "statutoryDueDate" TIMESTAMP(3),
    "taxInvoiceNumber" TEXT,
    "taxInvoiceDate" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DemoCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovementLeg" (
    "id" TEXT NOT NULL,
    "demoCaseId" TEXT NOT NULL,
    "demoRequestId" TEXT,
    "legSequence" INTEGER NOT NULL,
    "direction" "Direction" NOT NULL,
    "challanNumber" TEXT,
    "challanDate" TIMESTAMP(3),
    "shipFromLocationId" TEXT,
    "shipFromPartyName" TEXT,
    "shipToAddressId" TEXT NOT NULL,
    "consignerPartyName" TEXT NOT NULL,
    "consignerGstin" TEXT,
    "consignerAddress" TEXT,
    "issuerGstin" TEXT NOT NULL,
    "placeOfSupplyState" TEXT NOT NULL,
    "placeOfSupplyCode" TEXT NOT NULL,
    "status" "LegStatus" NOT NULL DEFAULT 'DRAFT',
    "legMaxDurationDays" INTEGER,
    "legDueDate" TIMESTAMP(3),
    "dispatchedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "installedAt" TIMESTAMP(3),
    "deInstalledAt" TIMESTAMP(3),
    "grnRecordedAt" TIMESTAMP(3),
    "grnEvidenceRef" TEXT,
    "grnSystemGenerated" BOOLEAN NOT NULL DEFAULT false,
    "grnVerificationResult" TEXT,
    "grnConditionNote" TEXT,
    "cancelledReasonCode" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "ewayBillNumber" TEXT,
    "ewayBillCancelledAt" TIMESTAMP(3),
    "carrierCode" TEXT,
    "carrierToken" TEXT,
    "awbNumber" TEXT,
    "dispatchConfirmationRef" TEXT,
    "totalTaxable" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalCgst" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalSgst" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalIgst" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalCess" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalInclTax" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MovementLeg_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovementLegLine" (
    "id" TEXT NOT NULL,
    "movementLegId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "assetId" TEXT,
    "productId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "serialNumber" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "valuationSource" "ValuationSource" NOT NULL,
    "unitValue" DECIMAL(18,2) NOT NULL,
    "taxableValue" DECIMAL(18,2) NOT NULL,
    "hsnCode" TEXT NOT NULL,
    "gstRate" DECIMAL(5,2) NOT NULL,
    "cgstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "cgstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "sgstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "sgstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "igstRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "igstAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "cessRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "cessAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(18,2) NOT NULL,
    "overrideReason" TEXT,

    CONSTRAINT "MovementLegLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegEvent" (
    "id" TEXT NOT NULL,
    "movementLegId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "fromStatus" "LegStatus",
    "toStatus" "LegStatus",
    "actorUserId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" JSONB,

    CONSTRAINT "LegEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaseEvent" (
    "id" TEXT NOT NULL,
    "demoCaseId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "actorUserId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" JSONB,

    CONSTRAINT "CaseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentTemplate" (
    "id" TEXT NOT NULL,
    "templateCode" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "bodyHtml" TEXT NOT NULL,
    "cssText" TEXT,
    "letterheadBlobPath" TEXT,
    "copyLabels" JSONB NOT NULL,
    "scopeGstin" TEXT,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "DocumentTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeneratedDocument" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "movementLegId" TEXT,
    "documentTypeCode" TEXT NOT NULL,
    "templateId" TEXT,
    "templateVersion" INTEGER,
    "copyLabel" TEXT,
    "blobPath" TEXT NOT NULL,
    "contentType" TEXT NOT NULL DEFAULT 'application/pdf',
    "sha256" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedByUserId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "supersedesId" TEXT,
    "regenerationReason" TEXT,
    "signatureStatus" TEXT NOT NULL DEFAULT 'UNSIGNED',
    "signedBlobPath" TEXT,
    "signedAt" TIMESTAMP(3),
    "signedByName" TEXT,

    CONSTRAINT "GeneratedDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attachment" (
    "id" TEXT NOT NULL,
    "demoRequestId" TEXT,
    "movementLegId" TEXT,
    "documentTypeCode" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "blobPath" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploadedByUserId" TEXT NOT NULL,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validatedByUserId" TEXT,
    "validatedAt" TIMESTAMP(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationRule" (
    "id" TEXT NOT NULL,
    "ruleCode" TEXT NOT NULL,
    "level" "NotificationLevel" NOT NULL,
    "triggerType" TEXT NOT NULL,
    "offsetDays" INTEGER,
    "cadenceDays" INTEGER,
    "severity" TEXT NOT NULL DEFAULT 'INFO',
    "recipientRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ccRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "templateCode" TEXT,
    "appliesToCategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "NotificationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "ruleCode" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "recipients" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportBatch" (
    "id" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceChannel" "ImportSourceChannel" NOT NULL,
    "sourceFileName" TEXT NOT NULL,
    "sourceFileHash" TEXT NOT NULL,
    "senderAddress" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uploadedByUserId" TEXT,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "acceptedCount" INTEGER NOT NULL DEFAULT 0,
    "rejectedCount" INTEGER NOT NULL DEFAULT 0,
    "unchangedCount" INTEGER NOT NULL DEFAULT 0,
    "status" "ImportStatus" NOT NULL DEFAULT 'RECEIVED',
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "ImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportRow" (
    "id" TEXT NOT NULL,
    "importBatchId" TEXT NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "rawValues" JSONB NOT NULL,
    "outcome" TEXT NOT NULL,
    "message" TEXT,

    CONSTRAINT "ImportRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportException" (
    "id" TEXT NOT NULL,
    "importBatchId" TEXT NOT NULL,
    "rowNumber" INTEGER,
    "exceptionType" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'ERROR',
    "assetId" TEXT,
    "fieldName" TEXT,
    "fileValue" TEXT,
    "systemValue" TEXT,
    "message" TEXT NOT NULL,
    "assignedTo" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,

    CONSTRAINT "ImportException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fieldName" TEXT,
    "oldValue" TEXT,
    "newValue" TEXT,
    "actorUserId" TEXT,
    "actorName" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correlationId" TEXT,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboxMessage" (
    "id" TEXT NOT NULL,
    "messageType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "correlationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutboxMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AppUser_entraObjectId_key" ON "AppUser"("entraObjectId");

-- CreateIndex
CREATE UNIQUE INDEX "AppUser_email_key" ON "AppUser"("email");

-- CreateIndex
CREATE INDEX "AppUser_isActive_idx" ON "AppUser"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AppRoleAssignment_userId_roleKey_key" ON "AppRoleAssignment"("userId", "roleKey");

-- CreateIndex
CREATE UNIQUE INDEX "Location_code_key" ON "Location"("code");

-- CreateIndex
CREATE INDEX "Location_isOriginWarehouse_idx" ON "Location"("isOriginWarehouse");

-- CreateIndex
CREATE UNIQUE INDEX "Product_catalogueNumber_key" ON "Product"("catalogueNumber");

-- CreateIndex
CREATE INDEX "Product_description_idx" ON "Product"("description");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_sapCustomerCode_key" ON "Customer"("sapCustomerCode");

-- CreateIndex
CREATE INDEX "Customer_name_idx" ON "Customer"("name");

-- CreateIndex
CREATE INDEX "Customer_city_idx" ON "Customer"("city");

-- CreateIndex
CREATE INDEX "ShipToAddress_customerId_idx" ON "ShipToAddress"("customerId");

-- CreateIndex
CREATE INDEX "DemoAsset_serialNumber_idx" ON "DemoAsset"("serialNumber");

-- CreateIndex
CREATE INDEX "DemoAsset_productId_idx" ON "DemoAsset"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "DemoAsset_companyCode_assetNumber_assetSubNumber_key" ON "DemoAsset"("companyCode", "assetNumber", "assetSubNumber");

-- CreateIndex
CREATE INDEX "AssetStatus_status_idx" ON "AssetStatus"("status");

-- CreateIndex
CREATE INDEX "AssetStatus_currentCaseId_idx" ON "AssetStatus"("currentCaseId");

-- CreateIndex
CREATE INDEX "AssetStatusHistory_assetId_occurredAt_idx" ON "AssetStatusHistory"("assetId", "occurredAt");

-- CreateIndex
CREATE INDEX "Reservation_demoRequestId_idx" ON "Reservation"("demoRequestId");

-- CreateIndex
CREATE INDEX "Reservation_status_expiresAt_idx" ON "Reservation"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "AvailabilitySubscription_productId_notifiedAt_idx" ON "AvailabilitySubscription"("productId", "notifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CategoryDocumentRequirement_categoryCode_documentTypeCode_p_key" ON "CategoryDocumentRequirement"("categoryCode", "documentTypeCode", "phase");

-- CreateIndex
CREATE INDEX "ApprovalMatrix_categoryCode_division_requestingFunction_idx" ON "ApprovalMatrix"("categoryCode", "division", "requestingFunction");

-- CreateIndex
CREATE UNIQUE INDEX "NumberingSeries_seriesCode_periodKey_key" ON "NumberingSeries"("seriesCode", "periodKey");

-- CreateIndex
CREATE UNIQUE INDEX "NumberAllocation_formattedNumber_key" ON "NumberAllocation"("formattedNumber");

-- CreateIndex
CREATE UNIQUE INDEX "NumberAllocation_movementLegId_key" ON "NumberAllocation"("movementLegId");

-- CreateIndex
CREATE INDEX "NumberAllocation_status_idx" ON "NumberAllocation"("status");

-- CreateIndex
CREATE UNIQUE INDEX "NumberAllocation_seriesCode_periodKey_sequenceValue_key" ON "NumberAllocation"("seriesCode", "periodKey", "sequenceValue");

-- CreateIndex
CREATE UNIQUE INDEX "DemoRequest_requestRef_key" ON "DemoRequest"("requestRef");

-- CreateIndex
CREATE INDEX "DemoRequest_status_idx" ON "DemoRequest"("status");

-- CreateIndex
CREATE INDEX "DemoRequest_requestorUserId_idx" ON "DemoRequest"("requestorUserId");

-- CreateIndex
CREATE INDEX "DemoRequestLine_demoRequestId_idx" ON "DemoRequestLine"("demoRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalTask_tokenHash_key" ON "ApprovalTask"("tokenHash");

-- CreateIndex
CREATE INDEX "ApprovalTask_status_dueAt_idx" ON "ApprovalTask"("status", "dueAt");

-- CreateIndex
CREATE INDEX "ApprovalTask_approverUserId_status_idx" ON "ApprovalTask"("approverUserId", "status");

-- CreateIndex
CREATE INDEX "ApprovalDecision_approvalTaskId_idx" ON "ApprovalDecision"("approvalTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "DemoCase_caseRef_key" ON "DemoCase"("caseRef");

-- CreateIndex
CREATE INDEX "DemoCase_status_idx" ON "DemoCase"("status");

-- CreateIndex
CREATE INDEX "DemoCase_assetId_idx" ON "DemoCase"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "MovementLeg_challanNumber_key" ON "MovementLeg"("challanNumber");

-- CreateIndex
CREATE INDEX "MovementLeg_status_idx" ON "MovementLeg"("status");

-- CreateIndex
CREATE UNIQUE INDEX "MovementLeg_demoCaseId_legSequence_key" ON "MovementLeg"("demoCaseId", "legSequence");

-- CreateIndex
CREATE UNIQUE INDEX "MovementLegLine_movementLegId_lineNumber_key" ON "MovementLegLine"("movementLegId", "lineNumber");

-- CreateIndex
CREATE INDEX "LegEvent_movementLegId_occurredAt_idx" ON "LegEvent"("movementLegId", "occurredAt");

-- CreateIndex
CREATE INDEX "CaseEvent_demoCaseId_occurredAt_idx" ON "CaseEvent"("demoCaseId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentTemplate_templateCode_version_key" ON "DocumentTemplate"("templateCode", "version");

-- CreateIndex
CREATE UNIQUE INDEX "GeneratedDocument_supersedesId_key" ON "GeneratedDocument"("supersedesId");

-- CreateIndex
CREATE INDEX "GeneratedDocument_entityType_entityId_idx" ON "GeneratedDocument"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "Attachment_demoRequestId_idx" ON "Attachment"("demoRequestId");

-- CreateIndex
CREATE INDEX "Attachment_movementLegId_idx" ON "Attachment"("movementLegId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationRule_ruleCode_key" ON "NotificationRule"("ruleCode");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationLog_ruleCode_entityType_entityId_scheduledFor_key" ON "NotificationLog"("ruleCode", "entityType", "entityId", "scheduledFor");

-- CreateIndex
CREATE INDEX "ImportBatch_sourceType_receivedAt_idx" ON "ImportBatch"("sourceType", "receivedAt");

-- CreateIndex
CREATE INDEX "ImportRow_importBatchId_outcome_idx" ON "ImportRow"("importBatchId", "outcome");

-- CreateIndex
CREATE INDEX "ImportException_importBatchId_resolvedAt_idx" ON "ImportException"("importBatchId", "resolvedAt");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_occurredAt_idx" ON "AuditEvent"("entityType", "entityId", "occurredAt");

-- CreateIndex
CREATE INDEX "AuditEvent_occurredAt_idx" ON "AuditEvent"("occurredAt");

-- CreateIndex
CREATE INDEX "OutboxMessage_status_availableAt_idx" ON "OutboxMessage"("status", "availableAt");

-- AddForeignKey
ALTER TABLE "AppUser" ADD CONSTRAINT "AppUser_defaultLocationId_fkey" FOREIGN KEY ("defaultLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppRoleAssignment" ADD CONSTRAINT "AppRoleAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipToAddress" ADD CONSTRAINT "ShipToAddress_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoAsset" ADD CONSTRAINT "DemoAsset_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetStatus" ADD CONSTRAINT "AssetStatus_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "DemoAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetStatus" ADD CONSTRAINT "AssetStatus_currentLocationId_fkey" FOREIGN KEY ("currentLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetStatus" ADD CONSTRAINT "AssetStatus_currentCaseId_fkey" FOREIGN KEY ("currentCaseId") REFERENCES "DemoCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetStatus" ADD CONSTRAINT "AssetStatus_currentLegId_fkey" FOREIGN KEY ("currentLegId") REFERENCES "MovementLeg"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetStatusHistory" ADD CONSTRAINT "AssetStatusHistory_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "DemoAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "DemoAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_reservedByUserId_fkey" FOREIGN KEY ("reservedByUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategoryDocumentRequirement" ADD CONSTRAINT "CategoryDocumentRequirement_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "CategoryMaster"("categoryCode") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategoryDocumentRequirement" ADD CONSTRAINT "CategoryDocumentRequirement_documentTypeCode_fkey" FOREIGN KEY ("documentTypeCode") REFERENCES "DocumentType"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalMatrix" ADD CONSTRAINT "ApprovalMatrix_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "CategoryMaster"("categoryCode") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberAllocation" ADD CONSTRAINT "NumberAllocation_seriesCode_fkey" FOREIGN KEY ("seriesCode") REFERENCES "NumberingSeries"("seriesCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberAllocation" ADD CONSTRAINT "NumberAllocation_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "CategoryMaster"("categoryCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_demoCaseId_fkey" FOREIGN KEY ("demoCaseId") REFERENCES "DemoCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_requestorUserId_fkey" FOREIGN KEY ("requestorUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_raisedByUserId_fkey" FOREIGN KEY ("raisedByUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_shipToAddressId_fkey" FOREIGN KEY ("shipToAddressId") REFERENCES "ShipToAddress"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequest" ADD CONSTRAINT "DemoRequest_shipFromLocationId_fkey" FOREIGN KEY ("shipFromLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequestLine" ADD CONSTRAINT "DemoRequestLine_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoRequestLine" ADD CONSTRAINT "DemoRequestLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalTask" ADD CONSTRAINT "ApprovalTask_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalTask" ADD CONSTRAINT "ApprovalTask_approverUserId_fkey" FOREIGN KEY ("approverUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalDecision" ADD CONSTRAINT "ApprovalDecision_approvalTaskId_fkey" FOREIGN KEY ("approvalTaskId") REFERENCES "ApprovalTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalDecision" ADD CONSTRAINT "ApprovalDecision_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoCase" ADD CONSTRAINT "DemoCase_categoryCode_fkey" FOREIGN KEY ("categoryCode") REFERENCES "CategoryMaster"("categoryCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoCase" ADD CONSTRAINT "DemoCase_requestorUserId_fkey" FOREIGN KEY ("requestorUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoCase" ADD CONSTRAINT "DemoCase_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "DemoAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoCase" ADD CONSTRAINT "DemoCase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoCase" ADD CONSTRAINT "DemoCase_originLocationId_fkey" FOREIGN KEY ("originLocationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLeg" ADD CONSTRAINT "MovementLeg_demoCaseId_fkey" FOREIGN KEY ("demoCaseId") REFERENCES "DemoCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLeg" ADD CONSTRAINT "MovementLeg_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLeg" ADD CONSTRAINT "MovementLeg_shipFromLocationId_fkey" FOREIGN KEY ("shipFromLocationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLeg" ADD CONSTRAINT "MovementLeg_shipToAddressId_fkey" FOREIGN KEY ("shipToAddressId") REFERENCES "ShipToAddress"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLegLine" ADD CONSTRAINT "MovementLegLine_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLegLine" ADD CONSTRAINT "MovementLegLine_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "DemoAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovementLegLine" ADD CONSTRAINT "MovementLegLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegEvent" ADD CONSTRAINT "LegEvent_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaseEvent" ADD CONSTRAINT "CaseEvent_demoCaseId_fkey" FOREIGN KEY ("demoCaseId") REFERENCES "DemoCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedDocument" ADD CONSTRAINT "GeneratedDocument_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "DocumentTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedDocument" ADD CONSTRAINT "GeneratedDocument_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneratedDocument" ADD CONSTRAINT "GeneratedDocument_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "GeneratedDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_documentTypeCode_fkey" FOREIGN KEY ("documentTypeCode") REFERENCES "DocumentType"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportRow" ADD CONSTRAINT "ImportRow_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportException" ADD CONSTRAINT "ImportException_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ===========================================================================
-- Guarantees that belong to the database, not to application code.
-- Architecture Blueprint DIMS-ARC-001 v0.2, sections 6, 7 and AP-5.
-- ===========================================================================

-- Reservation exclusivity (section 7).
--
-- One ACTIVE reservation per asset, enforced by the database. A read-then-write
-- check in the application has a race window; a partial unique index has none.
-- The loser of a race gets a deterministic unique violation, which the service
-- translates into a domain error naming the holder and the time — never a 500.
CREATE UNIQUE INDEX "UX_Reservation_ActiveAsset"
    ON "Reservation" ("assetId")
 WHERE "status" = 'ACTIVE';

-- Exactly one origin warehouse.
--
-- The direction rule (C-11) tests every destination against this flag. Two rows
-- carrying it would make direction ambiguous and could send a leg to the wrong
-- statutory series, so the database refuses the second one.
CREATE UNIQUE INDEX "UX_Location_SingleOriginWarehouse"
    ON "Location" ((true))
 WHERE "isOriginWarehouse" = true;

-- The audit trail is append-only (AP-5, C-6).
--
-- In Azure the application identity is granted INSERT and SELECT only. That
-- grant does not exist locally, so the same guarantee is enforced by a trigger
-- and both environments behave identically.
CREATE OR REPLACE FUNCTION dims_audit_is_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'AuditEvent is append-only: % is not permitted', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "AuditEvent_no_update"
    BEFORE UPDATE ON "AuditEvent"
    FOR EACH ROW EXECUTE FUNCTION dims_audit_is_append_only();

CREATE TRIGGER "AuditEvent_no_delete"
    BEFORE DELETE ON "AuditEvent"
    FOR EACH ROW EXECUTE FUNCTION dims_audit_is_append_only();

-- Approval decisions are immutable — a reversal is a new row, never an update.
CREATE TRIGGER "ApprovalDecision_no_update"
    BEFORE UPDATE ON "ApprovalDecision"
    FOR EACH ROW EXECUTE FUNCTION dims_audit_is_append_only();

-- A challan number, once stamped on a leg, is never changed or cleared.
-- Cancelling a challan sets a status; it does not release the number.
CREATE OR REPLACE FUNCTION dims_challan_number_is_immutable() RETURNS trigger AS $$
BEGIN
    IF OLD."challanNumber" IS NOT NULL AND NEW."challanNumber" IS DISTINCT FROM OLD."challanNumber" THEN
        RAISE EXCEPTION
            'Challan number % is allocated and cannot be changed or reused', OLD."challanNumber";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "MovementLeg_challan_number_immutable"
    BEFORE UPDATE ON "MovementLeg"
    FOR EACH ROW EXECUTE FUNCTION dims_challan_number_is_immutable();

-- The case clock is computed only from firstDispatchedAt and grnAt (C-12).
-- Neither may be moved once set: the statutory position of a case must be
-- provably invariant across leg creation, cancellation and completion.
CREATE OR REPLACE FUNCTION dims_case_clock_is_write_once() RETURNS trigger AS $$
BEGIN
    IF OLD."firstDispatchedAt" IS NOT NULL
       AND NEW."firstDispatchedAt" IS DISTINCT FROM OLD."firstDispatchedAt" THEN
        RAISE EXCEPTION 'DemoCase.firstDispatchedAt is write-once; the statutory clock cannot be restarted';
    END IF;
    IF OLD."grnAt" IS NOT NULL AND NEW."grnAt" IS DISTINCT FROM OLD."grnAt" THEN
        RAISE EXCEPTION 'DemoCase.grnAt is write-once; the statutory clock cannot be reopened';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "DemoCase_clock_write_once"
    BEFORE UPDATE ON "DemoCase"
    FOR EACH ROW EXECUTE FUNCTION dims_case_clock_is_write_once();
