-- An instrument nobody has moved is at the warehouse, and now says so.
--
-- Every custody row in the register was seeded with no location at all, and
-- every screen papered over it by falling back to "home" when printing. That
-- read correctly and measured wrongly: the pin-code ranking had no pin to
-- compare, the review screen showed a bound unit standing nowhere, and the
-- pickup point of a shelf unit existed only as a fallback.
--
-- Free, on no case, on no leg: on the shelf at the origin warehouse.
UPDATE "AssetStatus"
SET "currentLocationId" = (SELECT id FROM "Location" WHERE "isOriginWarehouse" = true LIMIT 1)
WHERE "currentLocationId" IS NULL
  AND "currentCaseId" IS NULL
  AND "currentLegId" IS NULL;
