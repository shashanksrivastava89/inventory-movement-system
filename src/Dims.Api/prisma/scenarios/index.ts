/**
 * A database somebody can see every state in.
 *
 * `prisma/seed.ts` loads reference and master data: categories, document
 * types, the approval matrix, 371 instruments, 5,724 customers. It creates no
 * cases at all, which is why a fresh database shows an empty Today, why the
 * three walkthrough documents name case references that exist only on one
 * developer's machine, and why there has never been a browser test — there was
 * nothing to point one at.
 *
 * This fills that gap by *using the product*. Every case here was raised,
 * reviewed, approved, shipped and received through the same API a person uses,
 * so each one carries its events, its audit rows, its generated challan and
 * the notices that went out. Nothing is written past the services.
 *
 *   npm run seed:scenarios -- --stable      one case resting at every stage
 *   npm run seed:scenarios -- --cases 300   volume, for measuring
 *   npm run seed:scenarios -- --only S07    just that one
 *
 * It writes `docs/scenarios.md` for people and `e2e/scenarios.json` for the
 * browser tests, so neither has to hold a case reference that goes stale the
 * next time somebody reseeds.
 */

import { existsSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { isDisposable, markSeriesAsTest } from '../disposable'
import { open, refuseUnlessLocal } from './driver'
import { findGround, findMatrixCast, type MatrixCast } from './cast'
import { describeSupply, freeUnits, type Unit } from './catalogue'
import {
  backdate,
  overrunAndAsk,
  twistAfter,
  walkTheMatrix,
  walkTo,
  TWIST_STOP,
  type Booking,
  type MatrixEnding,
  type Stop,
  type Twist,
} from './journey'

/**
 * The repository root, found by looking for it rather than by counting `..`.
 *
 * This file runs from `dist-scenarios/prisma/scenarios/`, which is five levels
 * down, and from `prisma/scenarios/` when it is run from source, which is
 * three. A hard-coded count gets one of them wrong, and the way it goes wrong
 * is that `docs/scenarios.md` is quietly written into `src/docs/` where nobody
 * looks for it.
 */
const REPO_ROOT = (() => {
  let here = __dirname
  while (!existsSync(join(here, 'docker-compose.yml'))) {
    const up = dirname(here)
    if (up === here || up === parse(here).root) {
      throw new Error('Could not find the repository root above ' + __dirname)
    }
    here = up
  }
  return here
})()

interface Scenario {
  readonly id: string
  readonly stop: Stop
  /** What somebody would open this case to see. */
  readonly shows: string
  /** Whose screen it is interesting on. */
  readonly persona: 'requestor' | 'desk' | 'approver'
  /** How long ago the booking started, so the ages on screen look real. */
  readonly startedDaysAgo: number
  /** Raised for somebody other than the person who raised it. */
  readonly forSomebodyElse?: boolean
  /** How it ends, when it does not end on the main line. */
  readonly twist?: Twist
  /** The desk waved the docket warning and never filed the waybill slip. */
  readonly slipNotFiled?: boolean
  /**
   * Booked against a product the rate master has never covered.
   *
   * The reviewer has to type the HSN code and the GST rate before the challan
   * can be drawn, which is the one situation the review's rate boxes exist
   * for. Nothing else in this list produces it, because everything else has to
   * reach a challan to get anywhere.
   */
  readonly withoutRates?: boolean
  /**
   * Walked down the approval matrix's road, for a requester the business's
   * file names, with the switch on for the acts that read it.
   */
  readonly matrix?: MatrixEnding | 'moreTimeAsked' | 'moreTimeGranted'
  /** Raised by the desk for its owner, which is what lets the desk's own check be skipped. */
  readonly raisedByDesk?: boolean
}

/**
 * One case resting at each stop, in the order a booking passes them.
 *
 * The ages are chosen so the piles on Today look like a working week rather
 * than like everything happened this morning: the review has been waiting
 * three days, the approval two, and the closed case took nine weeks.
 */
const SCENARIOS: Scenario[] = [
  { id: 'S01', stop: 'draft', shows: 'A draft nobody has sent', persona: 'requestor', startedDaysAgo: 11 },
  { id: 'S02', stop: 'submitted', shows: 'Waiting for Sales Admin to check it', persona: 'desk', startedDaysAgo: 3 },
  { id: 'S03', stop: 'reviewed', shows: 'Checked, waiting on the approver', persona: 'approver', startedDaysAgo: 2 },
  { id: 'S04', stop: 'approved', shows: 'Approved, challan drawn, no pickup booked', persona: 'desk', startedDaysAgo: 4 },
  { id: 'S05', stop: 'pickupBooked', shows: 'Pickup booked with the carrier', persona: 'desk', startedDaysAgo: 5 },
  { id: 'S06', stop: 'ewayRecorded', shows: 'E-way bill recorded, docket not sent', persona: 'desk', startedDaysAgo: 5 },
  { id: 'S07', stop: 'docketSent', shows: 'Docket gone, ready to dispatch', persona: 'desk', startedDaysAgo: 6 },
  { id: 'S08', stop: 'dispatched', shows: 'On the road, nobody has confirmed arrival', persona: 'requestor', startedDaysAgo: 8 },
  { id: 'S09', stop: 'delivered', shows: 'Arrived, not yet installed', persona: 'requestor', startedDaysAgo: 12 },
  { id: 'S10', stop: 'installed', shows: 'Installed — the demo clock is running', persona: 'requestor', startedDaysAgo: 20, forSomebodyElse: true },
  { id: 'S11', stop: 'inUse', shows: 'In use at the customer', persona: 'requestor', startedDaysAgo: 40 },
  { id: 'S12', stop: 'released', shows: 'The holder has finished; nothing has moved', persona: 'requestor', startedDaysAgo: 50 },
  { id: 'S13', stop: 'returnRaised', shows: 'Return raised, waiting on papers and the engineer', persona: 'desk', startedDaysAgo: 55 },
  { id: 'S14', stop: 'returnChallan', shows: 'Return challan drawn, no pickup booked', persona: 'desk', startedDaysAgo: 58 },
  { id: 'S15', stop: 'returnBooked', shows: 'Coming home, pickup booked', persona: 'desk', startedDaysAgo: 60 },
  { id: 'S16', stop: 'returnDispatched', shows: 'On its way back to Chennai', persona: 'desk', startedDaysAgo: 62 },
  { id: 'S17', stop: 'received', shows: 'Home, but the GRN is blocked — no waybill slip', persona: 'desk', startedDaysAgo: 66, slipNotFiled: true },
  { id: 'S18', stop: 'closed', shows: 'Closed — the whole round trip, for the audit', persona: 'desk', startedDaysAgo: 70 },

  // The endings that are not on the line, and the review that has work in it.
  {
    id: 'S19',
    stop: 'submitted',
    shows: 'Waiting for a review, and the master has no rate to print',
    persona: 'desk',
    startedDaysAgo: 6,
    withoutRates: true,
  },
  { id: 'S20', stop: 'submitted', shows: 'Taken back by the person who raised it', persona: 'requestor', startedDaysAgo: 9, twist: 'withdrawn' },
  { id: 'S21', stop: 'reviewed', shows: 'Declined, with the reason', persona: 'requestor', startedDaysAgo: 7, twist: 'turnedDown' },
  { id: 'S22', stop: 'released', shows: 'Going on to a second customer, not home', persona: 'desk', startedDaysAgo: 45, twist: 'onward' },

  /*
   * The approval matrix's road. Walked for Jairaj Ware, whom the business's
   * file names, because the demo cast is off the matrix on purpose; each is
   * sent with the switch on and the world rests with it off again.
   */
  { id: 'S23', stop: 'submitted', shows: 'With the FAS reviewer for a cross-check', persona: 'requestor', startedDaysAgo: 2, matrix: 'crossCheck' },
  { id: 'S24', stop: 'submitted', shows: 'Sent back by the FAS reviewer to be changed', persona: 'requestor', startedDaysAgo: 3, matrix: 'sentBack' },
  {
    id: 'S25',
    stop: 'submitted',
    shows: 'Raised by the desk, corrected in review, so the desk checks it again',
    persona: 'desk',
    startedDaysAgo: 3,
    matrix: 'deskAgain',
    raisedByDesk: true,
  },
  { id: 'S26', stop: 'inUse', shows: 'Past its allowance, more time waiting on a decision', persona: 'approver', startedDaysAgo: 110, matrix: 'moreTimeAsked' },
  { id: 'S27', stop: 'inUse', shows: 'Past its allowance, more time granted', persona: 'requestor', startedDaysAgo: 112, matrix: 'moreTimeGranted' },

  // Jorja's stage on UAT: booked and papered, so the next act is the holder's, not the desk's.
  { id: 'S28', stop: 'returnDocketSent', shows: 'Coming home, papers with the holder, carrier due', persona: 'requestor', startedDaysAgo: 61 },
]

interface Options {
  readonly stable: boolean
  readonly cases: number | null
  readonly only: string | null
}

function readOptions(argv: string[]): Options {
  const only = argv.includes('--only') ? (argv[argv.indexOf('--only') + 1] ?? null) : null
  const casesAt = argv.indexOf('--cases')
  const cases = casesAt >= 0 ? Number(argv[casesAt + 1]) : null

  if (cases !== null && (!Number.isInteger(cases) || cases < 1)) {
    throw new Error('--cases wants a whole number, for example --cases 300')
  }
  return { stable: argv.includes('--stable') || (cases === null && !only), cases, only }
}

/**
 * The volume run's shape.
 *
 * Mostly closed, because that is what a real database looks like after a year:
 * a long tail of finished round trips and a few dozen live ones. It also has
 * to be true here for a duller reason — a case resting mid-journey is holding
 * an instrument, and there are only so many instruments.
 */
function volumePlan(count: number, liveCeiling: number): Scenario[] {
  // The matrix's road is walked for one named requester; volume is the main line's.
  const live = SCENARIOS.filter((one) => one.stop !== 'closed' && one.stop !== 'draft' && !one.matrix)
  const holdOpen = Math.min(liveCeiling - 1, live.length * 3, Math.floor(count * 0.15))

  const plan: Scenario[] = []
  for (let i = 0; i < count; i += 1) {
    if (i < holdOpen) {
      const shape = live[i % live.length]!
      plan.push({ ...shape, id: `V${String(i + 1).padStart(4, '0')}`, startedDaysAgo: 5 + (i % 70) })
    } else {
      plan.push({
        id: `V${String(i + 1).padStart(4, '0')}`,
        stop: 'closed',
        shows: 'Volume',
        persona: 'desk',
        startedDaysAgo: 80 + (i % 240),
      })
    }
  }
  return plan
}

/** Rejects rather than waiting forever, and says what was running. */
async function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${what} — no answer for ${ms / 1000}s.`)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function main(): Promise<void> {
  const database = refuseUnlessLocal()
  const options = readOptions(process.argv.slice(2))
  const prisma = new PrismaClient()
  const started = Date.now()

  try {
    /**
     * `--stable` refuses to run on a database that already holds cases.
     *
     * Not because a second run would break, but because its whole promise is
     * that S07 means the same thing on your machine as on mine. Run it twice
     * and the case references shift, the walkthrough documents point at the
     * wrong rows, and the browser tests start failing for a reason that has
     * nothing to do with the code.
     */
    if (options.stable && !options.only) {
      const existing = await prisma.demoCase.count()
      if (existing > 0) {
        throw new Error(
          `Refused: ${database} already holds ${existing} case(s), and --stable promises that every ` +
            `scenario reference means the same thing everywhere. Start from an empty one:\n` +
            `  npm --prefix src/Dims.Api run db:test:reset\n` +
            `Or add volume to what is here with --cases N.`,
        )
      }
    }

    if (isDisposable(process.env.DATABASE_URL)) await markSeriesAsTest(prisma, (line) => console.log(line))

    const ground = await findGround(prisma)
    const wanted = options.only
      ? SCENARIOS.filter((one) => one.id === options.only)
      : options.cases
        ? []
        : SCENARIOS

    const supply = await freeUnits(prisma, ground.home.id, 400)
    const unrated = await freeUnits(prisma, ground.home.id, 20, false)
    console.log(`  ${database}: ${describeSupply(supply)}`)
    if (!supply.length) {
      throw new Error('No bookable units. Run `npm run seed` first — and note that a unit needs an HSN code.')
    }

    const plan = options.cases ? volumePlan(options.cases, supply.length) : wanted
    if (!plan.length) throw new Error(`Nothing to do. ${options.only ? `No scenario called ${options.only}.` : ''}`)

    // Read once, and only when a scenario walks the matrix: the file has to name Jairaj.
    const matrixCast: MatrixCast | null = plan.some((one) => one.matrix) ? await findMatrixCast(prisma) : null
    const matrixOwnerId = matrixCast
      ? (await prisma.appUser.findUniqueOrThrow({ where: { email: matrixCast.requester }, select: { id: true } })).id
      : null

    const session = await open()
    const made: Booking[] = []
    let spentUnits = 0
    let spentUnrated = 0

    try {
      for (const scenario of plan) {
        /**
         * A closed case gives its instrument back, so the same unit can carry
         * the next one. A live one does not — which is what makes the ceiling
         * real and why the plan puts the live ones first.
         */
        const unit = scenario.withoutRates
          ? unrated[spentUnrated]
          : await nextUnit(prisma, ground.home.id, supply, spentUnits)
        if (!unit) {
          console.log(`  Stopped at ${made.length}: no free instrument left to book.`)
          break
        }
        if (scenario.withoutRates) spentUnrated += 1
        else if (scenario.stop !== 'closed') spentUnits += 1

        const booking: Booking = {
          scenario: scenario.id,
          stop: scenario.twist ? TWIST_STOP[scenario.twist] : scenario.stop,
          ...(scenario.twist ? { twist: scenario.twist } : {}),
          ...(scenario.slipNotFiled ? { slipNotFiled: true } : {}),
          requestId: '',
          requestRef: '',
          unit,
          owner: matrixCast && scenario.matrix
            ? matrixCast.requester
            : scenario.forSomebodyElse
              ? ground.cast.holder
              : ground.cast.requestor,
        }

        const at = Date.now()
        if (matrixCast && matrixOwnerId && scenario.matrix) {
          const walk = { http: session.http, ground, startedDaysAgo: scenario.startedDaysAgo }
          const walked =
            scenario.matrix === 'moreTimeAsked' || scenario.matrix === 'moreTimeGranted'
              ? overrunAndAsk(walk, booking, matrixCast, scenario.matrix === 'moreTimeGranted')
              : walkTheMatrix(
                  walk,
                  booking,
                  {
                    raisedBy: scenario.raisedByDesk ? matrixCast.desk : matrixCast.requester,
                    reviewer: matrixCast.reviewer,
                    it: matrixCast.it,
                    ownerId: matrixOwnerId,
                  },
                  scenario.matrix,
                )
          await withTimeout(walked, 120_000, `${scenario.id} (${scenario.matrix}) got stuck`)
          booking.openAs = OPEN_AS[scenario.matrix](matrixCast)
          await backdate(prisma, booking, scenario.startedDaysAgo)
          made.push(booking)
          console.log(`  ${scenario.id} · ${scenario.shows} · ${booking.caseRef ?? booking.requestRef}`)
          continue
        }
        /**
         * A case that takes longer than this is not slow, it is stuck, and the
         * difference matters: a run that hangs quietly for three hours and
         * then reports an expired transaction tells you nothing about which
         * step stopped. One did exactly that, which is why this is here.
         */
        await withTimeout(
          walkTo({ http: session.http, ground, startedDaysAgo: scenario.startedDaysAgo }, booking),
          120_000,
          `${scenario.id} (${scenario.stop}) got stuck`,
        )
        await withTimeout(
          twistAfter({ http: session.http, ground, startedDaysAgo: scenario.startedDaysAgo }, booking),
          120_000,
          `${scenario.id} (${scenario.twist ?? 'no twist'}) got stuck on its ending`,
        )
        await backdate(prisma, booking, scenario.startedDaysAgo)
        made.push(booking)

        const took = ((Date.now() - at) / 1000).toFixed(1)
        if (made.length % 25 === 0 || plan.length <= SCENARIOS.length) {
          console.log(`  ${scenario.id} · ${scenario.shows} · ${booking.caseRef ?? booking.requestRef} · ${took}s`)
        }
      }
    } finally {
      await session.close()
    }

    if (!options.cases) writeCatalogue(made, plan)

    const seconds = ((Date.now() - started) / 1000).toFixed(1)
    console.log(`\n  ${made.length} case(s) in ${seconds}s.`)
    if (!options.cases) console.log('  Written: docs/scenarios.md and e2e/scenarios.json')
    /*
     * A volume database is a measuring instrument, not a place to work.
     *
     * It holds every bookable instrument the warehouse has, which is what
     * makes it realistic and what makes the lifecycle suite fail on it: five
     * of its tests book a unit, and on a volume database there is not one
     * free. Said here rather than discovered there.
     */
    if (options.cases) {
      console.log('')
      console.log('  This holds every free instrument. Measure, then reset before running the suites:')
      console.log('    npm run db:test:reset')
    }
  } finally {
    await prisma.$disconnect()
  }
}

/**
 * The next instrument to book.
 *
 * The pre-fetched list is used while it lasts; past that the database is asked
 * again, because closed cases have been handing units back the whole time and
 * a volume run of 300 cases on 81 instruments depends on exactly that.
 */
async function nextUnit(
  prisma: PrismaClient,
  homeLocationId: string,
  supply: Unit[],
  spent: number,
): Promise<Unit | undefined> {
  if (spent < supply.length) return supply[spent]
  const [fresh] = await freeUnits(prisma, homeLocationId, 1)
  return fresh
}

/** Whose screen each matrix scenario is interesting on. */
const OPEN_AS: Readonly<Record<NonNullable<Scenario['matrix']>, (cast: MatrixCast) => string>> = {
  crossCheck: (cast) => cast.reviewer,
  sentBack: (cast) => cast.requester,
  deskAgain: (cast) => cast.desk,
  moreTimeAsked: (cast) => cast.extension,
  moreTimeGranted: (cast) => cast.requester,
}

/** What was made, for a person to read and for the browser tests to load. */
function writeCatalogue(made: Booking[], plan: Scenario[]): void {
  const shows = new Map(plan.map((one) => [one.id, one]))

  /*
   * The ids as well as the references.
   *
   * A person reads REQ-2026-00007; every URL in the product is built from the
   * id. The file carried only the references, so a browser test could print a
   * scenario but not open one, which is half a catalogue.
   */
  const rows = made.map((booking) => ({
    id: booking.scenario,
    shows: shows.get(booking.scenario)?.shows ?? '',
    persona: shows.get(booking.scenario)?.persona ?? 'desk',
    stop: booking.rests ?? booking.stop,
    requestId: booking.requestId,
    requestRef: booking.requestRef,
    caseId: booking.caseId ?? null,
    caseRef: booking.caseRef ?? null,
    legId: booking.legId ?? null,
    returnLegId: booking.returnLegId ?? null,
    /** The approval it is resting on, while it is resting on one. */
    taskId: booking.taskId ?? null,
    challanNumber: booking.challanNumber ?? null,
    returnChallanNumber: booking.returnChallanNumber ?? null,
    /** More time asked for on it, for the scenarios that are about that. */
    extensionId: booking.extensionId ?? null,
    instrument: booking.unit.description,
    serialNumber: booking.unit.serialNumber,
    owner: booking.owner,
    openAs: booking.openAs ?? booking.owner,
  }))

  const json = join(REPO_ROOT, 'e2e', 'scenarios.json')
  mkdirSync(dirname(json), { recursive: true })
  writeFileSync(json, `${JSON.stringify({ generatedAt: new Date().toISOString(), rows }, null, 2)}\n`, 'utf8')

  const lines = [
    '# Scenarios on a seeded database',
    '',
    '**Generated by `npm run seed:scenarios -- --stable`. Do not edit — rerun it.**',
    '',
    'One case resting at each stage of a booking, so every screen has something',
    'true to show on a database nobody has touched. The references below are',
    'stable: `--stable` refuses to run where cases already exist, precisely so',
    'that S07 means the same thing on every machine.',
    '',
    'Open one as the person named in the last column — in development the switcher',
    'at the bottom of the sidebar does it, or add `?devUser=<email>` to any URL.',
    '',
    '| | What it shows | Case | Request | Challan | Instrument | Open as |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (row) =>
        `| ${row.id} | ${row.shows} | ${row.caseRef ?? '—'} | ${row.requestRef} | ` +
        `${row.challanNumber ?? '—'}${row.returnChallanNumber ? ` · ${row.returnChallanNumber}` : ''} | ` +
        `${row.instrument} ${row.serialNumber} | ${row.openAs} |`,
    ),
    '',
    `Generated ${new Date().toISOString().slice(0, 10)} · ${rows.length} cases.`,
    '',
  ]

  const md = join(REPO_ROOT, 'docs', 'scenarios.md')
  mkdirSync(dirname(md), { recursive: true })
  writeFileSync(md, lines.join('\n'), 'utf8')
}

main().catch((error: Error) => {
  console.error(`\n  ${error.message}\n`)
  process.exit(1)
})
