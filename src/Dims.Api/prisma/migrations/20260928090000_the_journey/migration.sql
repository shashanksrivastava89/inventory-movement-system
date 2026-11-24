-- The redesign after Jorja's 25-Sep review (28-Sep-2026). Additive only.
--
-- pickupDate: the day the carrier said it would collect, recorded with the
-- booking ("Blue Dart collects 28-Sep"). A plan, never the dispatch.
-- pickupRequestOutside / docketSentOutside: sent from Outlook and recorded
-- after the event ("It has already gone").
-- goneWithout: what such a movement went without (NO_DOCKET, NO_EWAY_BILL,
-- NO_PART_B), kept as a flag rather than refused.

-- AlterTable
ALTER TABLE "MovementLeg" ADD COLUMN     "docketSentOutside" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "goneWithout" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "pickupDate" TIMESTAMP(3),
ADD COLUMN     "pickupRequestOutside" BOOLEAN NOT NULL DEFAULT false;
