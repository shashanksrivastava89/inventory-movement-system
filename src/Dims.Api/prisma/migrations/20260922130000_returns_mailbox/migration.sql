-- Who at a location is expecting what comes back.
--
-- `contactEmail` is the person who hands a box to the courier and whose name
-- prints as the pickup contact. This is the person waiting for one. They are
-- not the same person at Chennai, and a return docket addressed to the first
-- of them told nobody that a box was on its way in.
ALTER TABLE "Location" ADD COLUMN     "returnsContactEmail" TEXT;
