-- Three things the booking and the pipeline were missing.
--
-- 1. When the demo is meant to happen, and when the requestor expects to be
--    finished. A plan, not a record: both in the future, and the gap between
--    them capped by the category's allowance — checked at booking, while
--    somebody can still move a date, rather than discovered at the end.
--
-- 2. Whether a product needs an engineer before it is a demo. Null means nobody
--    has said, and silence reads as "needs installing", because a clock that
--    starts late is a promise kept and one that starts early is a promise
--    broken. The asset-register import fills this when the column arrives.
--
-- 3. Part B of the e-way bill, which is the vehicle. Part A is raised when the
--    consignment is declared; Part B is completed when a vehicle is assigned,
--    and a consignment moving without it is the one that gets stopped. It is a
--    document, not a column, so it is a DocumentType like every other paper.

ALTER TABLE "DemoRequest"
  ADD COLUMN "demoDate"           TIMESTAMP(3),
  ADD COLUMN "expectedReturnDate" TIMESTAMP(3);

ALTER TABLE "Product"
  ADD COLUMN "requiresInstallation" BOOLEAN;

INSERT INTO "DocumentType" ("code", "label", "sortOrder", "isActive") VALUES
  ('EWAY_BILL_PART_B', 'E-way bill Part B (the vehicle)', 135, true),
  ('SUPPORTING_DOCUMENT', 'Supporting document', 900, true)
ON CONFLICT ("code") DO NOTHING;
