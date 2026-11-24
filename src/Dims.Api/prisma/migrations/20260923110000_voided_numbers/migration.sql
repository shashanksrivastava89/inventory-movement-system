-- A challan number voided when a series is started where the paper stopped.
--
-- On its own, because a value added to an enum cannot be used in the
-- transaction that adds it; the next migration is the one that uses it.

ALTER TYPE "NumberAllocationStatus" ADD VALUE 'VOIDED';
