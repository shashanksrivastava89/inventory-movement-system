-- DIMS keeps the demo inventory: a unit is known by its catalogue number and
-- serial, or by a number of DIMS's own where it has no serial.
--
-- Nothing upstream owns the demo inventory -- the register is a workbook
-- somebody maintains by hand -- so the business asked for DIMS to be the
-- record, with every row operation in Master data. Three things follow.
--
--   1. Every unit has a number of its own, from a sequence. Existing units are
--      numbered in the order they arrived; a unit DIMS adds takes the next.
--      It is what names a unit with no serial -- 125 of the register's 371 --
--      and what the downloaded register carries, so a serial-less row finds
--      its unit when the file comes back.
--   2. A unit is always a unit of something: productId is required. And the
--      Finance asset number is not: a unit added in DIMS has none.
--   3. One active unit per catalogue number and serial, enforced by the
--      database. A partial index, because a unit with no serial is never a
--      duplicate and a retired one no longer holds its serial. Prisma cannot
--      express it, so it lives here (as UX_Reservation_ActiveAsset does) and
--      the service translates its violation into DUPLICATE_SERIAL.

-- A unit that belongs to no product cannot be given one here: which product
-- it is, is a person's answer.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "DemoAsset" WHERE "productId" IS NULL) THEN
    RAISE EXCEPTION 'Some units have no catalogue number (DemoAsset.productId is null). Give each one a product in Master data, then migrate again.';
  END IF;
END $$;

-- The one duplicate the register ever carried (1961518 · 624BR860787, on two
-- of Finance's assets) is settled the way the seed settles it: the unit whose
-- Finance spelling matches the register's keeps the serial, otherwise the
-- first by asset number, and the other is retired. A duplicate that is out on
-- a case is not a thing a migration can decide, so that stops here instead.
DO $$
DECLARE
  loser RECORD;
BEGIN
  FOR loser IN
    SELECT id, "assetNumber", "serialNumber" FROM (
      SELECT a.id, a."assetNumber", a."serialNumber",
             row_number() OVER (
               PARTITION BY a."productId", a."serialNumber"
               ORDER BY (COALESCE(a."serialNumberRaw", a."serialNumber") = a."serialNumber") DESC,
                        a."assetNumber" NULLS LAST, a.id
             ) AS place
        FROM "DemoAsset" a
       WHERE a."serialNumber" IS NOT NULL AND a."isActive"
    ) ranked
    WHERE place > 1
  LOOP
    IF EXISTS (
      SELECT 1 FROM "AssetStatus" s
       WHERE s."assetId" = loser.id AND (s."currentCaseId" IS NOT NULL OR s."currentLegId" IS NOT NULL)
    ) THEN
      RAISE EXCEPTION 'Asset % shares serial % with another unit of its catalogue number and is out on a case. Correct one serial in Master data, then migrate again.', loser."assetNumber", loser."serialNumber";
    END IF;
    RAISE NOTICE 'Retiring asset %: serial % already names another unit of its catalogue number.', loser."assetNumber", loser."serialNumber";
    UPDATE "DemoAsset" SET "isActive" = false, "deactivationDate" = now() WHERE id = loser.id;
    UPDATE "AssetStatus" SET status = 'INACTIVE' WHERE "assetId" = loser.id;
  END LOOP;
END $$;

-- 1. The unit number.
CREATE SEQUENCE "DemoAsset_unitNumber_seq";
ALTER TABLE "DemoAsset" ADD COLUMN "unitNumber" INTEGER;
UPDATE "DemoAsset" d
   SET "unitNumber" = n.place
  FROM (SELECT id, row_number() OVER (ORDER BY "createdAt", "assetNumber", id) AS place FROM "DemoAsset") n
 WHERE d.id = n.id;
SELECT setval('"DemoAsset_unitNumber_seq"', COALESCE((SELECT max("unitNumber") FROM "DemoAsset"), 0) + 1, false);
ALTER TABLE "DemoAsset" ALTER COLUMN "unitNumber" SET DEFAULT nextval('"DemoAsset_unitNumber_seq"');
ALTER TABLE "DemoAsset" ALTER COLUMN "unitNumber" SET NOT NULL;
ALTER SEQUENCE "DemoAsset_unitNumber_seq" OWNED BY "DemoAsset"."unitNumber";
CREATE UNIQUE INDEX "DemoAsset_unitNumber_key" ON "DemoAsset"("unitNumber");

-- 2. Always a unit of something; not always one of Finance's.
ALTER TABLE "DemoAsset" DROP CONSTRAINT "DemoAsset_productId_fkey";
ALTER TABLE "DemoAsset" ALTER COLUMN "productId" SET NOT NULL;
ALTER TABLE "DemoAsset" ADD CONSTRAINT "DemoAsset_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DemoAsset" ALTER COLUMN "assetNumber" DROP NOT NULL;

-- 3. One active unit per catalogue number and serial.
CREATE UNIQUE INDEX "UX_DemoAsset_ProductSerial"
    ON "DemoAsset" ("productId", "serialNumber")
 WHERE "serialNumber" IS NOT NULL AND "isActive";
