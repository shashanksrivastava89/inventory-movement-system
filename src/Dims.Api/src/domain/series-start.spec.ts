import { describe, expect, it } from 'vitest'
import { askProblems, isChallanSeries, planSeriesStart, type IssuedNumber, type SeriesNow } from './series-start'

const at = new Date('2026-09-23T10:00:00Z')

const forward: SeriesNow = {
  seriesCode: 'DEMO_FWD',
  prefix: 'DEMO',
  sequenceWidth: 3,
  suffixPattern: 'YY',
  resetPolicy: 'FINANCIAL_YEAR',
  nextValue: 1,
}

const issued = (
  sequenceValue: number,
  over: Partial<IssuedNumber> = {},
  leg: Partial<NonNullable<IssuedNumber['leg']>> | null = {},
): IssuedNumber => ({
  id: `alloc-${sequenceValue}`,
  sequenceValue,
  formattedNumber: `DEMO/${String(sequenceValue).padStart(3, '0')}/26`,
  status: 'USED',
  leg:
    leg === null
      ? null
      : {
          id: `leg-${sequenceValue}`,
          status: 'CHALLAN_GENERATED',
          caseRef: `CASE-2026-${String(sequenceValue).padStart(4, '0')}`,
          dispatched: false,
          ewayBillRecorded: false,
          ...leg,
        },
  ...over,
})

const ask = (startValue: number, over: { prefix?: string; sequenceWidth?: number } = {}) => ({
  startValue,
  prefix: over.prefix ?? 'DEMO',
  sequenceWidth: over.sequenceWidth ?? 3,
})

describe('starting a challan series where the paper stopped', () => {
  it('starts an untouched series at the number asked for, in this financial year', () => {
    const plan = planSeriesStart(forward, [], ask(104), at)
    expect(plan).toMatchObject({ periodKey: 'FY2627', problems: [], clashes: [], continuesAt: 104, nextValue: 104 })
    expect(plan.nextNumber).toBe('DEMO/104/26')
  })

  it('takes the paper’s own format: a longer prefix and four digits', () => {
    const plan = planSeriesStart({ ...forward, seriesCode: 'DEMO_RET', prefix: 'RET' }, [], ask(103, { prefix: 'DEMO/RET', sequenceWidth: 4 }), at)
    expect(plan.nextNumber).toBe('DEMO/RET/0103/26')
  })

  it('names every number DIMS issued below the start, and reissues its movement from the start', () => {
    const plan = planSeriesStart(forward, [issued(1), issued(2)], ask(50), at)
    expect(plan.clashes.map((one) => [one.formattedNumber, one.reissuedAs])).toEqual([
      ['DEMO/001/26', 'DEMO/050/26'],
      ['DEMO/002/26', 'DEMO/051/26'],
    ])
    expect(plan.continuesAt).toBe(50)
    expect(plan.nextNumber).toBe('DEMO/052/26')
    expect(plan.nextValue).toBe(52)
  })

  it('voids a cancelled movement’s number with nothing to reissue', () => {
    const plan = planSeriesStart(forward, [issued(1, { status: 'CANCELLED' }, { status: 'CANCELLED' }), issued(2)], ask(10), at)
    expect(plan.clashes[0]).toMatchObject({ reissuedAs: null, legId: 'leg-1' })
    expect(plan.clashes[0]!.note).toBe('Voided. Its movement was cancelled, so there is nothing to reissue.')
    expect(plan.clashes[1]!.reissuedAs).toBe('DEMO/010/26')
    expect(plan.nextNumber).toBe('DEMO/011/26')
  })

  it('says a travelled paper keeps the old number, and an e-way bill needs redoing', () => {
    const plan = planSeriesStart(
      forward,
      [issued(1, {}, { status: 'DISPATCHED', dispatched: true }), issued(2, {}, { ewayBillRecorded: true })],
      ask(20),
      at,
    )
    expect(plan.clashes[0]!.note).toBe('Reissued as DEMO/020/26. The paper that travelled with it keeps the old number.')
    expect(plan.clashes[1]!.note).toBe('Reissued as DEMO/021/26. Its e-way bill names the old number, so it needs redoing.')
  })

  it('leaves what DIMS issued at or above the start alone, and continues past it', () => {
    const plan = planSeriesStart({ ...forward, nextValue: 7 }, [1, 2, 3, 4, 5, 6].map((n) => issued(n)), ask(3), at)
    expect(plan.clashes.map((one) => one.formattedNumber)).toEqual(['DEMO/001/26', 'DEMO/002/26'])
    expect(plan.continuesAt).toBe(7)
    expect(plan.clashes.map((one) => one.reissuedAs)).toEqual(['DEMO/007/26', 'DEMO/008/26'])
    expect(plan.nextNumber).toBe('DEMO/009/26')
  })

  it('never clashes twice: a number voided by an earlier start is not voided again', () => {
    const earlier = [issued(1, { status: 'VOIDED' }, null), issued(50), issued(51)]
    const plan = planSeriesStart(forward, earlier, ask(40), at)
    expect(plan.clashes).toEqual([])
    expect(plan.continuesAt).toBe(52)
  })

  it('goes past a voided number at or above the start, which still holds its slot in the register', () => {
    const plan = planSeriesStart(forward, [3, 4, 5].map((n) => issued(n, { status: 'VOIDED' }, null)), ask(3), at)
    expect(plan.clashes).toEqual([])
    expect(plan.nextNumber).toBe('DEMO/006/26')
  })

  it('never moves the counter backwards over a number it has already passed', () => {
    const plan = planSeriesStart({ ...forward, nextValue: 9 }, [1, 2, 3, 4, 5, 6].map((n) => issued(n)), ask(3), at)
    expect(plan.continuesAt).toBe(9)
    expect(plan.clashes.map((one) => one.reissuedAs)).toEqual(['DEMO/009/26', 'DEMO/010/26'])
  })

  it('asks for a whole number, a width it fits in, and a prefix a challan can carry', () => {
    expect(askProblems(ask(0))).toEqual(['The next number is a whole number, 1 or more.'])
    expect(askProblems(ask(1.5))).toEqual(['The next number is a whole number, 1 or more.'])
    expect(askProblems(ask(1234))).toEqual(['1234 needs at least 4 digits.'])
    expect(askProblems(ask(5, { sequenceWidth: 7 }))).toEqual(['The number takes between 1 and 6 digits.'])
    expect(askProblems(ask(5, { prefix: 'demo' }))).toEqual([
      'The prefix is capital letters and digits, with slashes between them.',
    ])
    expect(askProblems(ask(5, { prefix: 'DEMO/' }))).toHaveLength(1)
    expect(askProblems(ask(5, { prefix: 'DEMO/RET' }))).toEqual([])
  })

  it('applies to the two challan series and nothing else', () => {
    expect(isChallanSeries('DEMO_FWD')).toBe(true)
    expect(isChallanSeries('DEMO_RET')).toBe(true)
    expect(isChallanSeries('CASE_REF')).toBe(false)
  })
})
