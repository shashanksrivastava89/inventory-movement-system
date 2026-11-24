-- The name printed under "Issuer of Delivery Challan", as its own field on the location
-- (25-Sep-2026: "include another master data detail, Challan Issuer ... keep it exactly like
-- the letterhead details for now"). It starts as the letterhead's company wherever one is on
-- file, so the next challan prints what the letterhead says; Master data edits it from there.
ALTER TABLE "Location" ADD COLUMN "challanIssuerName" TEXT;

UPDATE "Location"
SET "challanIssuerName" = "legalName"
WHERE "legalName" IS NOT NULL AND "challanIssuerName" IS NULL;
