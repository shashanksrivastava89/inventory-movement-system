-- Cases that never proceeded, closed; and closedReasonCode made to mean one of
-- exactly three things.
--
-- Reserving units opens the case. If the demo then does not happen — the challan
-- is cancelled before dispatch, the hold is let go, the request is abandoned —
-- nothing closed it. The case stayed OPEN with no dispatched leg, counted on A5,
-- listed on the ageing report, chased on the chase board, and made one physical
-- instrument look as though it were out on several cases at once. The rule that
-- closes such a case now lives in domain/case-closure.ts and runs on the cancel
-- path and in an hourly sweep; this migration applies it once to the rows that
-- were stranded before it existed.
--
-- Nothing statutory is touched. A case in this set never dispatched, so it has
-- no clock (firstDispatchedAt is null, and stays null), and any challan it drew
-- was already cancelled — cancelled numbers stay allocated and their documents
-- stay as issued. Only the case's own status, its dead reservation holds, and
-- the custody flag those holds left behind are moved.

-- ---------------------------------------------------------------------------
-- 1. closedReasonCode becomes the ending, not a free-text reason.
--
-- Three endings, and a report has to be able to tell them apart: RETURNED (a
-- GRN brought the instrument back), ASSET_WRITTEN_OFF (it never will come back)
-- and NOT_PROCEEDED (it never went out). Existing closed rows carried either
-- null — a GRN closure — or the condemnation code a write-off was recorded with,
-- which meant the field could not be read without also reading the event log.
--
-- The condemnation code is not lost: it is on the ASSET_WRITTEN_OFF case event,
-- on the audit row for that action, and on the asset's own blockReasonCode.
-- ---------------------------------------------------------------------------
UPDATE "DemoCase" c
SET "closedReasonCode" = 'ASSET_WRITTEN_OFF',
    "updatedAt" = NOW()
WHERE c.status = 'CLOSED'
  AND ("closedReasonCode" IS NULL OR "closedReasonCode" <> 'ASSET_WRITTEN_OFF')
  AND EXISTS (
    SELECT 1 FROM "CaseEvent" e
    WHERE e."demoCaseId" = c.id AND e."eventType" = 'ASSET_WRITTEN_OFF'
  );

UPDATE "DemoCase"
SET "closedReasonCode" = 'RETURNED',
    "updatedAt" = NOW()
WHERE status = 'CLOSED'
  AND "closedReasonCode" IS NULL
  AND "grnAt" IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. The stranded set.
--
-- Still open, never dispatched, and with no leg that anything further can
-- happen to. The terminal statuses are TERMINAL_LEG_STATUSES from
-- domain/leg-state-machine.ts; a case with no legs at all qualifies too, and a
-- case whose challan is still live (CHALLAN_GENERATED, SIGNED, PICKUP_BOOKED)
-- deliberately does not — that one is work in progress, not a stranded row.
-- ---------------------------------------------------------------------------
CREATE TEMPORARY TABLE dims_cases_not_proceeded AS
SELECT c.id, c."caseRef", c."assetId"
FROM "DemoCase" c
WHERE c.status IN ('OPEN', 'AT_RISK')
  AND c."firstDispatchedAt" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "MovementLeg" l
    WHERE l."demoCaseId" = c.id
      AND l.status NOT IN ('GRN_RECORDED', 'ONWARD_LEG_RAISED', 'RETURN_LEG_RAISED', 'REJECTED', 'CANCELLED')
  );

-- ---------------------------------------------------------------------------
-- 3. Holds these cases were still carrying, let go.
--
-- Cancelling a leg releases its hold today, but it did not always, so some of
-- these cases sit on a CONSUMED reservation for a leg that was cancelled weeks
-- ago — which is why their instruments are stuck at COMMITTED and invisible to
-- every availability count. Both ACTIVE and CONSUMED, exactly as
-- ReservationService.release does: approval turns a hold into a commitment
-- without freeing the unit.
-- ---------------------------------------------------------------------------
UPDATE "Reservation" r
SET status = 'RELEASED',
    "releaseReason" = 'Case did not proceed',
    "releasedAt" = NOW()
FROM "DemoRequest" q, dims_cases_not_proceeded s
WHERE r."demoRequestId" = q.id
  AND q."demoCaseId" = s.id
  AND r.status IN ('ACTIVE', 'CONSUMED');

-- ---------------------------------------------------------------------------
-- 4. Custody back on the shelf.
--
-- Only a unit that was held for one of these cases and never went anywhere:
-- RESERVED or COMMITTED, which are the two states a hold produces. A unit that
-- is physically at a customer is in some other state and is left exactly as it
-- is — the same rule ReservationService.returnCustody applies, and for the same
-- reason: saying AVAILABLE about an instrument standing in Pune would make
-- every screen that reads custody lie.
-- ---------------------------------------------------------------------------
UPDATE "AssetStatus" a
SET status = 'AVAILABLE',
    "updatedAt" = NOW()
FROM dims_cases_not_proceeded s
WHERE a."assetId" = s."assetId"
  AND a.status IN ('RESERVED', 'COMMITTED')
  AND NOT EXISTS (
    SELECT 1 FROM "MovementLeg" rl WHERE rl.id = a."currentLegId" AND rl.status = 'RELEASED'
  );

-- An instrument must not point at a case that is over. This is the flag that
-- made one unit read as being out on several cases at once.
UPDATE "AssetStatus" a
SET "currentCaseId" = NULL,
    "currentLegId" = NULL,
    "updatedAt" = NOW()
FROM dims_cases_not_proceeded s
WHERE a."currentCaseId" = s.id;

-- ---------------------------------------------------------------------------
-- 5. The cases, closed — with an event and an audit row each, because a status
--    that changed with no trail behind it is the thing AP-5 exists to prevent.
-- ---------------------------------------------------------------------------
INSERT INTO "CaseEvent" ("id", "demoCaseId", "eventType", "actorUserId", "occurredAt", "payload")
SELECT gen_random_uuid()::text, s.id, 'CASE_NOT_PROCEEDED', NULL, NOW(),
       jsonb_build_object(
         'trigger', 'MIGRATION',
         'migration', '20260821114500_close_cases_that_never_proceeded',
         'legCount', (SELECT count(*) FROM "MovementLeg" l WHERE l."demoCaseId" = s.id)
       )
FROM dims_cases_not_proceeded s;

INSERT INTO "AuditEvent" ("id", "entityType", "entityId", "action", "newValue", "actorUserId", "actorName", "occurredAt")
SELECT gen_random_uuid()::text, 'DemoCase', s.id, 'CASE_NOT_PROCEEDED',
       json_build_object(
         'caseRef', s."caseRef",
         'closedReasonCode', 'NOT_PROCEEDED',
         'trigger', 'MIGRATION',
         'migration', '20260821114500_close_cases_that_never_proceeded',
         'clockNeverStarted', true
       )::text,
       NULL, 'System (migration)', NOW()
FROM dims_cases_not_proceeded s;

UPDATE "DemoCase" c
SET status = 'CLOSED',
    "closedAt" = NOW(),
    "closedReasonCode" = 'NOT_PROCEEDED',
    "updatedAt" = NOW()
FROM dims_cases_not_proceeded s
WHERE c.id = s.id;

DROP TABLE dims_cases_not_proceeded;
