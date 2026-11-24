/**
 * Does the database actually use the indexes we added?
 *
 * An index is a promise the planner may decline. Adding twenty-seven of them
 * and assuming is how a migration comes to cost write time and buy nothing —
 * and on a development database of eighteen cases the planner sequentially
 * scans everything anyway, because eighteen rows fit on one page and an index
 * lookup is the slower of the two. So this is meant to be run against the
 * scenario database (`seed:scenarios --cases 300`), where the numbers start to
 * mean something, and against UAT before a release.
 *
 * It runs the statements the boards actually issue — captured from
 * `DEBUG=prisma:query` rather than invented — under `EXPLAIN (ANALYZE,
 * BUFFERS)` and fails on a sequential scan that read more than a thousand rows
 * or a statement that took more than fifty milliseconds. Both thresholds are
 * about *shape* rather than speed: a seq scan of a small table is fine
 * forever, a seq scan of a growing one is a clock.
 *
 *   npm --prefix src/Dims.Api run explain
 */

import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

/** Rows a sequential scan may read before it is a finding. */
const SEQ_SCAN_ROWS = 1_000
/** Milliseconds a hot statement may take before it is a finding. */
const SLOW_MS = 50

interface Probe {
  readonly what: string
  readonly sql: string
  readonly params?: readonly unknown[]
}

/**
 * The statements every screen waits on.
 *
 * Written out rather than generated through Prisma, because what matters is
 * the SQL the planner sees and a change in how Prisma composes it is exactly
 * the kind of regression this is for.
 */
const PROBES: readonly Probe[] = [
  {
    what: 'the case list, newest first',
    sql: `SELECT * FROM "DemoCase" ORDER BY "createdAt" DESC LIMIT 200`,
  },
  {
    what: 'one requestor’s cases',
    sql: `SELECT * FROM "DemoCase" WHERE "requestorUserId" = $1 ORDER BY "createdAt" DESC LIMIT 200`,
    params: ['00000000-0000-0000-0000-000000000000'],
  },
  {
    what: 'the statutory sweep: open cases that have left Chennai',
    sql: `SELECT * FROM "DemoCase" WHERE "status" IN ('OPEN','AT_RISK') AND "firstDispatchedAt" IS NOT NULL`,
  },
  {
    what: 'the live leg of a case',
    sql: `SELECT * FROM "MovementLeg" WHERE "demoCaseId" = $1 ORDER BY "legSequence" DESC`,
    params: ['00000000-0000-0000-0000-000000000000'],
  },
  {
    what: 'the audit export window, by when the truck left',
    // Cast, because a parameter arrives as text and the planner will not use
    // a timestamp index to compare against one.
    sql: `SELECT * FROM "MovementLeg" WHERE "dispatchedAt" BETWEEN $1::timestamptz AND $2::timestamptz`,
    params: ['2026-03-01T00:00:00Z', '2026-06-30T23:59:59Z'],
  },
  {
    what: 'the newest challan on a movement',
    sql: `SELECT * FROM "GeneratedDocument" WHERE "movementLegId" = $1 AND "documentTypeCode" = 'DELIVERY_CHALLAN' ORDER BY "version" DESC LIMIT 1`,
    params: ['00000000-0000-0000-0000-000000000000'],
  },
  {
    what: 'is this unit spoken for',
    sql: `SELECT * FROM "Reservation" WHERE "assetId" = $1 AND "status" = 'ACTIVE'`,
    params: ['00000000-0000-0000-0000-000000000000'],
  },
  {
    what: 'searching the customer master',
    sql: `SELECT * FROM "Customer" WHERE "name" ILIKE $1 LIMIT 40`,
    params: ['%memorial%'],
  },
  {
    what: 'searching the catalogue',
    sql: `SELECT * FROM "Product" WHERE "description" ILIKE $1 LIMIT 40`,
    params: ['%gelimager%'],
  },
  {
    what: 'searching for a serial',
    sql: `SELECT * FROM "DemoAsset" WHERE "serialNumber" ILIKE $1 LIMIT 40`,
    params: ['%726br%'],
  },
  {
    what: 'the audit log, filtered',
    sql: `SELECT * FROM "AuditEvent" WHERE "action" ILIKE $1 ORDER BY "occurredAt" DESC LIMIT 50`,
    params: ['%DISPATCH%'],
  },
  {
    what: 'the notices belonging to a case',
    sql: `SELECT * FROM "InAppNotification" WHERE "entityType" = 'case' AND "entityId" = $1`,
    params: ['00000000-0000-0000-0000-000000000000'],
  },
  {
    what: 'the outbox, oldest first',
    sql: `SELECT * FROM "OutboxMessage" WHERE "status" = 'PENDING' ORDER BY "createdAt" ASC LIMIT 50`,
  },
]

interface Finding {
  readonly what: string
  readonly why: string
}

/** Every node of the plan tree, flattened. */
function nodesOf(plan: Record<string, unknown>): Record<string, unknown>[] {
  const children = (plan['Plans'] as Record<string, unknown>[] | undefined) ?? []
  return [plan, ...children.flatMap(nodesOf)]
}

async function explain(probe: Probe): Promise<{ findings: Finding[]; line: string }> {
  const rows = await prisma.$queryRawUnsafe<{ 'QUERY PLAN': unknown }[]>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${probe.sql}`,
    ...(probe.params ?? []),
  )

  const first = rows[0]?.['QUERY PLAN'] as { Plan: Record<string, unknown>; 'Execution Time': number }[] | undefined
  const root = first?.[0]
  if (!root) return { findings: [{ what: probe.what, why: 'no plan came back' }], line: '?' }

  const ms = Number(root['Execution Time'] ?? 0)
  const nodes = nodesOf(root.Plan)
  const findings: Finding[] = []

  for (const node of nodes) {
    const kind = String(node['Node Type'] ?? '')
    const read = Number(node['Actual Rows'] ?? 0) * Number(node['Actual Loops'] ?? 1)
    if (kind === 'Seq Scan' && read > SEQ_SCAN_ROWS) {
      findings.push({
        what: probe.what,
        why: `sequential scan of ${String(node['Relation Name'])} read ${read} rows`,
      })
    }
  }
  if (ms > SLOW_MS) findings.push({ what: probe.what, why: `took ${ms.toFixed(1)} ms` })

  const scans = nodes
    .filter((node) => String(node['Node Type'] ?? '').includes('Scan'))
    .map((node) => `${String(node['Node Type'])}${node['Index Name'] ? ` (${String(node['Index Name'])})` : ''}`)

  return { findings, line: `${ms.toFixed(1).padStart(7)} ms  ${scans.join(' + ') || 'no scan'}` }
}

async function main(): Promise<void> {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM "DemoCase"`
  const cases = Number(rows[0]?.n ?? 0)
  console.log(`\nEXPLAIN against a database of ${cases} cases.`)
  if (cases < 100) {
    console.log(
      'Under a hundred cases the planner will sequentially scan almost everything,\n' +
        'and it is right to. Run `npm run seed:scenarios -- --cases 300` first for\n' +
        'numbers that mean something.\n',
    )
  }

  const all: Finding[] = []
  for (const probe of PROBES) {
    try {
      const { findings, line } = await explain(probe)
      all.push(...findings)
      console.log(`${findings.length ? 'x' : ' '} ${line}   ${probe.what}`)
    } catch (error) {
      const said = String((error as Error).message).split(/\r?\n/).filter(Boolean).slice(-1)[0] ?? String(error)
      console.log(`x            ${probe.what} — ${said.trim()}`)
      all.push({ what: probe.what, why: said.trim() })
    }
  }

  if (all.length === 0) {
    console.log('\nNothing scans what it should not.\n')
    return
  }
  console.log('\nFindings:')
  for (const finding of all) console.log(`  ${finding.what}: ${finding.why}`)
  console.log('')
  process.exitCode = cases < 100 ? 0 : 1
}

main()
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => void prisma.$disconnect())
