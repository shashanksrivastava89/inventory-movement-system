-- Distributor and Channel partner were the same party wearing two names.
--
-- The demo desk uses them interchangeably, and the one rule that reads the
-- field -- the declaration letter a channel partner has to sign -- already
-- treated them as one. Two words for one thing is two ways to file the same
-- movement, and a report that groups by party type answers twice.
--
-- Party type is a free string, so this is a rename rather than an enum change.
-- Rows keep their history; only the word changes.

UPDATE "ShipToAddress" SET "partyType" = 'Channel partner' WHERE "partyType" = 'Distributor';
UPDATE "DemoRequest"   SET "shipToPartyType" = 'Channel partner' WHERE "shipToPartyType" = 'Distributor';

-- And the rule itself, which named both.
UPDATE "CategoryDocumentRequirement"
   SET "appliesWhen" = '{"field":"shipToPartyType","in":["Channel partner"]}'::jsonb
 WHERE "documentTypeCode" = 'CHANNEL_PARTNER_LETTER'
   AND "appliesWhen" IS NOT NULL;
