import { describe, expect, it } from 'vitest'
import { demoCase, leg, returnLeg } from './journey/fixtures'
import type { CaseSummary, ChaseRow } from '../api/client'
import {
  bucketDetail,
  canCloseCase,
  cancelledLine,
  caseCsvRows,
  caseHeading,
  caseRows,
  chaseKinds,
  chaseLabel,
  asClause,
  asSentence,
  legHeadline,
  legJourney,
  liveOpenLeg,
  caseSearchText,
  onTheDispatchDesk,
  CASE_CSV_HEADERS,
} from './cases'

function chaseRow(over: Partial<ChaseRow> = {}): ChaseRow {
  return {
    caseId: 'case-1',
    caseRef: 'CASE-2026-0001',
    caseStatus: 'OPEN',
    categoryName: 'Sales — Evaluation',
    division: 'LSG',
    instrument: 'GEL DOCUMENTATION UNIT E395',
    serialNumber: '728BR77990',
    requestor: 'Arjun Pike',
    requestorEmail: 'arjun.pike@example.com',
    customer: null,
    legId: 'leg-1',
    legSequence: 1,
    legCount: 1,
    legStatus: 'IN_USE',
    legDirection: 'FORWARD',
    legIsOnward: false,
    legHop: 1,
    legHops: 1,
    challanNumber: 'DEMO/001/26',
    from: 'Chennai',
    place: 'there',
    city: 'New Delhi',
    stateCode: 'DL',
    stateName: 'Delhi',
    releasedAt: null,
    releaseNote: null,
    cancellationRequestedAt: null,
    cancellationNote: null,
    movementValue: null,
    severity: 'AMBER',
    flags: [],
    promise: null,
    plannedReturnDate: null,
    caseClock: {
      elapsedDays: 3,
      limitDays: 180,
      remainingDays: 177,
      started: true,
      stopped: false,
      breached: false,
      dueDate: null,
    },
    legClock: null,
    actions: [],
    followUpCount: 0,
    lastFollowUpAt: null,
    followUps: [],
    hops: [],
    ...over,
  }
}

const bucketOf = (one: CaseSummary, chase: ChaseRow[] = []) =>
  caseRows({ cases: [one], chase })[0]?.bucket

describe('the four buckets', () => {
  it('puts a movement with papers and no wheels under Going out', () => {
    expect(bucketOf(demoCase())).toBe('goingOut')
  })

  it('puts an instrument at a customer under Out on demo', () => {
    expect(bucketOf(demoCase({}, [leg({ status: 'IN_USE' })]))).toBe('out')
  })

  it('puts a released instrument and a raised return under Coming back', () => {
    expect(bucketOf(demoCase({}, [leg({ status: 'RELEASED' })]))).toBe('comingBack')
    expect(bucketOf(demoCase({}, [leg({ status: 'RETURN_REQUESTED', direction: 'RETURN' })]))).toBe('comingBack')
  })

  // A return leg on the dispatch desk looks exactly like a forward one; only
  // its direction says it is coming home rather than going out.
  it('puts a return leg with papers under Coming back, not Going out', () => {
    const one = demoCase({}, [
      leg({ id: 'a', status: 'RETURN_LEG_RAISED' }),
      leg({ id: 'b', legSequence: 2, direction: 'RETURN', status: 'PICKUP_BOOKED' }),
    ])
    expect(bucketOf(one)).toBe('comingBack')
  })

  it('puts a shut case under Closed whatever its last leg says', () => {
    expect(bucketOf(demoCase({ status: 'CLOSED' }, [leg({ status: 'GRN_RECORDED' })]))).toBe('closed')
    expect(bucketOf(demoCase({ status: 'CONVERTED_TO_SALE' }, [leg({ status: 'IN_USE' })]))).toBe('closed')
  })

  it('never describes a case by a cancelled leg', () => {
    const one = demoCase({}, [
      leg({ id: 'a', status: 'IN_USE' }),
      leg({ id: 'b', legSequence: 2, direction: 'RETURN', status: 'CANCELLED', challanNumber: 'RET/003/26' }),
    ])
    const row = caseRows({ cases: [one], chase: [] })[0]
    expect(row?.leg?.id).toBe('a')
    expect(row?.aside).toBe('DEMO/001/26')
    expect(row?.bucket).toBe('out')
  })

  // A round trip is two challans, and the row says both (27-Sep-2026); a cancelled one stays off it.
  it('names every challan the case has drawn on the row, and not a cancelled one', () => {
    const one = demoCase({}, [
      leg({ id: 'a', status: 'RETURN_LEG_RAISED' }),
      leg({ id: 'b', legSequence: 2, direction: 'RETURN', status: 'CANCELLED', challanNumber: 'RET/002/26' }),
      leg({ id: 'c', legSequence: 3, direction: 'RETURN', status: 'PICKUP_BOOKED', challanNumber: 'RET/003/26' }),
    ])
    const row = caseRows({ cases: [one], chase: [] })[0]
    expect(row?.challans).toEqual(['DEMO/001/26', 'RET/003/26'])
    expect(row?.aside).toBe('DEMO/001/26 · RET/003/26')
  })

  /**
   * Where it is comes first, because that is what somebody scanning a list of
   * three hundred is looking for; who has it is the second question.
   */
  it('reads the row back with where, who and which unit -- the case reference is a column', () => {
    const row = caseRows({ cases: [demoCase()], chase: [] })[0]
    expect(row?.where).toBe('New Delhi')
    expect(row?.identity).toBe('Arjun Pike · 728BR77990')
    expect(row?.href).toBe('/cases/case-1')
    expect(row?.title).toBe('GEL DOCUMENTATION UNIT E395')
  })

  /** And the state is said in words, not left to a glyph on the left. */
  it('says what state it is in', () => {
    expect(caseRows({ cases: [demoCase()], chase: [] })[0]?.status).toBe('Being packed')
  })

  it('says what a closed case ended as, rather than what it is waiting for', () => {
    const back = caseRows({
      cases: [demoCase({ status: 'CLOSED' }, [leg({ status: 'GRN_RECORDED', grnRecordedAt: '2026-09-12T09:00:00Z' })])],
      chase: [],
    })[0]
    expect(back?.chip.text).toBe('Received back')

    const off = caseRows({ cases: [demoCase({ status: 'CLOSED' }, [leg({ status: 'RELEASED' })])], chase: [] })[0]
    expect(off?.chip.text).toBe('Written off')
  })

  it('sorts a late case above a comfortable one', () => {
    const tight = demoCase(
      {
        id: 'case-tight',
        caseClock: { elapsedDays: 176, limitDays: 180, remainingDays: 4, started: true, stopped: false, breached: false, dueDate: null },
      },
      [leg({ id: 'leg-tight' })],
    )
    const rows = caseRows({ cases: [demoCase(), tight], chase: [] })
    expect(rows[0]?.caseId).toBe('case-tight')
    expect(rows[0]?.late).toBe(true)
    expect(rows[1]?.late).toBe(false)
  })

  it('takes a red on the chase board as late even when the clock is comfortable', () => {
    const rows = caseRows({ cases: [demoCase()], chase: [chaseRow({ severity: 'RED' })] })
    expect(rows[0]?.late).toBe(true)
  })

  it('never calls a closed case late', () => {
    const rows = caseRows({ cases: [demoCase({ status: 'CLOSED' })], chase: [chaseRow({ severity: 'RED' })] })
    expect(rows[0]?.late).toBe(false)
  })
})

describe('the heading', () => {
  it('counts what is open, spelled out, and warns about the late ones', () => {
    const rows = caseRows({
      cases: [demoCase({ id: 'a' }, [leg({ id: 'la' })]), demoCase({ id: 'b' }, [leg({ id: 'lb' })])],
      chase: [],
    })
    expect(caseHeading(rows)).toBe('Two open.')

    const late = caseRows({
      cases: [
        demoCase({
          caseClock: { elapsedDays: 176, limitDays: 180, remainingDays: 4, started: true, stopped: false, breached: false, dueDate: null },
        }),
      ],
      chase: [],
    })
    expect(caseHeading(late)).toBe('One open. 1 running late.')
  })

  it('says nothing is out when every case has closed', () => {
    const rows = caseRows({ cases: [demoCase({ status: 'CLOSED' })], chase: [] })
    expect(caseHeading(rows)).toBe('Nothing is out.')
    expect(caseHeading([])).toBe('Nothing is out.')
  })
})

describe('a tile says what is under it', () => {
  it('splits Going out into papers and wheels', () => {
    const rows = caseRows({
      cases: [demoCase({ id: 'a' }, [leg({ id: 'la' })]), demoCase({ id: 'b' }, [leg({ id: 'lb', status: 'DISPATCHED' })])],
      chase: [],
    })
    expect(bucketDetail('goingOut', rows)).toBe('1 with papers · 1 on the road.')
  })

  it('splits Out on demo by whether an engineer has been', () => {
    const rows = caseRows({
      cases: [
        demoCase({ id: 'a' }, [leg({ id: 'la', status: 'IN_USE', installedAt: '2026-09-11T09:00:00Z' })]),
        demoCase({ id: 'b' }, [leg({ id: 'lb', status: 'DELIVERED' })]),
      ],
      chase: [],
    })
    expect(bucketDetail('out', rows)).toBe('1 installed · 1 not installed yet.')
  })

  it('splits Coming back by what each one is waiting for', () => {
    const rows = caseRows({
      cases: [
        demoCase({ id: 'a' }, [leg({ id: 'la', status: 'RELEASED' })]),
        demoCase({ id: 'b', returnDocumentsMissing: [{ documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report' }] }, [
          leg({ id: 'lb', direction: 'RETURN', status: 'RETURN_REQUESTED' }),
        ]),
        demoCase({ id: 'c' }, [leg({ id: 'lc', status: 'GRN_RECORDED' })]),
      ],
      chase: [],
    })
    expect(bucketDetail('comingBack', rows)).toBe('1 to route · 1 waiting on papers · 1 to close.')
  })

  it('splits Closed into received back and written off', () => {
    const rows = caseRows({
      cases: [
        demoCase({ id: 'a', status: 'CLOSED' }, [leg({ id: 'la', status: 'GRN_RECORDED', grnRecordedAt: '2026-09-12T09:00:00Z' })]),
        demoCase({ id: 'b', status: 'CLOSED' }, [leg({ id: 'lb', status: 'RELEASED' })]),
      ],
      chase: [],
    })
    expect(bucketDetail('closed', rows)).toBe('1 received back · 1 written off.')
  })

  it('says what would fill an empty tile', () => {
    expect(bucketDetail('goingOut', [])).toBe('Nothing is on its way out.')
    expect(bucketDetail('out', [])).toBe('Nothing is at a customer.')
    expect(bucketDetail('comingBack', [])).toBe('Nothing is coming home.')
    expect(bucketDetail('closed', [])).toBe('Nothing has closed yet.')
  })
})

describe('the search box', () => {
  const one = demoCase({}, [leg({ ewayBillNumber: '181234567890', awbNumber: '77998877' })])

  // As the grid searches: the row's words, lower-cased, holding what was typed.
  const finds = (typed: string) => {
    const [row] = caseRows({ cases: [one], chase: [] })
    return caseSearchText(row!).toLowerCase().includes(typed.trim().toLowerCase())
  }

  it('finds a case by the references a person has to hand', () => {
    expect(finds('demo/001')).toBe(true)
    expect(finds('728BR77990')).toBe(true)
    expect(finds('1812345')).toBe(true)
    expect(finds('77998877')).toBe(true)
    expect(finds('arjun')).toBe(true)
    expect(finds('new delhi')).toBe(true)
    expect(finds('meridian')).toBe(true)
  })

  it('drops a miss', () => {
    expect(finds('mumbai')).toBe(false)
  })
})

describe('the small derivations', () => {
  it('names a leg by its direction, its number and where it went', () => {
    expect(legHeadline(leg())).toBe('Forward to New Delhi · DEMO/001/26')
    expect(legHeadline(leg({ direction: 'RETURN', challanNumber: null, toCity: 'Chennai', hop: 2, hops: 2 }))).toBe(
      'Leg 2 of 2 · Return to Chennai · no challan yet',
    )
    expect(legHeadline(leg({ isOnward: true, hop: 2, hops: 3, toCity: 'Patna', challanNumber: 'DEMO/031/26' }))).toBe(
      'Leg 2 of 3 · Onward to Patna · DEMO/031/26',
    )
    // A cancelled leg is no hop of the journey.
    expect(legHeadline(leg({ hop: null, hops: 2 }))).toBe('Cancelled · Forward to New Delhi · DEMO/001/26')
  })

  it('folds the cancelled movements into one line, or none', () => {
    expect(cancelledLine([leg()])).toBeNull()
    expect(cancelledLine([leg(), leg({ id: 'b', status: 'CANCELLED', challanNumber: 'DEMO/002/26' })])).toBe(
      '1 cancelled — DEMO/002/26',
    )
  })

  it('picks the live leg past a cancellation', () => {
    expect(liveOpenLeg([leg({ id: 'a' }), leg({ id: 'b', status: 'CANCELLED' })])?.id).toBe('a')
    expect(liveOpenLeg([leg({ status: 'CANCELLED' })])).toBeUndefined()
  })

  it('sends the desk statuses to the movement and keeps the rest on the case', () => {
    expect(onTheDispatchDesk(leg({ status: 'PICKUP_BOOKED' }))).toBe(true)
    expect(onTheDispatchDesk(leg({ status: 'RETURN_REQUESTED' }))).toBe(true)
    expect(onTheDispatchDesk(leg({ status: 'IN_USE' }))).toBe(false)
    expect(onTheDispatchDesk(leg({ status: 'RELEASED' }))).toBe(false)
    expect(onTheDispatchDesk(null)).toBe(false)
  })

  /**
   * A received case now opens on the movement, and this expectation used to
   * say the opposite.
   *
   * It was the third of the three disagreements between the status sets:
   * `today.ts` sent GRN_RECORDED to the movement page, this file sent it to
   * the case page, and the same case therefore behaved differently depending
   * on which board the reader came from. The movement page wins because it is
   * where the GRN was just recorded, and where its own toast says "Close the
   * case next" — landing anywhere else contradicts the sentence that sent them.
   */
  it('keeps a received case on the movement, where the GRN was recorded', () => {
    expect(onTheDispatchDesk(leg({ status: 'GRN_RECORDED' }))).toBe(true)
  })

  /**
   * A finished demo is a decision — home, or on to somebody else — and a
   * decision is made on the case. So RELEASED stays off the movement page even
   * though the desk is the one who acts next.
   */
  it('sends a released instrument to the case, because where it goes next is a decision', () => {
    expect(onTheDispatchDesk(leg({ status: 'RELEASED' }))).toBe(false)
  })

  it('offers the close only once it is back and while the case is open', () => {
    expect(canCloseCase({ status: 'OPEN' }, leg({ status: 'GRN_RECORDED' }))).toBe(true)
    expect(canCloseCase({ status: 'CLOSED' }, leg({ status: 'GRN_RECORDED' }))).toBe(false)
    expect(canCloseCase({ status: 'OPEN' }, leg({ status: 'IN_USE' }))).toBe(false)
  })

  it('reads an API clause back as a sentence, or as the clause it is', () => {
    expect(asSentence('this purpose counts from installation')).toBe('This purpose counts from installation.')
    expect(asSentence('It counts from delivery.')).toBe('It counts from delivery.')
    expect(asSentence('  ')).toBe('')
    expect(asClause('this purpose counts from installation')).toBe('this purpose counts from installation.')
    expect(asClause('it counts from delivery.')).toBe('it counts from delivery.')
    expect(asClause('')).toBe('')
  })

  it('names each chase in the words of the person who has to send it', () => {
    expect(chaseLabel('DOCUMENTS')).toBe('Chase the papers')
    expect(chaseLabel('SOMETHING_NEW')).toBe('Send a reminder')
    expect(chaseKinds([{ chase: 'DOCUMENTS' }, { chase: null }, { chase: 'DOCUMENTS' }, { chase: 'GENERAL' }])).toEqual([
      'DOCUMENTS',
      'GENERAL',
    ])
  })
})

describe('the file', () => {
  it('writes one row per leg, with the leg status as the enum word', () => {
    const rows = caseCsvRows([
      demoCase({}, [leg({ id: 'a', status: 'ONWARD_LEG_RAISED' }), leg({ id: 'b', legSequence: 2, isOnward: true, status: 'IN_USE' })]),
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveLength(CASE_CSV_HEADERS.length)
    expect(rows[0]?.[13]).toBe('ONWARD_LEG_RAISED')
    expect(rows[1]?.[8]).toBe('Forward')
  })

  it('writes a row for a case that has no leg at all', () => {
    const rows = caseCsvRows([demoCase({}, [])])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.[7]).toBe('')
  })
})

/**
 * A case with six movements drew six full rails, stacked, each about two
 * hundred and fifty pixels. On a closed case that is a very long page holding
 * nothing anybody needs: what is asked of a finished case is where the
 * instrument has been, and this is that in one line.
 */
describe('a movement that is over', () => {
  it('says where it went and when it got there', () => {
    expect(
      legJourney(
        leg({
          fromCity: 'Chennai',
          toCity: 'New Delhi',
          dispatchedAt: '2026-07-17T09:00:00Z',
          deliveredAt: '2026-07-20T09:00:00Z',
        }),
      ),
    ).toBe('Chennai to New Delhi · left 17-Jul-2026 · arrived 20-Jul-2026')
  })

  it('says the trip home was received, which is the date that stops the clock', () => {
    const home = returnLeg({
      status: 'GRN_RECORDED',
      dispatchedAt: '2026-09-15T09:00:00Z',
      grnRecordedAt: '2026-09-18T09:00:00Z',
    })
    expect(legJourney(home)).toContain('received 18-Sep-2026')
  })

  it('does not pretend a movement with no wheels has moved', () => {
    expect(legJourney(leg({ dispatchedAt: null, deliveredAt: null }))).toContain('nothing has moved')
  })
})
