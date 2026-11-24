/**
 * What the nightly clear-out would take, before it takes it.
 *
 * `pruneNotifications` runs at two in the morning and deletes three things:
 * notices whose case, request or movement no longer exists, notices read more
 * than ninety days ago, and outbox rows sent more than ninety days ago. This
 * counts them without deleting anything, so the first time it runs anywhere
 * that matters, somebody has already seen the number.
 *
 *   npx tsx scripts/notice-hygiene.ts            count only
 *   npx tsx scripts/notice-hygiene.ts --apply    and delete them
 *
 * The development database carried 2,833 orphans — mostly left by test runs
 * against it, which is its own finding (DATA-6) and fixed separately. The
 * shape is the same in production: a notice is written about a thing and then
 * outlives it.
 */

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const apply = process.argv.includes('--apply')
const NINETY_DAYS = 90 * 24 * 60 * 60 * 1000

const ORPHANED = `
  "entityId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "DemoCase" c WHERE c."id" = n."entityId")
  AND NOT EXISTS (SELECT 1 FROM "DemoRequest" r WHERE r."id" = n."entityId")
  AND NOT EXISTS (SELECT 1 FROM "MovementLeg" l WHERE l."id" = n."entityId")
  AND NOT EXISTS (SELECT 1 FROM "ApprovalTask" t WHERE t."id" = n."entityId")
`

async function main(): Promise<void> {
  const cutoff = new Date(Date.now() - NINETY_DAYS)

  const [{ n: orphans }] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT COUNT(*) AS n FROM "InAppNotification" AS n WHERE ${ORPHANED}`,
  )
  const stale = await prisma.inAppNotification.count({ where: { readAt: { lt: cutoff } } })
  const sent = await prisma.outboxMessage.count({ where: { status: 'SENT', processedAt: { lt: cutoff } } })
  const total = await prisma.inAppNotification.count()
  const unread = await prisma.inAppNotification.count({ where: { readAt: null } })

  console.log(`\n  ${total} notices, ${unread} of them unread.`)
  console.log(`  ${Number(orphans)} point at something that no longer exists.`)
  console.log(`  ${stale} were read more than ninety days ago.`)
  console.log(`  ${sent} outbox rows were sent more than ninety days ago.`)

  if (!apply) {
    console.log('\n  Nothing deleted. Pass --apply to take them.\n')
    return
  }

  const tookOrphans = await prisma.$executeRawUnsafe(
    `DELETE FROM "InAppNotification" AS n WHERE ${ORPHANED}`,
  )
  const { count: tookStale } = await prisma.inAppNotification.deleteMany({ where: { readAt: { lt: cutoff } } })
  const { count: tookSent } = await prisma.outboxMessage.deleteMany({
    where: { status: 'SENT', processedAt: { lt: cutoff } },
  })

  console.log(`\n  Deleted ${tookOrphans} orphaned, ${tookStale} long read, ${tookSent} long sent.`)
  console.log(`  ${await prisma.inAppNotification.count()} notices left.\n`)
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
