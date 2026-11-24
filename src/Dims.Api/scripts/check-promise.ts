/**
 * Does the chase board actually see the requestor's own return date?
 *
 * The unit tests prove the rule. This proves the *wiring*: that
 * `AttentionFacts.promise` is populated from a real row rather than arriving
 * null because the booking was not loaded — which is the failure mode that
 * looks exactly like "nothing is overdue".
 *
 * Backdates one booking's `expectedReturnDate` on the TEST database, reports
 * what the board says, and puts the date back. Refuses to run anywhere else.
 *
 *   node ../../scripts/guard-test-db.mjs npx tsx scripts/check-promise.ts
 */

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? ''
  if (!/_test(\?|$)/.test(url)) throw new Error('This only runs against a database whose name ends in _test.')

  const request = await prisma.demoRequest.findFirst({
    where: {
      expectedReturnDate: { not: null },
      demoCase: { status: { in: ['OPEN', 'AT_RISK'] }, legs: { some: { dispatchedAt: { not: null } } } },
    },
    select: { id: true, requestRef: true, expectedReturnDate: true, demoCase: { select: { caseRef: true } } },
  })
  if (!request) throw new Error('No dispatched case with a planned return date. Seed the scenarios first.')

  const was = request.expectedReturnDate
  const backdated = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000)
  console.log(`\n  ${request.demoCase?.caseRef} (${request.requestRef})`)
  console.log(`  plan was ${was?.toISOString().slice(0, 10)}; pretending it was ${backdated.toISOString().slice(0, 10)}\n`)

  try {
    await prisma.demoRequest.update({ where: { id: request.id }, data: { expectedReturnDate: backdated } })
    const answer = await fetch(`${process.env.CHECK_BASE ?? 'http://127.0.0.1:3002'}/api/admin/follow-ups`, {
      headers: { 'x-dims-dev-user': process.env.CHECK_AS ?? 'jorja_dornan@example.com' },
    })
    const board = (await answer.json()) as { rows: { caseRef: string; flags: { code: string; headline: string }[] }[] }
    const row = board.rows.find((one) => one.caseRef === request.demoCase?.caseRef)
    const flag = row?.flags.find((one) => one.code === 'LEG_OVERDUE')
    console.log(flag ? `  BOARD SAYS: ${flag.headline}` : '  BOARD SAYS NOTHING — the promise is not reaching it.')
  } finally {
    await prisma.demoRequest.update({ where: { id: request.id }, data: { expectedReturnDate: was } })
    console.log('  (date put back)\n')
  }
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
