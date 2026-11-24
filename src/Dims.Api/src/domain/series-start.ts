/**
 * Starting a challan series where the paper process stopped.
 *
 * The notes from UAT: the Forward and Return series should continue from the
 * paper's current number, set in the app, with the conflicts said out loud and
 * a way to reset the numbers DIMS issued that conflict. The paper's format may
 * differ too — `DEMO/RET/0103/26` — so the prefix and the width are part of it.
 *
 * Starting at S says the paper process has used every number below S this
 * year. So a number DIMS issued below S now names two challans — one on paper,
 * one in DIMS — and that is the clash. It is voided, kept in the register with
 * who and when, and its movement is given a new number from S; a cancelled
 * movement's number is voided with nothing to reissue. The counter continues
 * from S — or past anything the register already holds at S or above, which
 * clashes with nothing. A voided number is below the counter, so it is never
 * issued again and no paper stored under it can be written over.
 *
 * Pure (C-1): the series and what it issued go in, the plan comes out.
 */

import { formatNumber, periodKeyFor, type ResetPolicy, type SeriesFormat } from './numbering-format'

export interface SeriesNow {
  readonly seriesCode: string
  readonly prefix: string
  readonly sequenceWidth: number
  readonly suffixPattern: string | null
  readonly resetPolicy: ResetPolicy
  /** Where the counter stands this period: 1 in a year nothing has been drawn in. */
  readonly nextValue: number
}

/** A number this series issued this period. */
export interface IssuedNumber {
  readonly id: string
  readonly sequenceValue: number
  readonly formattedNumber: string
  readonly status: 'USED' | 'CANCELLED' | 'VOIDED'
  readonly leg: {
    readonly id: string
    readonly status: string
    readonly caseRef: string
    readonly dispatched: boolean
    /** An e-way bill drawn on the portal names the challan it was drawn against. */
    readonly ewayBillRecorded: boolean
  } | null
}

export interface StartAsk {
  readonly startValue: number
  readonly prefix: string
  readonly sequenceWidth: number
}

export interface Clash {
  readonly allocationId: string
  readonly formattedNumber: string
  readonly legId: string | null
  readonly caseRef: string | null
  /** The number its movement is given instead, or null where there is nothing to reissue. */
  readonly reissuedAs: string | null
  /** What happens to it, in a sentence. */
  readonly note: string
}

export interface StartPlan {
  readonly periodKey: string
  /** What is wrong with the ask itself; the start is refused while any remain. */
  readonly problems: readonly string[]
  readonly clashes: readonly Clash[]
  /** Where the counter is set: the start, or past anything DIMS issued at or above it. */
  readonly continuesAt: number
  /** The number the next new challan will carry once the clashes are reissued. */
  readonly nextNumber: string
  /** Where the counter stands once the start is applied and the clashes reissued. */
  readonly nextValue: number
}

/** Prefixes a challan can carry: upper-case letters, digits, and slashes between them. */
const PREFIX = /^[A-Z0-9]+(?:\/[A-Z0-9]+)*$/

/** A movement that ended without going anywhere has nothing to carry a new number. */
const ENDED = new Set(['CANCELLED', 'REJECTED'])

/** The two series a business keeps on paper, and the only two a start applies to. */
export const CHALLAN_SERIES = ['DEMO_FWD', 'DEMO_RET'] as const
export type ChallanSeriesCode = (typeof CHALLAN_SERIES)[number]

export function isChallanSeries(code: string): code is ChallanSeriesCode {
  return (CHALLAN_SERIES as readonly string[]).includes(code)
}

export function askProblems(ask: StartAsk): string[] {
  const problems: string[] = []
  if (!Number.isInteger(ask.startValue) || ask.startValue < 1) problems.push('The next number is a whole number, 1 or more.')
  if (!Number.isInteger(ask.sequenceWidth) || ask.sequenceWidth < 1 || ask.sequenceWidth > 6) {
    problems.push('The number takes between 1 and 6 digits.')
  } else if (Number.isInteger(ask.startValue) && String(ask.startValue).length > ask.sequenceWidth) {
    problems.push(`${ask.startValue} needs at least ${String(ask.startValue).length} digits.`)
  }
  if (!PREFIX.test(ask.prefix)) problems.push('The prefix is capital letters and digits, with slashes between them.')
  return problems
}

export function planSeriesStart(series: SeriesNow, issued: readonly IssuedNumber[], ask: StartAsk, at: Date): StartPlan {
  const periodKey = periodKeyFor(series.resetPolicy, at)
  const format: SeriesFormat = {
    prefix: ask.prefix,
    sequenceWidth: ask.sequenceWidth,
    suffixPattern: series.suffixPattern,
    resetPolicy: series.resetPolicy,
  }
  const problems = askProblems(ask)

  const live = issued.filter((one) => one.status !== 'VOIDED')
  const below = live.filter((one) => one.sequenceValue < ask.startValue).sort((a, b) => a.sequenceValue - b.sequenceValue)
  /*
   * Every value at or above the start keeps its slot, a voided one included:
   * the register holds each value once a year, so the counter goes past them
   * all rather than meeting one of them later. And it never goes backwards: a
   * number the counter has passed has been drawn, whatever became of its row.
   */
  const taken = issued.filter((one) => one.sequenceValue >= ask.startValue)
  const continuesAt = Math.max(ask.startValue, series.nextValue, ...taken.map((one) => one.sequenceValue + 1))
  let counter = continuesAt

  const clashes = below.map((one): Clash => {
    const leg = one.leg && !ENDED.has(one.leg.status) ? one.leg : null
    if (!leg) {
      return {
        allocationId: one.id,
        formattedNumber: one.formattedNumber,
        legId: one.leg?.id ?? null,
        caseRef: one.leg?.caseRef ?? null,
        reissuedAs: null,
        note: one.leg
          ? 'Voided. Its movement was cancelled, so there is nothing to reissue.'
          : 'Voided. No movement carries it.',
      }
    }
    const reissuedAs = formatNumber(format, counter, at)
    counter += 1
    return {
      allocationId: one.id,
      formattedNumber: one.formattedNumber,
      legId: leg.id,
      caseRef: leg.caseRef,
      reissuedAs,
      note: leg.dispatched
        ? `Reissued as ${reissuedAs}. The paper that travelled with it keeps the old number.`
        : leg.ewayBillRecorded
          ? `Reissued as ${reissuedAs}. Its e-way bill names the old number, so it needs redoing.`
          : `Reissued as ${reissuedAs}.`,
    }
  })

  return { periodKey, problems, clashes, continuesAt, nextNumber: formatNumber(format, counter, at), nextValue: counter }
}
