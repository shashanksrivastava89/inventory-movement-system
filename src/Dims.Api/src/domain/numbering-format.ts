/**
 * Statutory number formatting and period keys — blueprint section 6.2.
 *
 * Two live series, both plainly sequential:
 *   DEMO_FWD  DEMO/{seq:3}/{YY}  any destination that is not the origin warehouse
 *   DEMO_RET  RET/{seq:3}/{YY}   any destination that is the origin warehouse
 *
 * Plus REQ_REF, an internal non-statutory draft reference.
 *
 * The reset rule was the one live gap in v0.2 (Q-FIN-15). It is configuration
 * here — resetPolicy on the series row — so answering it is a data change, not
 * a release. Financial year is the default because that is what Indian
 * statutory document series conventionally follow.
 */

export type ResetPolicy = 'FINANCIAL_YEAR' | 'CALENDAR_YEAR' | 'NEVER'

/**
 * The Indian financial year runs 1 April to 31 March, so anything from
 * January to March belongs to the year that started the previous April.
 */
export function financialYearStart(at: Date): number {
  const year = at.getUTCFullYear()
  return at.getUTCMonth() >= 3 ? year : year - 1
}

/**
 * The bucket a number belongs to. Two numbers with the same series code and
 * the same period key share a counter; different period keys do not.
 */
export function periodKeyFor(policy: ResetPolicy, at: Date): string {
  switch (policy) {
    case 'FINANCIAL_YEAR': {
      const start = financialYearStart(at)
      return `FY${String(start).slice(-2)}${String(start + 1).slice(-2)}`
    }
    case 'CALENDAR_YEAR':
      return `CY${at.getUTCFullYear()}`
    case 'NEVER':
      return 'ALL'
  }
}

/** The two-digit year that appears in the number itself. */
export function yearSuffixFor(policy: ResetPolicy, at: Date): string {
  const year = policy === 'FINANCIAL_YEAR' ? financialYearStart(at) : at.getUTCFullYear()
  return String(year).slice(-2)
}

export interface SeriesFormat {
  readonly prefix: string
  readonly sequenceWidth: number
  readonly suffixPattern: string | null
  readonly resetPolicy: ResetPolicy
}

/**
 * Renders a number. Kept pure and separate from allocation so the format can
 * be asserted in a test without touching a counter.
 */
export function formatNumber(format: SeriesFormat, sequenceValue: number, at: Date): string {
  const sequence = String(sequenceValue).padStart(format.sequenceWidth, '0')
  const suffix = suffixFor(format, at)
  return [format.prefix, sequence, ...(suffix ? [suffix] : [])].join('/')
}

/** The year the number ends with, or null for a series that carries none. */
export function suffixFor(format: SeriesFormat, at: Date): string | null {
  if (format.suffixPattern === 'YY') return yearSuffixFor(format.resetPolicy, at)
  if (format.suffixPattern === 'YYYY') {
    return String(format.resetPolicy === 'FINANCIAL_YEAR' ? financialYearStart(at) : at.getUTCFullYear())
  }
  return null
}

/** REQ-2026-00184. Non-statutory, so it is allocated at request creation. */
export function formatRequestRef(sequenceValue: number, at: Date): string {
  return `REQ-${at.getUTCFullYear()}-${String(sequenceValue).padStart(5, '0')}`
}

/** CASE-2026-0184. Human-readable case key, allocated when the case opens. */
export function formatCaseRef(sequenceValue: number, at: Date): string {
  return `CASE-${at.getUTCFullYear()}-${String(sequenceValue).padStart(4, '0')}`
}

/**
 * A gap in a statutory series is a finding, so it has to be detectable by a
 * single query. Given the allocations for one series and period in sequence
 * order, this returns the missing values.
 */
export function findSequenceGaps(sequenceValues: readonly number[]): number[] {
  if (sequenceValues.length === 0) return []
  const sorted = [...sequenceValues].sort((a, b) => a - b)
  const gaps: number[] = []
  const first = sorted[0]!
  const last = sorted[sorted.length - 1]!
  const present = new Set(sorted)
  for (let v = first; v <= last; v++) if (!present.has(v)) gaps.push(v)
  return gaps
}
