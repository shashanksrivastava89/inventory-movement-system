-- A blob name is not a filesystem path.
--
-- Every stored path was built with `node:path.join`, which on Windows produces
-- backslashes: `challans\DEMO_233_26-v1.pdf`. On a local disk that is the same
-- file either way, so nothing ever complained. On Azure Blob Storage it is a
-- different blob — the backslash is an ordinary character in a name — so every
-- document written on a developer's machine would have been a 404 the moment
-- the Azure driver went live, with the row still swearing it was there.
--
-- Rewritten here rather than papered over at read time, because a stored key
-- is a fact and two spellings of one fact is how the 404 happens again.
--
-- `strpos` rather than `LIKE '%\%'`: in Postgres a backslash is LIKE's own
-- escape character, so that pattern reads as "a literal per-cent sign" and
-- matches nothing. The first version of this migration ran, reported success
-- and changed no rows.

UPDATE "Attachment"
   SET "blobPath" = replace("blobPath", chr(92), '/')
 WHERE strpos("blobPath", chr(92)) > 0;

UPDATE "GeneratedDocument"
   SET "blobPath" = replace("blobPath", chr(92), '/')
 WHERE strpos("blobPath", chr(92)) > 0;

UPDATE "GeneratedDocument"
   SET "signedBlobPath" = replace("signedBlobPath", chr(92), '/')
 WHERE strpos(coalesce("signedBlobPath", ''), chr(92)) > 0;
