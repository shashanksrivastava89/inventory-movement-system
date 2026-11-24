-- The case log is for four purposes, not one.
--
-- Jorja, after walking UAT: "we need caselog only for Sales evaluation
-- category, sales stand by and service stand by and also Tender category. for
-- rest categories no caselog is needed". Only Sales -- Evaluation carried the
-- flag, so a stand-by or a tender demo was never offered the installation call
-- and nobody was asked for its number.
--
-- Written as the whole answer rather than as three rows switched on, so an
-- environment where somebody set another purpose by hand comes out agreeing
-- with the business too. The seed says the same thing on its next run.

UPDATE "CategoryMaster"
   SET "requiresInstallationCase" = ("categoryCode" IN ('A', 'C', 'G', 'H'));
