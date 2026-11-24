-- The customer master's GST column holds three different things: a GSTIN, the
-- marker URP for an unregistered person, and for a few rows a TAN. Only the
-- first is a GSTIN. Recording the registration status keeps the distinction
-- rather than losing it to a null.
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "gstRegistrationStatus" TEXT NOT NULL DEFAULT 'UNKNOWN';
