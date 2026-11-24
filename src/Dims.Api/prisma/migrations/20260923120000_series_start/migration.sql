-- A challan series started where the paper stopped.
--
-- The notes from UAT: the Forward and Return series should continue from the
-- paper process's current number, set in the app, with the conflicts said out
-- loud and a way to reset the numbers DIMS issued inside the paper's range.
-- Starting at S says the paper used every number below S; a number DIMS issued
-- below S this year now names two challans, so it is voided — kept, with who
-- and when — and its movement is given a new number from S.

-- The register keeps a voided number as it was, and says why and by whom. Its
-- movement moves on to a new number, so the link is kept apart from the live one.
ALTER TABLE "NumberAllocation"
  ADD COLUMN "voidedAt" TIMESTAMP(3),
  ADD COLUMN "voidedByUserId" TEXT,
  ADD COLUMN "voidReason" TEXT,
  ADD COLUMN "voidedLegId" TEXT;

-- The movement remembers the number it carried before its reissue.
ALTER TABLE "MovementLeg"
  ADD COLUMN "voidedChallanNumber" TEXT,
  ADD COLUMN "challanReissuedAt" TIMESTAMP(3);

-- Every start, for the continuity report to read as the beginning of a run.
CREATE TABLE "NumberingSeriesStart" (
    "id" TEXT NOT NULL,
    "seriesCode" TEXT NOT NULL,
    "periodKey" TEXT NOT NULL,
    "startValue" INTEGER NOT NULL,
    "prefix" TEXT NOT NULL,
    "sequenceWidth" INTEGER NOT NULL,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "setByUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "voidedNumbers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "NumberingSeriesStart_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "NumberingSeriesStart_seriesCode_periodKey_setAt_idx"
    ON "NumberingSeriesStart"("seriesCode", "periodKey", "setAt");

ALTER TABLE "NumberingSeriesStart"
    ADD CONSTRAINT "NumberingSeriesStart_seriesCode_fkey"
    FOREIGN KEY ("seriesCode") REFERENCES "NumberingSeries"("seriesCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A challan number, once stamped on a leg, is still never changed or cleared —
-- except in the one act that voids it at a series start and reissues the
-- movement, which says so for its own transaction alone and records the number
-- it replaces in the same row.
CREATE OR REPLACE FUNCTION dims_challan_number_is_immutable() RETURNS trigger AS $$
BEGIN
    IF OLD."challanNumber" IS NOT NULL AND NEW."challanNumber" IS DISTINCT FROM OLD."challanNumber" THEN
        IF current_setting('dims.reissuing', true) = 'on'
           AND NEW."challanNumber" IS NOT NULL
           AND NEW."voidedChallanNumber" = OLD."challanNumber" THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION
            'Challan number % is allocated and cannot be changed or reused', OLD."challanNumber";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
