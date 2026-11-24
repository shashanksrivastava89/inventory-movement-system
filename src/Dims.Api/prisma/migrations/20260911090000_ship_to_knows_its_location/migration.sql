-- A ship-to address that is one of our own locations now says so by id.
--
-- Direction used to derive from an exact match of ShipToAddress.name against
-- Location.name. The origin is named "Acme Life Sciences India Pvt Ltd —
-- Chennai demo room" (em dash and all) while the customer master carries the
-- same site as five ordinary customer rows spelled five other ways — so a
-- return addressed through any of them derived FORWARD and drew a forward
-- challan number. The number series is statutory; that cannot be undone.
--
-- The backfill uses the same predicate the code used, so the foreign key and
-- the old name match agree on every existing row by construction. Location.name
-- is not unique, so an active duplicate would make the join pick arbitrarily —
-- checked before this runs.

ALTER TABLE "ShipToAddress" ADD COLUMN "locationId" TEXT;

ALTER TABLE "ShipToAddress"
  ADD CONSTRAINT "ShipToAddress_locationId_fkey"
  FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "ShipToAddress_locationId_idx" ON "ShipToAddress"("locationId");

UPDATE "ShipToAddress" s
   SET "locationId" = l."id"
  FROM "Location" l
 WHERE l."name" = s."name"
   AND l."isActive" = true
   AND s."locationId" IS NULL;

-- The origin's GSTIN was a placeholder. The finance-verified challan and the
-- SAP customer master both carry 33ZZPCZ3594F1ZQ for the Sholavaram site, and
-- the GSTIN is now one of the two facts a ship-to is matched on.
UPDATE "Location"
   SET "gstin" = '33ZZPCZ3594F1ZQ'
 WHERE "code" = 'CHN-DEMO'
   AND "gstin" = '33ZZSCZ6769C1ZM';

UPDATE "DocumentTemplate"
   SET "scopeGstin" = '33ZZPCZ3594F1ZQ'
 WHERE "templateCode" = 'DELIVERY_CHALLAN'
   AND "scopeGstin" = '33ZZSCZ6769C1ZM';
