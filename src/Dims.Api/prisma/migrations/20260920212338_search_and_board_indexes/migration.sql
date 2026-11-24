-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateIndex
CREATE INDEX "AppUser_displayName_trgm" ON "AppUser" USING GIN ("displayName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "AppUser_email_trgm" ON "AppUser" USING GIN ("email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "AuditEvent_action_trgm" ON "AuditEvent" USING GIN ("action" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "AuditEvent_actorName_trgm" ON "AuditEvent" USING GIN ("actorName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "AuditEvent_entityId_trgm" ON "AuditEvent" USING GIN ("entityId" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Customer_name_trgm" ON "Customer" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Customer_city_trgm" ON "Customer" USING GIN ("city" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Customer_sapCustomerCode_trgm" ON "Customer" USING GIN ("sapCustomerCode" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Customer_gstin_trgm" ON "Customer" USING GIN ("gstin" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "DemoAsset_serialNumber_trgm" ON "DemoAsset" USING GIN ("serialNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "DemoAsset_assetNumber_trgm" ON "DemoAsset" USING GIN ("assetNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "DemoAsset_inventoryNumber_trgm" ON "DemoAsset" USING GIN ("inventoryNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "DemoAsset_description1_trgm" ON "DemoAsset" USING GIN ("description1" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "DemoCase_createdAt_idx" ON "DemoCase"("createdAt");

-- CreateIndex
CREATE INDEX "DemoCase_requestorUserId_idx" ON "DemoCase"("requestorUserId");

-- CreateIndex
CREATE INDEX "DemoCase_status_firstDispatchedAt_idx" ON "DemoCase"("status", "firstDispatchedAt");

-- CreateIndex
CREATE INDEX "DemoRequest_createdAt_idx" ON "DemoRequest"("createdAt");

-- CreateIndex
CREATE INDEX "DemoRequest_demoCaseId_idx" ON "DemoRequest"("demoCaseId");

-- CreateIndex
CREATE INDEX "GeneratedDocument_movementLegId_documentTypeCode_version_idx" ON "GeneratedDocument"("movementLegId", "documentTypeCode", "version");

-- CreateIndex
CREATE INDEX "InAppNotification_entityType_entityId_idx" ON "InAppNotification"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "MovementLeg_demoCaseId_status_idx" ON "MovementLeg"("demoCaseId", "status");

-- CreateIndex
CREATE INDEX "MovementLeg_dispatchedAt_idx" ON "MovementLeg"("dispatchedAt");

-- CreateIndex
CREATE INDEX "MovementLeg_challanDate_idx" ON "MovementLeg"("challanDate");

-- CreateIndex
CREATE INDEX "OutboxMessage_createdAt_idx" ON "OutboxMessage"("createdAt");

-- CreateIndex
CREATE INDEX "Product_description_trgm" ON "Product" USING GIN ("description" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Product_catalogueNumber_trgm" ON "Product" USING GIN ("catalogueNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Reservation_assetId_status_idx" ON "Reservation"("assetId", "status");
