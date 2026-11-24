import { describe, expect, it } from 'vitest'
import { askLine, askNote, earliestAsk, howMuchLonger, latestAsk, moreTimeProblem } from './more-time'

const ask = {
  status: 'PENDING' as const,
  askedTo: '2026-11-01T00:00:00.000Z',
  waitingOn: 'Manus Ware',
  decidedBy: null,
  reason: 'A second batch of samples',
  decisionNote: null,
}

describe('more time, in words', () => {
  it('says who an ask is with while it waits, and what was asked', () => {
    expect(askLine(ask)).toEqual({ tone: 'yellow', text: 'More time asked for, to 01-Nov-2026 — with Manus Ware' })
    expect(askNote(ask)).toBe('“A second batch of samples”')
  })

  it('says who decided it, and quotes what they said', () => {
    const granted = { ...ask, status: 'GRANTED' as const, decidedBy: 'Manus Ware', decisionNote: 'Fine' }
    expect(askLine(granted).text).toBe('More time granted, to 01-Nov-2026, by Manus Ware')
    expect(askNote(granted)).toBe('“Fine”')
    expect(askLine({ ...granted, status: 'REFUSED' }).tone).toBe('red')
  })

  it('reads the newest ask, which the server sends first', () => {
    expect(latestAsk(undefined)).toBeNull()
    expect(latestAsk([{ id: 'b' }, { id: 'a' }] as never)).toEqual({ id: 'b' })
  })

  it('says how much longer as days and the day', () => {
    expect(howMuchLonger({ days: 42, askedTo: '2026-11-01T00:00:00.000Z' })).toBe('42 more days, to 01-Nov-2026')
    expect(howMuchLonger({ days: 1, askedTo: '2026-11-01T00:00:00.000Z' })).toBe('1 more day, to 01-Nov-2026')
  })
})

describe('the sheet', () => {
  it('opens on the day after the later of today and the day it runs to', () => {
    expect(earliestAsk('2026-09-10T00:00:00.000Z', '2026-09-23')).toBe('2026-09-24')
    expect(earliestAsk('2026-09-30T00:00:00.000Z', '2026-09-23')).toBe('2026-10-01')
  })

  it('wants a day and a reason', () => {
    expect(moreTimeProblem({ askedTo: '', reason: 'x' })).toContain('the day')
    expect(moreTimeProblem({ askedTo: '2026-10-01', reason: '  ' })).toContain('why')
    expect(moreTimeProblem({ askedTo: '2026-10-01', reason: 'Samples' })).toBeNull()
  })
})
