-- The demo inventory list says Instrument, Accessories or Software.
--
-- DIMS held that as a boolean, `isAccessory`, which can say two of the three.
-- So the register's one Software row came back out of DIMS calling itself an
-- accessory, and -- worse -- every unit loaded before the register grew its
-- Category column kept the column default and came back calling itself an
-- instrument, which is what UAT is showing today: 371 instruments, no
-- accessories at all.
--
-- The backfill below can only recover what the boolean could hold. Software
-- and anything never written come back from the register itself, through the
-- import or the seed.

CREATE TYPE "AssetCategory" AS ENUM ('INSTRUMENT', 'ACCESSORY', 'SOFTWARE');

ALTER TABLE "DemoAsset"
  ADD COLUMN "category" "AssetCategory" NOT NULL DEFAULT 'INSTRUMENT';

UPDATE "DemoAsset" SET "category" = 'ACCESSORY' WHERE "isAccessory" = true;

ALTER TABLE "DemoAsset" DROP COLUMN "isAccessory";
