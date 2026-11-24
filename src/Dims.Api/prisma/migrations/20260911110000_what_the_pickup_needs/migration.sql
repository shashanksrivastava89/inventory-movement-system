-- What the pickup form and the challan's consigner block were missing.
--
-- Blue Dart is asked for a pickup with the number of boxes, the approximate
-- weight, air or road, and a person to ask for at the door. The desk answers
-- those at review, before the challan is drawn, so they sit on the request; and
-- they are copied onto the leg because a return is its own movement — the box
-- that comes home is not the box that went out — and a return has no review.

CREATE TYPE "DispatchMode" AS ENUM ('AIR', 'ROAD');

ALTER TABLE "DemoRequest"
  ADD COLUMN "dispatchMode"       "DispatchMode",
  ADD COLUMN "pickupContactName"  TEXT,
  ADD COLUMN "pickupContactPhone" TEXT;

ALTER TABLE "MovementLeg"
  ADD COLUMN "boxCount"           INTEGER,
  ADD COLUMN "approxWeightKg"     DECIMAL(10,2),
  ADD COLUMN "dispatchMode"       "DispatchMode",
  ADD COLUMN "pickupContactName"  TEXT,
  ADD COLUMN "pickupContactPhone" TEXT;
