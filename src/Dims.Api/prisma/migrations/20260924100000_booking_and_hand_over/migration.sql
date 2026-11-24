-- Who hands the box over, where the docket goes; and when the booking was
-- recorded, which the rail used to read off the day the request was drawn.
ALTER TABLE "DemoRequest" ADD COLUMN "pickupContactEmail" TEXT;
ALTER TABLE "MovementLeg" ADD COLUMN "pickupContactEmail" TEXT;
ALTER TABLE "MovementLeg" ADD COLUMN "pickupBookedAt" TIMESTAMP(3);

-- The booking's own moment, from the event that recorded it where there is one.
UPDATE "MovementLeg" AS l
SET "pickupBookedAt" = e."at"
FROM (
  SELECT "movementLegId", MIN("occurredAt") AS "at"
  FROM "LegEvent"
  WHERE "toStatus" = 'PICKUP_BOOKED'
  GROUP BY "movementLegId"
) AS e
WHERE e."movementLegId" = l."id" AND l."pickupBookedAt" IS NULL;

-- A booking older than its event: the stamp it was read from until now.
UPDATE "MovementLeg"
SET "pickupBookedAt" = "pickupRequestedAt"
WHERE "pickupBookedAt" IS NULL
  AND ("carrierToken" IS NOT NULL OR "awbNumber" IS NOT NULL);
