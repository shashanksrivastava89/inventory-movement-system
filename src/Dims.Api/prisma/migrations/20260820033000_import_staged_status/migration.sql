-- An import that has been read and diffed but not applied is neither RECEIVED
-- nor VALIDATING. It is waiting for a person to decide, and nothing in the
-- master data has moved.
ALTER TYPE "ImportStatus" ADD VALUE IF NOT EXISTS 'STAGED' AFTER 'VALIDATING';
