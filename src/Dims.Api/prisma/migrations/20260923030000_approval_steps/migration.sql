-- An approval task becomes one step of one round of a request's approval.
--
-- Until now a task was one approver, named in a column, with a delegate named
-- in another that carried no foreign key. The business's approval matrix needs
-- more than that: a review, the desk and the manager, each a step of the same
-- send; a pool of reviewers any one of whom may act; and a send-back that ends
-- a round so the resend starts the next. So who may act moves into a table of
-- candidates, every one of them indexed, and the task learns which round and
-- which level it is.
--
-- A request routed by the category table keeps exactly one step per round, at
-- APPROVE, with the approver it always had. Every existing task is backfilled
-- that way below: its own round, its approver as the PRIMARY candidate, its
-- delegate -- where the delegate still exists -- as the DELEGATE one, the link
-- bound to the approver it was mailed to, and "became somebody's" set to the
-- moment it was created, which is what it always meant.

-- AlterTable
ALTER TABLE "ApprovalTask" ADD COLUMN     "activatedAt" TIMESTAMP(3),
ADD COLUMN     "approvalRouteId" TEXT,
ADD COLUMN     "candidateRole" "RoleKey",
ADD COLUMN     "level" "ApprovalLevel" NOT NULL DEFAULT 'APPROVE',
ADD COLUMN     "round" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "sequence" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "skipReason" TEXT,
ADD COLUMN     "tokenUserId" TEXT;

-- AlterTable
ALTER TABLE "DemoRequest" ADD COLUMN     "currentRound" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "routingMode" "RoutingMode" NOT NULL DEFAULT 'CATEGORY';

-- CreateTable
CREATE TABLE "ApprovalTaskCandidate" (
    "id" TEXT NOT NULL,
    "approvalTaskId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "CandidateKind" NOT NULL DEFAULT 'PRIMARY',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalTaskCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RequestRound" (
    "id" TEXT NOT NULL,
    "demoRequestId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "routingMode" "RoutingMode" NOT NULL,
    "snapshot" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "changeNote" TEXT,
    "sentByUserId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentBackByUserId" TEXT,
    "sentBackAt" TIMESTAMP(3),
    "sentBackReason" TEXT,

    CONSTRAINT "RequestRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RequestCorrection" (
    "id" TEXT NOT NULL,
    "demoRequestId" TEXT NOT NULL,
    "round" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB,
    "correctedByUserId" TEXT NOT NULL,
    "discardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RequestCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRoute" (
    "id" TEXT NOT NULL,
    "division" "Division" NOT NULL,
    "team" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "reviewerUserId" TEXT,
    "deskUserId" TEXT,
    "managerUserId" TEXT,
    "extensionUserId" TEXT,
    "sheetRow" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovalRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoExtension" (
    "id" TEXT NOT NULL,
    "movementLegId" TEXT NOT NULL,
    "raisedByUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "runsTo" TIMESTAMP(3) NOT NULL,
    "askedTo" TIMESTAMP(3) NOT NULL,
    "days" INTEGER NOT NULL,
    "status" "ExtensionStatus" NOT NULL DEFAULT 'PENDING',
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "dueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemoExtension_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemoExtensionCandidate" (
    "id" TEXT NOT NULL,
    "demoExtensionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "DemoExtensionCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalTaskCandidate_userId_idx" ON "ApprovalTaskCandidate"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalTaskCandidate_approvalTaskId_userId_key" ON "ApprovalTaskCandidate"("approvalTaskId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "RequestRound_demoRequestId_round_key" ON "RequestRound"("demoRequestId", "round");

-- CreateIndex
CREATE INDEX "RequestCorrection_demoRequestId_round_idx" ON "RequestCorrection"("demoRequestId", "round");

-- CreateIndex
CREATE INDEX "ApprovalRoute_requesterUserId_isActive_idx" ON "ApprovalRoute"("requesterUserId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRoute_requesterUserId_division_team_region_key" ON "ApprovalRoute"("requesterUserId", "division", "team", "region");

-- CreateIndex
CREATE INDEX "DemoExtension_movementLegId_status_idx" ON "DemoExtension"("movementLegId", "status");

-- CreateIndex
CREATE INDEX "DemoExtension_status_dueAt_idx" ON "DemoExtension"("status", "dueAt");

-- CreateIndex
CREATE INDEX "DemoExtensionCandidate_userId_idx" ON "DemoExtensionCandidate"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "DemoExtensionCandidate_demoExtensionId_userId_key" ON "DemoExtensionCandidate"("demoExtensionId", "userId");

-- CreateIndex
CREATE INDEX "ApprovalTask_demoRequestId_level_idx" ON "ApprovalTask"("demoRequestId", "level");

-- AddForeignKey
ALTER TABLE "ApprovalTask" ADD CONSTRAINT "ApprovalTask_approvalRouteId_fkey" FOREIGN KEY ("approvalRouteId") REFERENCES "ApprovalRoute"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalTask" ADD CONSTRAINT "ApprovalTask_tokenUserId_fkey" FOREIGN KEY ("tokenUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalTaskCandidate" ADD CONSTRAINT "ApprovalTaskCandidate_approvalTaskId_fkey" FOREIGN KEY ("approvalTaskId") REFERENCES "ApprovalTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalTaskCandidate" ADD CONSTRAINT "ApprovalTaskCandidate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestRound" ADD CONSTRAINT "RequestRound_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestRound" ADD CONSTRAINT "RequestRound_sentByUserId_fkey" FOREIGN KEY ("sentByUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestRound" ADD CONSTRAINT "RequestRound_sentBackByUserId_fkey" FOREIGN KEY ("sentBackByUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestCorrection" ADD CONSTRAINT "RequestCorrection_demoRequestId_fkey" FOREIGN KEY ("demoRequestId") REFERENCES "DemoRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestCorrection" ADD CONSTRAINT "RequestCorrection_correctedByUserId_fkey" FOREIGN KEY ("correctedByUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRoute" ADD CONSTRAINT "ApprovalRoute_requesterUserId_fkey" FOREIGN KEY ("requesterUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRoute" ADD CONSTRAINT "ApprovalRoute_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRoute" ADD CONSTRAINT "ApprovalRoute_deskUserId_fkey" FOREIGN KEY ("deskUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRoute" ADD CONSTRAINT "ApprovalRoute_managerUserId_fkey" FOREIGN KEY ("managerUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRoute" ADD CONSTRAINT "ApprovalRoute_extensionUserId_fkey" FOREIGN KEY ("extensionUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoExtension" ADD CONSTRAINT "DemoExtension_movementLegId_fkey" FOREIGN KEY ("movementLegId") REFERENCES "MovementLeg"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoExtension" ADD CONSTRAINT "DemoExtension_raisedByUserId_fkey" FOREIGN KEY ("raisedByUserId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoExtension" ADD CONSTRAINT "DemoExtension_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "AppUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoExtensionCandidate" ADD CONSTRAINT "DemoExtensionCandidate_demoExtensionId_fkey" FOREIGN KEY ("demoExtensionId") REFERENCES "DemoExtension"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemoExtensionCandidate" ADD CONSTRAINT "DemoExtensionCandidate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "AppUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- The backfill, before the old columns go.
-- ---------------------------------------------------------------------------

-- Each existing task was its own send. (There is one per request in every
-- environment looked at; numbering them anyway keeps the unique key honest.)
UPDATE "ApprovalTask" AS t
   SET "round" = r.n
  FROM (SELECT "id", row_number() OVER (PARTITION BY "demoRequestId" ORDER BY "createdAt", "id") AS n
          FROM "ApprovalTask") AS r
 WHERE t."id" = r."id";

UPDATE "ApprovalTask" SET "activatedAt" = "createdAt", "tokenUserId" = "approverUserId";

INSERT INTO "ApprovalTaskCandidate" ("id", "approvalTaskId", "userId", "kind", "createdAt")
SELECT gen_random_uuid()::text, t."id", t."approverUserId", 'PRIMARY', t."createdAt"
  FROM "ApprovalTask" AS t;

INSERT INTO "ApprovalTaskCandidate" ("id", "approvalTaskId", "userId", "kind", "createdAt")
SELECT gen_random_uuid()::text, t."id", t."delegateUserId", 'DELEGATE', t."createdAt"
  FROM "ApprovalTask" AS t
 WHERE t."delegateUserId" IS NOT NULL
   AND t."delegateUserId" <> t."approverUserId"
   AND EXISTS (SELECT 1 FROM "AppUser" AS u WHERE u."id" = t."delegateUserId");

-- A request sent before this has been sent once, or as many times as it has tasks.
UPDATE "DemoRequest" AS d
   SET "currentRound" = COALESCE(
         (SELECT max(t."round") FROM "ApprovalTask" AS t WHERE t."demoRequestId" = d."id"),
         CASE WHEN d."submittedAt" IS NOT NULL THEN 1 ELSE 0 END);

-- ---------------------------------------------------------------------------
-- And the single approver goes: the candidates are the only answer now.
-- ---------------------------------------------------------------------------

ALTER TABLE "ApprovalTask" DROP CONSTRAINT "ApprovalTask_approverUserId_fkey";
DROP INDEX "ApprovalTask_approverUserId_status_idx";
ALTER TABLE "ApprovalTask" DROP COLUMN "approverUserId", DROP COLUMN "delegateUserId";

CREATE UNIQUE INDEX "ApprovalTask_demoRequestId_round_sequence_key" ON "ApprovalTask"("demoRequestId", "round", "sequence");
