-- CreateTable
CREATE TABLE "DocketSend" (
    "id" TEXT NOT NULL,
    "movementLegId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentByUserId" TEXT,
    "resent" BOOLEAN NOT NULL DEFAULT false,
    "edited" BOOLEAN NOT NULL DEFAULT false,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "recipients" TEXT[],
    "acknowledged" TEXT[],

    CONSTRAINT "DocketSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocketPaper" (
    "id" TEXT NOT NULL,
    "docketSendId" TEXT NOT NULL,
    "attachmentId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,

    CONSTRAINT "DocketPaper_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DocketSend_movementLegId_sentAt_idx" ON "DocketSend"("movementLegId", "sentAt");

-- CreateIndex
CREATE INDEX "DocketPaper_attachmentId_idx" ON "DocketPaper"("attachmentId");

-- CreateIndex
CREATE UNIQUE INDEX "DocketPaper_docketSendId_attachmentId_key" ON "DocketPaper"("docketSendId", "attachmentId");

-- AddForeignKey
ALTER TABLE "DocketSend" ADD CONSTRAINT "DocketSend_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocketPaper" ADD CONSTRAINT "DocketPaper_docketSendId_fkey" FOREIGN KEY ("docketSendId") REFERENCES "DocketSend"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocketPaper" ADD CONSTRAINT "DocketPaper_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
