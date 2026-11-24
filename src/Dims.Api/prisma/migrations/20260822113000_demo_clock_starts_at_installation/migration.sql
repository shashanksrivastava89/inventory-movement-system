-- The demo window begins at installation, for every purpose.
--
-- The allowance a category grants is the length of a demo, and a demo begins
-- when the instrument is working at the customer. Only category A said so;
-- every other purpose was counting the days a box spent in a truck against a
-- window meant for the days somebody used it, which read as much as a fortnight
-- short. The seed writes this for a fresh database; this is for the ones already
-- running.
UPDATE "CategoryMaster" SET "legAgeingBasis" = 'INSTALLATION';

-- The persisted due date follows the same rule. Where an installation exists,
-- recompute from it; where it does not, there is no demo window yet, so there
-- is no date. Legs that have finished keep whatever they finished with — their
-- history is not ours to rewrite.
UPDATE "MovementLeg"
SET "legDueDate" = "installedAt" + ("legMaxDurationDays" * INTERVAL '1 day')
WHERE "installedAt" IS NOT NULL
  AND "legMaxDurationDays" IS NOT NULL;

UPDATE "MovementLeg"
SET "legDueDate" = NULL
WHERE "installedAt" IS NULL
  AND "status" NOT IN ('GRN_RECORDED', 'ONWARD_LEG_RAISED', 'RETURN_LEG_RAISED', 'REJECTED', 'CANCELLED');

-- And the requestor-facing promise. Anything stamped at submit was a guess made
-- before the approval, the courier and the engineer; it is withdrawn until an
-- installation makes it knowable.
UPDATE "DemoRequest" r
SET "returnByDate" = NULL
WHERE r."returnByDate" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "MovementLeg" l
    WHERE l."demoRequestId" = r.id AND l."installedAt" IS NOT NULL
  );
