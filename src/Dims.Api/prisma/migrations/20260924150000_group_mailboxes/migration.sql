-- A group mailbox: an address the approval matrix names that no person signs in as.
--
-- sa_india@example.com replaced Jorja's address in the matrix's Sales Admin
-- column (24-Sep-2026). A shared mailbox has no sign-in of its own, so it is
-- kept as an account marked as a group; the people who read it are its members,
-- sign in as themselves, and act for it. Mail goes to its own address.

CREATE TYPE "GroupMemberSource" AS ENUM ('DIMS', 'DIRECTORY');

ALTER TABLE "AppUser" ADD COLUMN "isGroup" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AppUser" ADD COLUMN "groupSyncedAt" TIMESTAMP(3);

CREATE TABLE "GroupMember" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "source" "GroupMemberSource" NOT NULL DEFAULT 'DIMS',
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroupMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GroupMember_groupId_memberId_key" ON "GroupMember"("groupId", "memberId");
CREATE INDEX "GroupMember_memberId_idx" ON "GroupMember"("memberId");

ALTER TABLE "GroupMember" ADD CONSTRAINT "GroupMember_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "AppUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GroupMember" ADD CONSTRAINT "GroupMember_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "AppUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Who a member acted for, beside who acted.
ALTER TABLE "ApprovalDecision" ADD COLUMN "forGroupUserId" TEXT;
ALTER TABLE "DemoExtension" ADD COLUMN "decidedForGroupId" TEXT;
