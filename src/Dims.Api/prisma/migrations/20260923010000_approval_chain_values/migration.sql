-- The values the approval-matrix chain needs, and nothing that uses them.
--
-- Postgres will not use an enum value in the transaction that added it, and
-- Prisma runs each migration in one. So the values arrive here, on their own,
-- and the columns and backfills that use them come in the next file.
--
-- IN_REVIEW and RETURNED go on LegStatus as well as RequestStatus, like DRAFT,
-- SUBMITTED and the rest of the request's statuses before them: the
-- transition table is one table, and a request moves through it.

ALTER TYPE "RoleKey" ADD VALUE IF NOT EXISTS 'REVIEWER' AFTER 'REQUESTOR';

ALTER TYPE "LegStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW' AFTER 'DRAFT';
ALTER TYPE "LegStatus" ADD VALUE IF NOT EXISTS 'RETURNED' AFTER 'IN_REVIEW';

ALTER TYPE "RequestStatus" ADD VALUE IF NOT EXISTS 'IN_REVIEW' AFTER 'DRAFT';
ALTER TYPE "RequestStatus" ADD VALUE IF NOT EXISTS 'RETURNED' AFTER 'IN_REVIEW';

ALTER TYPE "ApprovalTaskStatus" ADD VALUE IF NOT EXISTS 'WAITING' AFTER 'PENDING';
ALTER TYPE "ApprovalTaskStatus" ADD VALUE IF NOT EXISTS 'PASSED' AFTER 'WAITING';
ALTER TYPE "ApprovalTaskStatus" ADD VALUE IF NOT EXISTS 'SKIPPED' AFTER 'REJECTED';
ALTER TYPE "ApprovalTaskStatus" ADD VALUE IF NOT EXISTS 'SENT_BACK' AFTER 'SKIPPED';

CREATE TYPE "ApprovalLevel" AS ENUM ('REVIEW', 'DESK', 'APPROVE');
CREATE TYPE "RoutingMode" AS ENUM ('CATEGORY', 'MATRIX');
CREATE TYPE "CandidateKind" AS ENUM ('PRIMARY', 'DELEGATE');
CREATE TYPE "ExtensionStatus" AS ENUM ('PENDING', 'GRANTED', 'REFUSED', 'WITHDRAWN');
