import { describe, expect, it } from 'vitest'
import type { ApprovalRow, DecidedRow, ExtensionView } from '../api/client'
import {
  approvalsHeading,
  approvalsSub,
  approverSearchText,
  decidedHeading,
  decidedItems,
  decisionSentence,
  decisionTitle,
  sentAgainSince,
  decidedSub,
  exposureWords,
  OUTCOMES,
  taskForRequest,
  unitsTitle,
  waited,
  waitingItems,
  waitingView,
} from './approvals'

function task(over: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    taskId: 'task-1',
    level: 'APPROVE',
    round: 1,
    requestId: 'req-1',
    requestRef: 'REQ-2026-0007',
    categoryName: 'Sales — Evaluation',
    legMaxDurationDays: 30,
    statutoryLimitDays: 180,
    division: 'LSG',
    requestor: 'Arjun Pike',
    customer: 'MERIDIAN PATHOLOGY LAB LTD',
    shipTo: 'MERIDIAN, New Delhi',
    shipToCity: 'New Delhi',
    isOnwardLeg: false,
    ageHours: 50,
    withDelegate: false,
    units: [{ serialNumber: '728BR77990', description: 'GEL DOCUMENTATION UNIT E395', catalogueNumber: '1845096' }],
    documents: [],
    requestorExposure: { openCases: 2, overdueCases: 0, worst: null },
    ...over,
  }
}

function decision(over: Partial<DecidedRow> = {}): DecidedRow {
  return {
    decisionId: 'dec-1',
    taskId: 'task-1',
    level: 'APPROVE',
    round: 1,
    currentRound: 1,
    requestId: 'req-1',
    requestRef: 'REQ-2026-0007',
    decision: 'APPROVE',
    reason: null,
    channel: 'APP',
    decidedAt: '2026-09-13T10:00:00Z',
    decidedBy: 'Feargal Butala',
    onBehalfOf: null,
    waitedHours: 26,
    categoryName: 'Sales — Evaluation',
    division: 'LSG',
    requestor: 'Arjun Pike',
    customer: 'MERIDIAN PATHOLOGY LAB LTD',
    isOnwardLeg: false,
    requestStatus: 'APPROVED',
    caseRef: 'CASE-2026-0001',
    caseId: 'case-1',
    caseStatus: 'OPEN',
    ...over,
  }
}

describe('how long it waited', () => {
  it('says it in the units a person would use', () => {
    expect(waited(0)).toBe('under an hour')
    expect(waited(1)).toBe('1 hour')
    expect(waited(7)).toBe('7 hours')
    expect(waited(24)).toBe('1 day')
    expect(waited(50)).toBe('2 days')
  })
})

describe('the heading', () => {
  it('spells the count and falls back to nothing', () => {
    expect(approvalsHeading([task()])).toBe('One waiting on you.')
    expect(approvalsHeading([task(), task({ taskId: 't2' })])).toBe('Two waiting on you.')
    expect(approvalsHeading([])).toBe('Nothing is waiting on you.')
  })

  it('names how long the oldest has stood there', () => {
    const rows = [task({ ageHours: 3 }), task({ taskId: 't2', ageHours: 73 })]
    expect(approvalsSub(rows, false)).toBe('Oldest has waited 3 days.')
    expect(approvalsSub([], false)).toBe('')
    expect(approvalsSub([], true)).toBe('')
  })
})

/** An ask for more time, as the person deciding it sees it. */
function ask(over: Partial<ExtensionView> = {}): ExtensionView {
  return {
    id: 'ext-1',
    status: 'PENDING',
    runsTo: '2026-09-20',
    askedTo: '2026-10-20',
    days: 30,
    reason: 'The customer is running a second batch.',
    askedAt: '2026-09-12T10:00:00Z',
    askedBy: 'Arjun Pike',
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    legId: 'leg-1',
    caseId: 'case-1',
    caseRef: 'CASE-2026-0001',
    instrument: 'ELECTROPHORESIS KIT N363',
    serialNumber: '733BR1234',
    categoryName: 'Sales — Evaluation',
    customer: 'TATA MEMORIAL HOSPITAL',
    city: 'Mumbai',
    requestor: 'Arjun Pike',
    allowanceDays: 30,
    elapsedDays: 33,
    statutoryDueDate: '2027-02-01',
    latest: '2027-01-25',
    waitingOn: null,
    ageHours: 80,
    yours: true,
    ...over,
  }
}

describe('the queue, as a grid', () => {
  it('puts the ask that has waited longest first, whichever kind it is', () => {
    const rows = waitingItems([task({ ageHours: 30 }), task({ taskId: 't2', ageHours: 5 })], [ask({ ageHours: 80 })])
    expect(rows.map((row) => row.key)).toEqual(['ask:ext-1', 'task:task-1', 'task:t2'])
  })

  it('says what is asked of them and opens where it is decided', () => {
    const [review] = waitingItems([task({ level: 'REVIEW' })], [])
    expect(review).toMatchObject({ kind: 'REVIEW', href: '/approvals/task-1', lens: null })
    expect(review?.state.text).toBe('Cross-check')
    const [approve] = waitingItems([task()], [])
    expect(approve?.state.text).toBe('To approve')
    const [more] = waitingItems([], [ask()])
    expect(more).toMatchObject({ kind: 'MORE_TIME', href: '/approvals/extensions/ext-1', facing: 'at' })
    expect(more?.state.text).toBe('More time, +30d')
  })

  /* 29-Sep-2026: "also with your delegate" is said nowhere; whoever may decide it simply can. */
  it('carries the facts the old chips did, each with its glyph, and never names a delegate', () => {
    const [row] = waitingItems(
      [task({ withDelegate: true, isOnwardLeg: true, requestorExposure: { openCases: 3, overdueCases: 1, worst: null } })],
      [],
    )
    expect(row?.notes.map((note) => note.text)).toEqual([
      '1 overdue',
      'onward move',
      'allowed 30 days',
    ])
    expect(row?.notes.every((note) => note.icon)).toBe(true)
  })

  it('finds a row by its reference, its unit, whose it is and where it goes', () => {
    const [row] = waitingItems([task()], [])
    const text = approverSearchText(row!)
    for (const word of ['REQ-2026-0007', 'GEL DOCUMENTATION UNIT E395', 'Arjun Pike', 'New Delhi', 'MERIDIAN']) {
      expect(text).toContain(word)
    }
  })
})

describe('the history, as a grid', () => {
  /** 25-Sep-2026: "allow the approver to open exactly the request they approved or rejected". */
  it('is newest first, decisions and more time together, each decision opening as its own record', () => {
    const rows = decidedItems(
      [decision({ decidedAt: '2026-09-10T10:00:00Z' }), decision({ decisionId: 'd2', decidedAt: '2026-09-13T10:00:00Z' })],
      [ask({ status: 'GRANTED', decidedAt: '2026-09-12T10:00:00Z' })],
    )
    expect(rows.map((row) => row.key)).toEqual(['decision:d2', 'ask:ext-1', 'decision:dec-1'])
    expect(rows.find((row) => row.key === 'decision:d2')?.href).toBe('/approvals/decided/d2')
    expect(rows.find((row) => row.key === 'decision:dec-1')?.href).toBe('/approvals/decided/dec-1')
  })

  it('says who decided it, for whom, how long it waited, and quotes the reason', () => {
    const [yes] = decidedItems([decision({ onBehalfOf: 'Beauden Vasquez' })], [])
    expect(yes?.state.text).toBe('Approved')
    expect(yes?.notes.map((note) => note.text)).toEqual(['by Feargal Butala for Beauden Vasquez'])
    expect(yes?.whenSub).toBe('waited 1 day')

    const [no] = decidedItems([decision({ decision: 'REJECT', reason: '  Close the overdue case first. ' })], [])
    expect(no?.state.text).toBe('Declined')
    // Their own decision needs no "by": only one taken for somebody else says whose it was.
    expect(no?.notes.map((note) => note.text)).toEqual(['“Close the overdue case first.”'])
  })

  it('answers the two lenses the old chips wrote, a send-back counted as declined', () => {
    expect(OUTCOMES.map((outcome) => outcome.value)).toEqual(['approved', 'turned-down'])
    const rows = decidedItems(
      [
        decision(),
        decision({ decisionId: 'd2', decision: 'SEND_BACK' }),
        decision({ decisionId: 'd3', level: 'REVIEW', decision: 'PASS' }),
      ],
      [ask({ status: 'REFUSED', decidedAt: '2026-09-12T10:00:00Z' }), ask({ id: 'ext-2', status: 'WITHDRAWN' })],
    )
    const lens = Object.fromEntries(rows.map((row) => [row.key, row.lens]))
    expect(lens).toEqual({
      'decision:dec-1': 'approved',
      'decision:d2': 'turned-down',
      'decision:d3': 'approved',
      'ask:ext-1': 'turned-down',
      'ask:ext-2': null,
    })
  })
})

describe('a row waiting on a decision', () => {
  it('leads with the first unit and counts the rest', () => {
    expect(unitsTitle([{ description: 'GEL DOCUMENTATION UNIT E395' }], 'REQ-1')).toBe('GEL DOCUMENTATION UNIT E395')
    expect(unitsTitle([{ description: 'GEL DOCUMENTATION UNIT E395' }, { description: 'GelImager' }], 'REQ-1')).toBe(
      'GEL DOCUMENTATION UNIT E395 + 1 more',
    )
    expect(unitsTitle([], 'REQ-1')).toBe('REQ-1')
  })

  it('carries who it is for and what the allowance is', () => {
    const view = waitingView(task())
    expect(view.identity).toBe('Arjun Pike · LSG · for MERIDIAN PATHOLOGY LAB LTD')
    expect(view.aside).toBe('30 days')
    expect(view.waitedText).toBe('waiting 2 days')
    expect(view.overdue).toBeNull()
  })

  it('falls back to the ship-to when there is no customer, and drops a missing allowance', () => {
    const view = waitingView(task({ customer: null, legMaxDurationDays: null }))
    expect(view.identity).toBe('Arjun Pike · LSG · for MERIDIAN, New Delhi')
    expect(view.aside).toBeNull()
  })

  it('turns the exposure red only when something is actually overdue', () => {
    expect(exposureWords(task())).toEqual({ text: '2 cases open, none overdue', bad: false })
    expect(exposureWords(task({ requestorExposure: { openCases: 1, overdueCases: 0, worst: null } })).text).toBe(
      '1 case open, none overdue',
    )
    expect(
      exposureWords(task({ requestorExposure: { openCases: 4, overdueCases: 2, worst: 'CASE-2026-0001' } })),
    ).toEqual({ text: 'Arjun Pike has 4 cases open · 2 overdue', bad: true })
  })
})

describe('the history', () => {
  it('counts the history in its heading', () => {
    expect(decidedHeading([])).toBe('You have decided nothing yet.')
    expect(decidedHeading([decision(), decision({ decisionId: 'd2', decision: 'REJECT' })])).toBe('Two decided.')
    // More time granted or refused counts as deciding, too.
    expect(decidedHeading([], false, 2)).toBe('Two decided.')
    expect(decidedSub([], 2)).toBe('Two on more time.')
    expect(decidedSub([decision(), decision({ decisionId: 'd2', decision: 'REJECT' })])).toBe(
      '1 approved · 1 declined.',
    )
  })
})

describe('the link that arrives by email', () => {
  it('resolves a request id to the task waiting on it', () => {
    const rows = [task(), task({ taskId: 't2', requestId: 'req-2' })]
    expect(taskForRequest(rows, 'req-2')?.taskId).toBe('t2')
    expect(taskForRequest(rows, 'req-9')).toBeNull()
  })
})

describe('what a reviewer has decided', () => {
  it('says passed on and sent back, and never tells them they turned nothing down', () => {
    const rows = [
      decision({ level: 'REVIEW', decision: 'PASS' }),
      decision({ decisionId: 'd2', level: 'REVIEW', decision: 'SEND_BACK' }),
    ]
    expect(decidedSub(rows)).toBe('1 passed on · 1 sent back.')
  })
})

describe('a decision, opened again', () => {
  it('heads its record with what was decided, by whom and when', () => {
    expect(decisionSentence(decision())).toBe('Approved by Feargal Butala on 13-Sep-2026.')
    expect(decisionSentence(decision({ decision: 'REJECT', onBehalfOf: 'Beauden Vasquez' }))).toBe(
      'Declined by Feargal Butala for Beauden Vasquez on 13-Sep-2026.',
    )
  })

  it('says so when the request was changed and sent again after it', () => {
    expect(sentAgainSince(decision({ round: 1, currentRound: 1 }))).toBe(false)
    expect(sentAgainSince(decision({ round: 1, currentRound: 2 }))).toBe(true)
  })

  it('is headed by what the request asked for, and its reference until that arrives', () => {
    expect(decisionTitle(null, 'REQ-2026-0007')).toBe('REQ-2026-0007')
    expect(decisionTitle({ lines: [{ description: 'GEL DOCUMENTATION UNIT E395' }] }, 'REQ-2026-0007')).toBe('GEL DOCUMENTATION UNIT E395')
    expect(
      decisionTitle({ lines: [{ description: 'GEL DOCUMENTATION UNIT E395' }, { description: 'PowerUnit' }] }, 'REQ-2026-0007'),
    ).toBe('GEL DOCUMENTATION UNIT E395 + 1 more')
  })
})
