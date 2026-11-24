-- The bytes of a document, when the deployment has a database and nowhere else
-- to put them.
--
-- DIMS has a Postgres Flexible Server; it does not have a storage account, and
-- getting one is an approval away. Meanwhile documents were being written to
-- the App Service instance filesystem, which does not persist -- so a restart
-- lost challans the rows still swore were there, against a six-to-seven year
-- GST retention.
--
-- The key is the primary key, and that is what makes storage write-once
-- (AP-7): a second write to the same key breaks the constraint and the
-- database refuses.
CREATE TABLE "DocumentBlob" (
    "key" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "sha256" TEXT NOT NULL,
    "byteLength" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentBlob_pkey" PRIMARY KEY ("key")
);
