-- The Chennai office letterhead, as data: what a delivery challan prints at its head.
--
-- Jorja, 24-Sep-2026: "the Delivery Challans should come from the Acme
-- letterhead". The letterhead is two pictures and no text, so what it says is
-- kept on the origin location, beside the address and GSTIN Master data already
-- edits, and each challan copies it into its snapshot when its number is drawn.

ALTER TABLE "Location" ADD COLUMN "legalName" TEXT;
ALTER TABLE "Location" ADD COLUMN "legalNote" TEXT;
ALTER TABLE "Location" ADD COLUMN "phone" TEXT;
ALTER TABLE "Location" ADD COLUMN "salesEmail" TEXT;
ALTER TABLE "Location" ADD COLUMN "supportPhones" TEXT;
ALTER TABLE "Location" ADD COLUMN "website" TEXT;
ALTER TABLE "Location" ADD COLUMN "cin" TEXT;
ALTER TABLE "Location" ADD COLUMN "drugLicence" TEXT;
ALTER TABLE "Location" ADD COLUMN "certification" TEXT;
