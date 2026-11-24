-- The append-only guard now names the table it refused.
--
-- It was written for AuditEvent and hardcoded that name, so once a second table
-- used it a refusal read "AuditEvent is append-only" while actually blocking a
-- FollowUp — the kind of message that sends somebody looking in entirely the
-- wrong place. CREATE OR REPLACE, so every existing trigger picks it up.
CREATE OR REPLACE FUNCTION dims_audit_is_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not permitted', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

-- A chase is append-only, for the same reason the audit trail is (AP-5).
--
-- The question a month later is what was asked and when. A chase that can be
-- edited answers a different question, and a chase that can be deleted answers
-- none at all — so "we have asked them twice" stays checkable rather than being
-- a claim.
--
-- Dropped first because these two were created by hand on the development
-- database before this migration existed. Everywhere else the DROP is a no-op.
DROP TRIGGER IF EXISTS "FollowUp_no_update" ON "FollowUp";
DROP TRIGGER IF EXISTS "FollowUp_no_delete" ON "FollowUp";

CREATE TRIGGER "FollowUp_no_update"
    BEFORE UPDATE ON "FollowUp"
    FOR EACH ROW EXECUTE FUNCTION dims_audit_is_append_only();

CREATE TRIGGER "FollowUp_no_delete"
    BEFORE DELETE ON "FollowUp"
    FOR EACH ROW EXECUTE FUNCTION dims_audit_is_append_only();
