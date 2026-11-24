-- A carrier DIMS can book a movement with, as a row rather than as a table in
-- two source files. Adding Expeditors used to mean a deployment, and its
-- account code -- which prints on every pickup request -- had nowhere to live.
--
-- Blue Dart carries over the account code that was on the origin location,
-- because that is whose account it was.

-- CreateTable
CREATE TABLE "LogisticsProvider" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "accountCode" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LogisticsProvider_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LogisticsProvider_key_key" ON "LogisticsProvider"("key");

-- CreateIndex
CREATE INDEX "LogisticsProvider_isActive_sortOrder_idx" ON "LogisticsProvider"("isActive", "sortOrder");

-- The two carriers the business actually uses. Blue Dart keeps the key every
-- existing movement already stores.
INSERT INTO "LogisticsProvider" ("id", "key", "name", "accountCode", "isActive", "sortOrder", "createdAt", "updatedAt")
SELECT gen_random_uuid(), 'BLUEDART', 'Blue Dart',
       (SELECT "carrierClientCode" FROM "Location" WHERE "isOriginWarehouse" = true LIMIT 1),
       true, 0, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "LogisticsProvider" WHERE "key" = 'BLUEDART');

INSERT INTO "LogisticsProvider" ("id", "key", "name", "accountCode", "isActive", "sortOrder", "createdAt", "updatedAt")
SELECT gen_random_uuid(), 'EXPEDITORS', 'Expeditors', NULL, true, 1, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "LogisticsProvider" WHERE "key" = 'EXPEDITORS');
