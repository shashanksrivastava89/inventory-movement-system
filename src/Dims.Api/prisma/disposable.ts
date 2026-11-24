/**
 * What makes a disposable database say so.
 *
 * Two things fill a database with invented movements: the API test suite and
 * the scenario seed. Both draw real challan numbers through the real numbering
 * service, because a number drawn any other way would not prove the thing the
 * concurrency test exists to prove. And both leave those numbers lying about
 * where a person will later read them: in a golden fixture, in a recorded
 * email, in `docs/scenarios.md`, in a screenshot pasted into a ticket.
 *
 * `TSTDEMO/001/26` is unmistakably an invention. `DEMO/234/26` looks exactly
 * like the one an auditor is counting. So a database whose name ends `_test`
 * gets its challan series renamed, once, before anything draws from it.
 *
 * Only the two challan series are touched. Case and request references are
 * internal identifiers nobody files with a tax authority, and prefixing them
 * would only make every assertion less readable.
 */

import type { PrismaClient } from '@prisma/client'

const CHALLAN_SERIES = ['DEMO_FWD', 'DEMO_RET']
export const TEST_PREFIX = 'TST'

/** The database a connection string names, for a message a person has to act on. */
export function databaseName(url: string | undefined): string | null {
  if (!url) return null
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''))
  } catch {
    return null
  }
}

export function isDisposable(url: string | undefined): boolean {
  return databaseName(url)?.endsWith('_test') ?? false
}

/**
 * Gives the challan series their test prefix, once, without disturbing a
 * sequence that is already running.
 *
 * `prefix` is the only field touched. `nextValue` is left exactly where it is,
 * because a number is never reused even in a test database: a suite that
 * renumbered from 1 on every run would hide precisely the bug the numbering
 * concurrency test exists to catch.
 */
export async function markSeriesAsTest(prisma: PrismaClient, say: (line: string) => void): Promise<void> {
  const series = await prisma.numberingSeries.findMany({
    where: { seriesCode: { in: CHALLAN_SERIES } },
    select: { seriesCode: true, prefix: true },
  })

  for (const row of series) {
    if (row.prefix.startsWith(TEST_PREFIX)) continue
    await prisma.numberingSeries.update({
      where: { seriesCode: row.seriesCode },
      data: { prefix: `${TEST_PREFIX}${row.prefix}` },
    })
    say(`  Challan series ${row.seriesCode} draws ${TEST_PREFIX}${row.prefix} here`)
  }
}
