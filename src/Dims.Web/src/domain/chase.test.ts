/**
 * The Chase board with Ageing folded in: which piles a case is in, and how its
 * promised date reads on the row.
 */

import { describe, expect, it } from 'vitest'
import type { AttentionFlag, ChaseRow } from '../api/client'
import { chaseOrder, inPile, pileDetail, pilesOf, promiseSentence, promiseTag } from './chase'

const flag = (code: string, severity: 'RED' | 'AMBER' = 'AMBER'): AttentionFlag =>
  ({ code, severity, headline: code, detail: code, chase: null }) as AttentionFlag

function row(over: Partial<ChaseRow> = {}): ChaseRow {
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
    customer: 'AIIMS',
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
    place: 'AIIMS',
    city: 'New Delhi',
    stateCode: '07',
    stateName: 'Delhi',
    releasedAt: null,
    releaseNote: null,
    cancellationRequestedAt: null,
    cancellationNote: null,
    movementValue: null,
    severity: null,
    flags: [],
    promise: null,
    plannedReturnDate: null,
    caseClock: { elapsedDays: 30, limitDays: 180, remainingDays: 150, started: true, stopped: false, breached: false, dueDate: null },
    legClock: null,
    actions: [],
    followUpCount: 0,
    lastFollowUpAt: null,
    followUps: [],
    hops: [],
    ...over,
  } as ChaseRow
}

describe('the piles a case is in', () => {
  it('is on track when nothing is wrong with it', () => {
    expect(pilesOf(row())).toEqual(['onTrack'])
  })

  it('is in every pile its flags name: due back and near the wall is two problems', () => {
    const both = row({ severity: 'RED', flags: [flag('LEG_OVERDUE', 'RED'), flag('STATUTORY_NEAR')] })
    expect(pilesOf(both)).toEqual(['promise', 'statutory'])
    expect(inPile([both, row()], 'promise')).toHaveLength(1)
  })

  it('is free to move once its requestor asks to cancel, whatever else is true', () => {
    expect(pilesOf(row({ severity: 'AMBER', cancellationRequestedAt: '2026-09-20T00:00:00Z' }))).toContain('free')
  })

  it('says what is under the promise pile in words', () => {
    const rows = [row({ severity: 'RED', flags: [flag('LEG_OVERDUE', 'RED')] }), row({ severity: 'AMBER', flags: [flag('LEG_DUE_SOON')] })]
    expect(pileDetail('promise', rows)).toBe('1 past the promised date, 1 due back within a week.')
    expect(pileDetail('promise', [])).toBe('Every promised date is more than a week off.')
  })
})

describe('the promise on the row', () => {
  const promise = (daysLeft: number, kind: 'planned' | 'allowance' = 'planned') => ({
    dueDate: '2026-11-20T00:00:00Z',
    kind,
    daysLeft,
    overdue: daysLeft < 0,
    otherDate: kind === 'planned' ? '2026-12-19T00:00:00Z' : null,
    otherKind: kind === 'planned' ? ('allowance' as const) : null,
  })

  it('is the date, and how late, in red once it has gone', () => {
    expect(promiseTag(row({ promise: promise(-4) }))).toEqual({ text: '4 days past 20-Nov-2026', tone: 'red' })
  })

  it('is yellow inside the week, grey beyond it', () => {
    expect(promiseTag(row({ promise: promise(3) }))?.tone).toBe('yellow')
    expect(promiseTag(row({ promise: promise(30) }))).toEqual({ text: 'back by 20-Nov-2026', tone: 'grey' })
  })

  it('says which promise binds, and the other date', () => {
    expect(promiseSentence(row({ promise: promise(10) }))).toBe(
      'Promised back by 20-Nov-2026, the date the requestor gave. The allowance ends 19-Dec-2026.',
    )
    expect(promiseSentence(row())).toBe('No return date binds it yet.')
  })
})

describe('the order the desk chases in', () => {
  it('puts the worst first, then the earliest promise', () => {
    const late = row({ caseId: 'late', severity: 'RED' })
    const soon = row({ caseId: 'soon', severity: null, promise: { dueDate: '2026-10-01T00:00:00Z', kind: 'planned', daysLeft: 7, overdue: false, otherDate: null, otherKind: null } })
    const later = row({ caseId: 'later', severity: null, promise: { dueDate: '2026-12-01T00:00:00Z', kind: 'planned', daysLeft: 68, overdue: false, otherDate: null, otherKind: null } })
    expect([later, soon, late].sort(chaseOrder).map((one) => one.caseId)).toEqual(['late', 'soon', 'later'])
  })
})
