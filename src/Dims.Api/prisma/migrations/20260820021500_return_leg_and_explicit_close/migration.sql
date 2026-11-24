-- The forward leg needs a terminal for "superseded by a return", the same
-- way ONWARD_LEG_RAISED supersedes it for an onward move. The return itself
-- is a new leg, because it draws its own RET-series challan and a leg row
-- carries exactly one challan number.
ALTER TYPE "LegStatus" ADD VALUE IF NOT EXISTS 'RETURN_LEG_RAISED' AFTER 'OVERDUE';
