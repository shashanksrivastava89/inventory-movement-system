import { describe, expect, it } from 'vitest'
import type { ChallanSeries } from '../api/client'
import { askOf, askProblem, changesNothing, formOf, numberFor, problemsOf, yearWords } from './series'

const forward: ChallanSeries = {
  seriesCode: 'DEMO_FWD',
  label: 'Forward',
  prefix: 'DEMO',
  sequenceWidth: 3,
  suffixPattern: 'YY',
  yearSuffix: '26',
  periodKey: 'FY2627',
  nextValue: 12,
  nextNumber: 'DEMO/012/26',
  lastIssued: { number: 'DEMO/011/26', at: '2026-09-21T10:00:00Z' },
  issued: 11,
  voided: 0,
  lastStart: null,
}

describe('a series start, as the sheet asks it', () => {
  it('opens on the series as it stands, which changes nothing', () => {
    const form = formOf(forward)
    expect(form).toEqual({ startValue: '12', prefix: 'DEMO', sequenceWidth: '3' })
    expect(numberFor(form, forward.yearSuffix)).toBe(forward.nextNumber)
    expect(changesNothing(form, forward)).toBe(true)
  })

  it('shows the paper’s own format as it is typed', () => {
    const form = { startValue: '103', prefix: 'DEMO/RET', sequenceWidth: '4' }
    expect(numberFor(form, '26')).toBe('DEMO/RET/0103/26')
    expect(changesNothing(form, forward)).toBe(false)
    expect(askOf(form)).toEqual({ startValue: 103, prefix: 'DEMO/RET', sequenceWidth: 4 })
  })

  /** The same sentences the API answers with, so the sheet and a refusal never disagree. */
  it('says what is wrong in the server’s words', () => {
    expect(askProblem({ startValue: '', prefix: 'DEMO', sequenceWidth: '3' })).toBe(
      'The next number is a whole number, 1 or more.',
    )
    expect(askProblem({ startValue: '1234', prefix: 'DEMO', sequenceWidth: '3' })).toBe('1234 needs at least 4 digits.')
    expect(askProblem({ startValue: '12', prefix: 'DEMO/', sequenceWidth: '3' })).toBe(
      'The prefix is capital letters and digits, with slashes between them.',
    )
    expect(askProblem({ startValue: '12', prefix: 'DEMO/RET', sequenceWidth: '4' })).toBeNull()
  })

  it('puts each sentence beside the field it is about', () => {
    expect(problemsOf({ startValue: '0', prefix: 'DEMO/', sequenceWidth: '3' }).map((one) => one.on)).toEqual([
      'startValue',
      'prefix',
    ])
  })

  it('says the year the way people do', () => {
    expect(yearWords('FY2627')).toBe('2026–27')
    expect(yearWords('CY2026')).toBe('CY2026')
  })
})
