import type { RequestSummary } from '../api/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deskNext, stepWord } from './desk-home'
import { clock, demoCase, leg, returnLeg } from './journey/fixtures'
import type { LegSummary } from '../api/client'
import {
  chipForLeg,
  endingDetail,
  lateDetail,
  withTheRest,
  othersLine,
  promiseOf,
  requestCsvRows,
  stageChoices,
  STAGES,
  todayHeading,
  todayItems,
  todayOrder,
  todaySearchText,
  TODAY_PILES,
  TODAY_PILE_KEYS,
  type BucketKey,
  type TodayItem,
} from './today'

const NOW = new Date('2026-09-14T10:00:00Z')
/** A promise only binds once the instrument has left Chennai. */
const OUT = '2026-09-01T00:00:00Z'

/** A submitted booking, with nothing interesting about it but its age. */
const request = (over: Partial<RequestSummary> = {}): RequestSummary =>
  ({
    id: 'req-1',
    requestRef: 'REQ-2026-00033',
    status: 'SUBMITTED',
    requestor: 'Arjun Pike',
    customer: 'TATA MEMORIAL HOSPITAL-BOMBAY',
    city: 'Mumbai',
    createdAt: '2026-08-14T09:00:00Z',
    submittedAt: '2026-08-14T09:00:00Z',
    demoCaseId: null,
    lines: [{ description: 'ELECTROPHORESIS KIT N363' }],
    ...over,
  }) as unknown as RequestSummary

const bucketsOf = (items: ReturnType<typeof todayItems>, key: BucketKey) =>
  items.filter((item) => item.buckets.includes(key))

describe('the piles', () => {
  it('puts a movement with papers and no wheels under To ship, opening at the desk', () => {
    const items = todayItems({ requests: [], cases: [demoCase()], chase: [], now: NOW })
    const ship = bucketsOf(items, 'toShip')
    expect(ship).toHaveLength(1)
    expect(ship[0]?.href).toBe('/moves/leg-1')
    // Asked before booked: a movement with a challan and no request sent says to send one.
    expect(ship[0]?.chip.text).toBe('Send the pickup request')
  })

  // The pile Jorja could not find at all in the screen this replaces.
  it('puts a raised return under Coming back, saying which paper it waits on', () => {
    const items = todayItems({
      requests: [],
      cases: [
        demoCase(
          {
            returnDocumentsMissing: [
              { documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report for the de-installation' },
            ],
          },
          [leg({ status: 'RETURN_REQUESTED', direction: 'RETURN', challanNumber: null })],
        ),
      ],
      chase: [],
      now: NOW,
    })
    const back = bucketsOf(items, 'comingBack')
    expect(back).toHaveLength(1)
    expect(back[0]?.chip.text).toBe('Waiting on the field service report for the de-installation')
    expect(back[0]?.href).toBe('/moves/leg-1')
  })

  it('counts two missing papers rather than truncating both names', () => {
    const items = todayItems({
      requests: [],
      cases: [
        demoCase(
          {
            returnDocumentsMissing: [
              { documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report for the de-installation' },
              { documentTypeCode: 'CUSTOMER_FEEDBACK', label: 'Customer feedback form' },
            ],
          },
          [leg({ status: 'RETURN_REQUESTED', direction: 'RETURN', challanNumber: null })],
        ),
      ],
      chase: [],
      now: NOW,
    })
    expect(items[0]?.chip.text).toBe('Waiting on 2 papers')
    expect(items[0]?.chip.title).toContain('Customer feedback form')
  })

  it('names the gates in the order the API fires them', () => {
    const chip = (over: Partial<LegSummary>) =>
      todayItems({ requests: [], cases: [demoCase({}, [leg({ status: 'PICKUP_BOOKED', ...over })])], chase: [], now: NOW })[0]
        ?.chip.text

    expect(chip({ carrierToken: null })).toBe('Send the pickup request')
    expect(chip({ carrierToken: null, pickupFormDrawn: true })).toBe('Record the booking')
    // The e-way bill's number before the docket; its paper may follow (28-Sep-2026).
    expect(chip({ carrierToken: 'T1', ewayBillRequired: true })).toBe('Record the e-way bill')
    expect(chip({ carrierToken: 'T1', ewayBillRequired: true, ewayBillNumber: '123' })).toBe('Send the docket')
    const recorded = { ewayBillRequired: true, ewayBillNumber: '123', ewayBillPartBAttached: true }
    expect(chip({ carrierToken: 'T1', ...recorded })).toBe('Send the docket')
    expect(chip({ carrierToken: 'T1', ...recorded, docketSentAt: '2026-09-12T09:00:00Z' })).toBe('Record the dispatch')
    expect(chip({ carrierToken: 'T1', docketSentAt: '2026-09-12T09:00:00Z' })).toBe('Record the dispatch')
  })

  it('offers the released instrument a decision rather than a status', () => {
    const items = todayItems({
      requests: [],
      cases: [demoCase({}, [leg({ status: 'RELEASED', releasedAt: '2026-09-12T09:00:00Z' })])],
      chase: [],
      now: NOW,
    })
    expect(items[0]?.chip.text).toBe('Decide where it goes next')
    expect(items[0]?.href).toBe('/cases/case-1')
  })

  it('marks a case near the statutory wall as late as well as wherever it is', () => {
    const items = todayItems({
      requests: [],
      cases: [
        demoCase({
          caseClock: {
            elapsedDays: 168,
            limitDays: 180,
            remainingDays: 12,
            started: true,
            stopped: false,
            breached: false,
            dueDate: null,
          },
        }),
      ],
      chase: [],
      now: NOW,
    })
    expect(items[0]?.buckets).toContain('late')
    expect(items[0]?.buckets).toContain('toShip')
  })

  /*
   * The dashboard shows every request now, so a finished one has a pile: Done,
   * and only Done -- a closed case is never late, never coming back.
   */
  it('puts a closed case under Done and nowhere else', () => {
    const items = todayItems({
      requests: [],
      cases: [demoCase({ status: 'CLOSED' }, [leg({ status: 'GRN_RECORDED' })])],
      chase: [],
      now: NOW,
    })
    expect(items.map((item) => item.buckets)).toEqual([['done']])
  })

  it('puts a booking declined under Done, and a fulfilled one nowhere: its case is the row', () => {
    const items = todayItems({
      requests: [request({ status: 'REJECTED' }), request({ id: 'req-2', status: 'FULFILLED' })],
      cases: [],
      chase: [],
      now: NOW,
    })
    expect(items.map((item) => item.buckets)).toEqual([['done']])
  })

  it('sorts the case with least statutory life left first', () => {
    const tight = demoCase(
      {
        id: 'case-tight',
        caseClock: { elapsedDays: 176, limitDays: 180, remainingDays: 4, started: true, stopped: false, breached: false, dueDate: null },
      },
      [leg({ id: 'leg-tight' })],
    )
    const items = todayItems({ requests: [], cases: [demoCase(), tight], chase: [], now: NOW })
    expect(items[0]?.key).toBe('case:case-tight')
  })
})

/**
 * A movement home, once its papers exist, is being packed like any other.
 *
 * It was reading as "Free to move, at New Delhi" - the word for a unit
 * standing at a customer with nothing raised against it - because the rule
 * that spots an onward leg looked only at the leg number, and a return is the
 * second leg too. So a row that knew both ends of a journey drew one of them,
 * and the desk queue lost the destination on every trip home. Found on a
 * seeded database: a walk by hand rarely leaves a return challan sitting on
 * the To ship pile.
 */
/*
 * Sheila's return on UAT sat under To ship on the desk while the next act was
 * his: the carrier was booked and the papers were with him.
 */
describe('a booked pickup the holder hands over', () => {
  const home = (over: Partial<LegSummary> = {}) =>
    demoCase({}, [
      leg({ status: 'RETURN_LEG_RAISED' }),
      returnLeg({ status: 'PICKUP_BOOKED', challanNumber: 'RET/001/26', carrierToken: 'TOK-9', ...over }),
    ])

  it('is with others once the docket has gone on the way home', () => {
    const [item] = todayItems({ requests: [], cases: [home({ docketSentAt: OUT })], chase: [], now: NOW })
    expect(item?.buckets).toEqual(['withOthers'])
    expect(item?.chip.text).toBe('with Arjun Pike · to hand over')
    expect(item?.handOver).toBe(true)
  })

  it('is still the desk’s to ship before the docket has gone', () => {
    const [item] = todayItems({ requests: [], cases: [home()], chase: [], now: NOW })
    expect(item?.buckets).toEqual(['toShip'])
    expect(item?.chip.text).toBe('Send the docket')
  })

  it('stays the desk’s onward, because the desk records that dispatch', () => {
    const onward = demoCase({}, [
      leg({ status: 'ONWARD_LEG_RAISED' }),
      leg({ id: 'leg-2', legSequence: 2, isOnward: true, status: 'PICKUP_BOOKED', carrierToken: 'TOK-9', docketSentAt: OUT }),
    ])
    const [item] = todayItems({ requests: [], cases: [onward], chase: [], now: NOW })
    expect(item?.buckets).toEqual(['toShip'])
    expect(item?.chip.text).toBe('Record the dispatch')
  })

  it('carries when the case was opened and when anything last happened', () => {
    const [item] = todayItems({ requests: [], cases: [home()], chase: [], now: NOW })
    expect(item).toMatchObject({ createdAt: '2026-09-08T09:00:00Z', lastActivityAt: '2026-09-10T09:00:00Z' })
  })
})

describe('a movement home', () => {
  const goingHome = (status: string) =>
    todayItems({
      requests: [],
      cases: [demoCase({}, [leg({ status: 'RELEASED' }), returnLeg({ status, challanNumber: 'RET/001/26' })])],
      chase: [],
      now: NOW,
    }).find((item) => item.kind === 'case')

  it('is being packed, not free, once the challan is drawn', () => {
    for (const status of ['CHALLAN_GENERATED', 'PICKUP_BOOKED']) {
      const row = goingHome(status)
      expect(row?.status, status).toBe('Being packed')
      expect(row?.facing, status).toBe('to')
    }
  })

  it('draws both ends, because both are known', () => {
    const row = goingHome('PICKUP_BOOKED')
    expect(row?.from).toBe('New Delhi')
    expect(row?.where).toBe('Chennai')
  })

  /** An onward leg is still free: the unit is standing somewhere, going on. */
  it('leaves an onward leg standing where it is', () => {
    const row = todayItems({
      requests: [],
      cases: [
        demoCase({}, [
          leg({ status: 'RELEASED' }),
          leg({ id: 'leg-2', legSequence: 2, isOnward: true, status: 'CHALLAN_GENERATED', challanNumber: 'DEMO/002/26' }),
        ]),
      ],
      chase: [],
      now: NOW,
    }).find((item) => item.kind === 'case')
    expect(row?.status).toBe('Free to move')
  })
})

describe('the heading', () => {
  it('counts the two piles a person acts on, spelled out', () => {
    const items = todayItems({
      requests: [],
      cases: [demoCase({ id: 'a' }, [leg({ id: 'la' })]), demoCase({ id: 'b' }, [leg({ id: 'lb' })])],
      chase: [],
      now: NOW,
    })
    expect(todayHeading(items)).toBe('Two to ship.')
  })

  it('falls back to what is coming, then to nothing', () => {
    const back = todayItems({
      requests: [],
      cases: [demoCase({}, [leg({ status: 'RETURN_IN_TRANSIT', direction: 'RETURN' })])],
      chase: [],
      now: NOW,
    })
    expect(todayHeading(back)).toBe('Nothing to check or ship. One coming back.')
    expect(todayHeading([])).toBe('Nothing is waiting on you.')
  })

  it('does not give the all-clear before the answer has arrived', () => {
    // An empty list and a list still loading look the same from here, and a
    // person who reads "Nothing is waiting on you." walks away.
    expect(todayHeading([], true)).toBe('Counting what is waiting on you.')
    expect(todayHeading([], false)).toBe('Nothing is waiting on you.')
  })
})

describe('the return promise, which comes due long before the statutory wall', () => {
  it('counts the days left to the date somebody promised', () => {
    expect(promiseOf(leg({ legDueDate: '2026-09-20T00:00:00Z', dispatchedAt: OUT }), null, NOW)).toEqual({
      dueDate: '2026-09-20T00:00:00Z',
      daysLeft: 6,
      overdue: false,
      kind: 'allowance',
    })
  })

  /**
   * The half nobody was watching.
   *
   * `legDueDate` is the category's allowance counted from the installation, so
   * it does not exist until the engineer has been. A unit dispatched in
   * September against a plan of "back by 20 November" and never installed had
   * no promise at all, and nothing said a word until the statutory clock came
   * within thirty days -- up to five months later.
   */
  it('watches the date the requestor gave when no allowance exists yet', () => {
    const promise = promiseOf(
      leg({ legDueDate: null, dispatchedAt: OUT }),
      { plannedReturnDate: '2026-09-18T00:00:00Z' },
      NOW,
    )
    expect(promise).toMatchObject({ kind: 'planned', daysLeft: 4, overdue: false })
  })

  /**
   * And the other half: once installed, the allowance silently replaced the
   * plan, so a customer told November heard nothing until December had gone.
   */
  it('takes the earlier of the two, because that is the first day to explain', () => {
    const promise = promiseOf(
      leg({ legDueDate: '2026-12-19T00:00:00Z', dispatchedAt: OUT }),
      { plannedReturnDate: '2026-11-20T00:00:00Z' },
      NOW,
    )
    expect(promise?.kind).toBe('planned')
    expect(promise?.dueDate).toBe('2026-11-20T00:00:00Z')
    expect(promise?.otherKind).toBe('allowance')
  })

  it('takes the allowance when the allowance is the tighter one', () => {
    const promise = promiseOf(
      leg({ legDueDate: '2026-09-20T00:00:00Z', dispatchedAt: OUT }),
      { plannedReturnDate: '2026-11-20T00:00:00Z' },
      NOW,
    )
    expect(promise?.kind).toBe('allowance')
  })

  /** A plan for a booking that has not shipped is a plan slipping. */
  it('does not bind before the instrument has left', () => {
    expect(
      promiseOf(leg({ legDueDate: null, dispatchedAt: null }), { plannedReturnDate: '2026-09-01T00:00:00Z' }, NOW),
    ).toBeNull()
  })

  it('says which date on the chip, because they are two different phone calls', () => {
    const one = demoCase({ plannedReturnDate: '2026-09-05T00:00:00Z' }, [
      leg({ status: 'IN_USE', dispatchedAt: OUT, deliveredAt: OUT, legDueDate: '2026-12-19T00:00:00Z' }),
    ])
    const items = todayItems({ requests: [], cases: [one], chase: [], now: NOW })
    expect(items[0]?.chip.text).toBe('9 days past the promised return')
  })

  it('knows a promise already broken', () => {
    const past = promiseOf(leg({ legDueDate: '2026-09-05T00:00:00Z', dispatchedAt: OUT }), null, NOW)
    expect(past).toMatchObject({ daysLeft: -9, overdue: true })
  })

  /* Once it is coming home the date has done its job and would only nag. */
  it('stops at the return leg and at the GRN', () => {
    expect(
      promiseOf(leg({ legDueDate: '2026-09-20T00:00:00Z', direction: 'RETURN', dispatchedAt: OUT }), null, NOW),
    ).toBeNull()
    expect(
      promiseOf(
        leg({ legDueDate: '2026-09-20T00:00:00Z', releasedAt: '2026-09-12T00:00:00Z', dispatchedAt: OUT }),
        null,
        NOW,
      ),
    ).toBeNull()
  })

  it('says nothing where no date was ever promised', () => {
    expect(promiseOf(leg({ legDueDate: null, dispatchedAt: OUT }), null, NOW)).toBeNull()
  })
})

const overdueFor = (remainingDays: number) =>
  demoCase(
    { caseClock: clock({ remainingDays, elapsedDays: 180 - remainingDays, breached: remainingDays < 0 }) },
    [leg({ status: 'IN_USE', dispatchedAt: '2026-03-01T00:00:00Z', deliveredAt: '2026-03-05T00:00:00Z' })],
  )

describe('why the Running late pile is late', () => {
  /**
   * A case fifty-one days past the statutory limit was counted as "near" it,
   * because the test was `urgency <= 30` and a negative number passes that.
   * Near is a date to work towards; past is Finance raising a tax invoice.
   */
  const overdueCase = (remainingDays: number) =>
    demoCase(
      { caseClock: clock({ remainingDays, elapsedDays: 180 - remainingDays, breached: remainingDays < 0 }) },
      [leg({ status: 'IN_USE', dispatchedAt: '2026-03-01T00:00:00Z', deliveredAt: '2026-03-05T00:00:00Z' })],
    )

  const detailFor = (...cases: ReturnType<typeof overdueCase>[]) =>
    lateDetail(todayItems({ requests: [], cases, chase: [], now: NOW }))

  it('says a case past the limit is past it, not near it', () => {
    expect(detailFor(overdueCase(-51))).toBe('1 past the 180-day limit.')
  })

  it('still says near for one that has not got there', () => {
    expect(detailFor(overdueCase(12))).toBe('1 near the 180-day limit.')
  })

  it('counts the two separately when both are on the board', () => {
    expect(detailFor(overdueCase(-51), overdueCase(12))).toBe(
      '1 past the 180-day limit · 1 near the 180-day limit.',
    )
  })

  it('leaves a case with weeks of statutory life out of both counts', () => {
    expect(detailFor(overdueCase(120))).toBe('Nothing is late.')
  })
})

/**
 * A tile and the sentence under it, counting the same rows.
 *
 * The pile is filled by four rules and the sentence counted three of them, so
 * a case flagged red on the chase board with no promise and no statutory
 * clock in sight fell between them. On a scenario database of 313 cases the
 * tile read **6** directly above the words **"Nothing is late."** -- a false
 * all-clear inside its own count.
 */
describe('the Running late tile and its sentence agree', () => {
  const flaggedCase = () =>
    demoCase({ caseClock: clock({ remainingDays: 140, elapsedDays: 40 }) }, [
      leg({ status: 'IN_USE', dispatchedAt: '2026-03-01T00:00:00Z', deliveredAt: '2026-03-05T00:00:00Z' }),
    ])

  const red = (caseId: string) => ({
    caseId,
    severity: 'RED' as const,
    flags: [{ code: 'SILENT', severity: 'RED' as const, headline: 'Nobody has heard anything', detail: 'Silent for 21 days.' }],
  })

  it('never says nothing is late about a pile with something in it', () => {
    const one = flaggedCase()
    const items = todayItems({ requests: [], cases: [one], chase: [red(one.id)] as never, now: NOW })
    const late = items.filter((item) => item.buckets.includes('late'))
    expect(`${late.length} late`).toBe('1 late')
    expect(lateDetail(late)).not.toBe('Nothing is late.')
  })

  it('counts a chase flag as its own reason', () => {
    const one = flaggedCase()
    const items = todayItems({ requests: [], cases: [one], chase: [red(one.id)] as never, now: NOW })
    expect(lateDetail(items)).toBe('1 flagged to chase.')
  })

  /** Whatever the rules do next, the parts add up to the number above them. */
  it('adds up to the size of the pile', () => {
    const cases = [flaggedCase(), overdueFor(-51), overdueFor(12)]
    const chase = [red(cases[0]!.id)]
    const items = todayItems({ requests: [], cases, chase: chase as never, now: NOW })
    const late = items.filter((item) => item.buckets.includes('late'))
    const counted = [...lateDetail(late).matchAll(/(\d+) /g)].reduce((sum, hit) => sum + Number(hit[1]), 0)
    expect(`${counted} counted of ${late.length}`).toBe(`${late.length} counted of ${late.length}`)
  })
})

describe('a booking nobody has moved', () => {
  /**
   * REQ-2026-00033 sat for thirty-one days waiting for a unit that never
   * freed. Its row said "31 days" — and nothing else did. It was not on the
   * chase board, not in Running late, and the requestor's side said only
   * "with Sales Admin · checking", which after a month is a lie of omission.
   */
  it('is late, the same as an instrument nobody has sent back', () => {
    const stuck = request({ status: 'SUBMITTED', submittedAt: '2026-08-14T09:00:00Z' })
    const found = todayItems({ requests: [stuck], cases: [], chase: [], now: NOW })

    expect(found[0]?.buckets).toContain('late')
  })

  it('is left alone while it is only a few days old', () => {
    const fresh = request({ status: 'SUBMITTED', submittedAt: '2026-09-12T09:00:00Z' })
    const found = todayItems({ requests: [fresh], cases: [], chase: [], now: NOW })

    expect(found[0]?.buckets).not.toContain('late')
    expect(found[0]?.buckets).toContain('toCheck')
  })

  it('sorts above a fresh one, because the pile is read from the top', () => {
    const old = request({ id: 'old', status: 'SUBMITTED', submittedAt: '2026-08-14T09:00:00Z' })
    const recent = request({ id: 'recent', status: 'SUBMITTED', submittedAt: '2026-09-13T09:00:00Z' })
    const found = todayItems({ requests: [recent, old], cases: [], chase: [], now: NOW })

    expect(found.map((item) => item.key)).toEqual(['request:old', 'request:recent'])
  })

  /** Counted apart: these two are late about completely different things. */
  it('is counted apart from a case past its return date', () => {
    const stuck = request({ status: 'SUBMITTED', submittedAt: '2026-08-14T09:00:00Z' })
    const found = todayItems({ requests: [stuck], cases: [], chase: [], now: NOW })

    expect(lateDetail(found)).toBe('1 stuck at the desk.')
  })
})

/**
 * The same rule, in two packages.
 *
 * The API computes the promise in `domain/promise.ts` for the chase board and
 * the ageing report; this file computes it for Today, the case list and the
 * requestor's hub. They have to agree, or the board says a case is nine days
 * late and the row beside it says it is fine — which is precisely how the
 * fourteen leg-status sets came about. Rather than a shared package for one
 * function, this reads the other side's source and checks the four decisions
 * that make up the rule are still the same four.
 */
describe('the API computes the same promise', () => {
  const source = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'promise.ts'), 'utf8')

  it('found the file', () => {
    expect(source.length).toBeGreaterThan(500)
  })

  it('binds on the earlier of the two', () => {
    expect(source).toMatch(/candidates\.sort\(\(a, b\) => a\.date\.getTime\(\) - b\.date\.getTime\(\)\)/)
  })

  it('does not bind before dispatch', () => {
    expect(source).toContain('if (!facts.dispatchedAt) return null')
  })

  it('ends at release, at the GRN and on a return leg', () => {
    expect(source).toContain("facts.direction === 'RETURN' || facts.releasedAt || facts.grnRecordedAt")
  })

  it('knows the same two kinds', () => {
    expect(source).toContain("export type PromiseKind = 'planned' | 'allowance'")
  })
})

describe('the grid over the piles', () => {
  it('draws four tiles, in the order the desk works them', () => {
    expect(TODAY_PILES.map((pile) => pile.key)).toEqual(['toCheck', 'toShip', 'comingBack', 'late'])
  })

  it('still answers a link to With others, which has no tile', () => {
    expect(TODAY_PILE_KEYS.map((pile) => pile.value)).toContain('withOthers')
    expect(TODAY_PILE_KEYS.map((pile) => pile.value)).not.toContain('done')
  })

  /** 24-Sep-2026: "very congested -- too much text". The customer is the table's column. */
  it("names who asked on a request's row, and leaves the customer to the table", () => {
    const [row] = todayItems({ requests: [request()], cases: [], chase: [], now: NOW })
    expect(row?.identity).toBe('Arjun Pike')
    expect(row?.customer).toBe('TATA MEMORIAL HOSPITAL-BOMBAY')
    expect(todaySearchText(row!)).toContain('TATA MEMORIAL')
  })

  it('says where a booked unit starts only when it stands at a customer', () => {
    const line = (inField: boolean, city: string) => ({
      description: 'GEL DOCUMENTATION UNIT E395',
      pickedFrom: { city, stateCode: null, pincode: null, pickupKey: 'k', pickupLabel: city, inField },
    })
    const [shelf] = todayItems({ requests: [request({ lines: [line(false, 'Chennai')] } as never)], cases: [], chase: [], now: NOW })
    const [field] = todayItems({ requests: [request({ lines: [line(true, 'Jodhpur')] } as never)], cases: [], chase: [], now: NOW })
    expect(shelf?.from).toBeNull()
    expect(field?.from).toBe('Jodhpur')
  })

  it('leaves Chennai off a first movement and keeps the start of a return', () => {
    const [out] = todayItems({ requests: [], cases: [demoCase()], chase: [], now: NOW })
    expect(out?.from).toBeNull()
  })

  it('carries what the columns draw: reference, requestor, customer, purpose, division', () => {
    const [fromRequest] = todayItems({ requests: [request()], cases: [], chase: [], now: NOW })
    expect(fromRequest).toMatchObject({ ref: 'REQ-2026-00033', requestor: 'Arjun Pike' })
    expect(fromRequest?.customer).toBeTruthy()

    const [fromCase] = todayItems({ requests: [], cases: [demoCase()], chase: [], now: NOW })
    expect(fromCase?.ref).toBe(demoCase().legs[0]?.challanNumber ?? demoCase().caseRef)
    expect(fromCase?.caseRef).toBe(demoCase().caseRef)
  })

  const item = (key: string, buckets: BucketKey[], lastActivityAt: string) =>
    ({ key, buckets, lastActivityAt }) as unknown as TodayItem

  it("puts the desk's own work first, then whatever moved last", () => {
    const rows = [
      item('theirs-new', ['withOthers'], '2026-09-14T09:00:00Z'),
      item('mine-old', ['toShip'], '2026-09-01T09:00:00Z'),
      item('mine-new', ['toCheck'], '2026-09-13T09:00:00Z'),
      item('late-theirs', ['withOthers', 'late'], '2026-09-02T09:00:00Z'),
    ]
    expect([...rows].sort(todayOrder).map((row) => row.key)).toEqual([
      'mine-new',
      'late-theirs',
      'mine-old',
      'theirs-new',
    ])
  })

  it('says the pile with no tile under the heading', () => {
    const items = todayItems({
      requests: [request({ status: 'PENDING_APPROVAL' }), request({ id: 'req-2', status: 'RETURNED' })],
      cases: [],
      chase: [],
      now: NOW,
    })
    expect(othersLine(items)).toBe('2 with others: 1 with approvers · 1 sent back to be changed.')
    expect(othersLine([])).toBe('')
  })

  it('finds a row by its challan, its case, its serial or where it is going', () => {
    const [found] = todayItems({ requests: [], cases: [demoCase()], chase: [], now: NOW })
    const text = todaySearchText(found!)
    expect(text).toContain(demoCase().caseRef)
    if (demoCase().serialNumber) expect(text).toContain(demoCase().serialNumber)
  })
})

describe('where a row has got to', () => {
  it('names the desk step a movement waits on, in the order the gates fire', () => {
    const items = todayItems({
      requests: [],
      cases: [
        demoCase({ id: 'a' }, [leg({ status: 'CHALLAN_GENERATED', carrierToken: null, pickupFormDrawn: false })]),
        demoCase({ id: 'b' }, [leg({ status: 'PICKUP_BOOKED', carrierToken: 'BD-1', ewayBillRequired: false, docketSentAt: null })]),
      ],
      chase: [],
      now: NOW,
    })
    expect(items.map((item) => item.stage).sort()).toEqual(['Docket to send', 'Pickup request to send'])
  })

  it('says a booking in the words of its status, and an ending in the words of the ending', () => {
    const items = todayItems({
      requests: [request({ status: 'PENDING_APPROVAL' }), request({ id: 'r2', status: 'WITHDRAWN' })],
      cases: [demoCase({ status: 'CLOSED' }, [leg({ status: 'GRN_RECORDED' })])],
      chase: [],
      now: NOW,
    })
    expect(items.map((item) => [item.stage, item.ending])).toEqual(
      expect.arrayContaining([
        ['With the approver', 'active'],
        ['Withdrawn', 'notGoingAhead'],
        ['Back and closed', 'done'],
      ]),
    )
  })

  it('offers only the stages in front of it, in the order a booking meets them, with how many', () => {
    const rows = [{ stage: 'Docket to send' }, { stage: 'Waiting on a review' }, { stage: 'Docket to send' }] as const
    expect(stageChoices(rows)).toEqual([
      { value: 'Waiting on a review', label: 'Waiting on a review (1)', group: 'Being booked' },
      { value: 'Docket to send', label: 'Docket to send (2)', group: 'Going out' },
    ])
    expect(new Set(STAGES).size).toBe(STAGES.length)
  })
})

describe('how a request ended', () => {
  const items = todayItems({
    requests: [request({ status: 'REJECTED' }), request({ id: 'r2', status: 'WITHDRAWN' }), request({ id: 'r3' })],
    cases: [
      demoCase({ id: 'c1', status: 'CLOSED' }, [leg({ status: 'GRN_RECORDED' })]),
      demoCase({ id: 'c2', status: 'CONVERTED_TO_SALE' }, [leg({ status: 'IN_USE' })]),
    ],
    chase: [],
    now: NOW,
  })

  it('keeps a round trip, a withdrawal and a refusal apart', () => {
    expect(endingDetail('done', items)).toBe('1 back and closed · 1 sold to the customer.')
    expect(endingDetail('notGoingAhead', items)).toBe('Withdrawn by whoever raised it.')
    expect(endingDetail('turnedDown', items)).toBe('Each with the reason it was given.')
    expect(endingDetail('active', items)).toBe('1 with the desk.')
  })

  it('puts a booking declined or withdrawn on the shelf, not in the packing', () => {
    const ended = items.filter((item) => item.ending === 'turnedDown' || item.ending === 'notGoingAhead')
    expect(ended.map((item) => item.place)).toEqual(['shelf', 'shelf'])
  })

  it('exports what it shows, a line a row', () => {
    const lines = requestCsvRows(items)
    expect(lines).toHaveLength(items.length)
    expect(lines.map((line) => line[9])).toEqual(expect.arrayContaining(['Done', 'Cancelled', 'Declined', 'Active']))
  })

  /* It said "Being packed" where the table said "Preparing for dispatch" (28-Sep). */
  it('writes the status, the step and the next step in the words the table says them', () => {
    const lines = requestCsvRows(items)
    items.forEach((item, i) => {
      expect(lines[i]?.slice(10, 13)).toEqual([item.facts.status, stepWord(item.facts.key), deskNext(item.facts)])
    })
    expect(lines[items.findIndex((item) => item.ending === 'turnedDown')]?.[11]).toBe('Declined')
  })
})

/* Found on UAT with the demo world. */
describe('what live demo data showed the desk', () => {
  it('says a finished demo is going on, with whom, once an onward booking is raised for it', () => {
    const one = demoCase({ id: 'case-9' }, [leg({ status: 'RELEASED', releasedAt: '2026-09-13T09:00:00Z' })])
    const onward = request({
      id: 'req-9',
      status: 'PENDING_APPROVAL',
      isOnwardLeg: true,
      demoCaseId: 'case-9',
      approver: 'Feargal Butala',
      shipTo: { city: 'Lucknow' },
    } as never)
    const items = todayItems({ requests: [onward], cases: [one], chase: [], now: NOW })
    const row = items.find((item) => item.kind === 'case')
    expect(row?.chip.text).toBe('Going on to Lucknow · with Feargal Butala')
    expect(row?.buckets).toEqual(['withOthers'])
    // Without one, it is still the desk's to decide.
    const alone = chipForLeg(leg({ status: 'RELEASED' }), one, undefined, NOW)
    expect(alone.text).toBe('Decide where it goes next')
  })

  it('names the first unit of a movement and counts the rest', () => {
    expect(withTheRest('SPECTROPHOTOMETER L911', 2)).toBe('SPECTROPHOTOMETER L911 + 1 more')
    expect(withTheRest('SPECTROPHOTOMETER L911', 1)).toBe('SPECTROPHOTOMETER L911')
    expect(withTheRest('SPECTROPHOTOMETER L911', undefined)).toBe('SPECTROPHOTOMETER L911')
  })
})
