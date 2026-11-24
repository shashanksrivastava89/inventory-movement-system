-- The second call to Case Log India: an engineer to take it out again.
--
-- An engineer books through the same queue at both ends of a demo and each
-- booking comes back with its own number. One pair of columns meant the
-- de-installation call could not be logged at all once the installation one
-- had been, so the de-installation sat waiting on an engineer nobody had
-- asked for.
ALTER TABLE "MovementLeg" ADD COLUMN "deInstallCaseLogRequestedAt" TIMESTAMP(3);
ALTER TABLE "MovementLeg" ADD COLUMN "deInstallServiceCaseNumber" TEXT;
