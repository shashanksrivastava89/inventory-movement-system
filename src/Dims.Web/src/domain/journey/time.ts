/**
 * How long, said once.
 *
 * Five files carried their own copy of a day in milliseconds, and the
 * thresholds that went with them disagreed: the chase board called a case
 * silent after seven days, the ageing screen after ten, and nothing said which
 * was the rule. A duration is arithmetic, not a judgement, and arithmetic
 * belongs in one place where a test can hold it.
 *
 * Two shapes, because there are two questions:
 *
 *   elapsedDays   how long since — floored, never negative. "3 days ago" is
 *                 three whole days, and a stamp in the future is zero rather
 *                 than a negative age nobody can read.
 *   daysBetween   the gap between two dates — rounded, signed. A plan that
 *                 runs from the 28th to the 20th of the next month is 53 days
 *                 whichever end you count from, and a due date already past is
 *                 a negative number on purpose.
 */

/** The only one in the SPA. `one-day-arithmetic` in the guards keeps it that way. */
export const DAY_MS = 86_400_000

type When = string | number | Date | null | undefined

function ms(value: When): number | null {
  if (value === null || value === undefined) return null
  const at = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : new Date(value).getTime()
  return Number.isNaN(at) ? null : at
}

/**
 * Whole days since something happened. Never negative: a date in the future is
 * not an age, and "-1 days ago" is how a clock skew became a screen defect.
 */
export function elapsedDays(from: When, to: When): number | null {
  const a = ms(from)
  const b = ms(to)
  if (a === null || b === null) return null
  return Math.max(0, Math.floor((b - a) / DAY_MS))
}

/**
 * The gap between two dates, signed. Negative means `to` is before `from`.
 *
 * Rounded rather than floored because both ends are usually dates rather than
 * moments, and a daylight hour must not turn a 90-day allowance into 89.
 */
export function daysBetween(from: When, to: When): number | null {
  const a = ms(from)
  const b = ms(to)
  if (a === null || b === null) return null
  return Math.round((b - a) / DAY_MS)
}

/** Midnight UTC of the day a moment falls in. */
export function utcDayStart(at: When): number | null {
  const t = ms(at)
  if (t === null) return null
  const d = new Date(t)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

/**
 * Days between two moments counted by the date rather than by the hour.
 *
 * A due date at 23:00 and a now at 01:00 the next morning are one day apart to
 * a person and 0.08 days apart to a subtraction. Every deadline in DIMS is a
 * date, so every deadline is counted this way.
 */
export function calendarDaysBetween(from: When, to: When): number | null {
  const a = utcDayStart(from)
  const b = utcDayStart(to)
  if (a === null || b === null) return null
  return Math.round((b - a) / DAY_MS)
}

/** Days from now until a date. Negative once it is past. */
export function daysUntil(at: When, now: When): number | null {
  return daysBetween(now, at)
}

/** "today", "yesterday", "3 days" — a duration that reads after a person. */
export function howLong(at: When, now: When): string {
  const n = elapsedDays(at, now)
  if (n === null) return ''
  if (n === 0) return 'today'
  if (n === 1) return 'yesterday'
  return `${n} days`
}

/**
 * The numbers the product judges by, in one place so that two screens cannot
 * call the same case late and not late.
 *
 * `statutoryUrgent` was 10 on the ageing screen and 20 on the chase board; 20
 * is the one kept, because twenty days is how long a return actually takes to
 * arrange once somebody starts.
 */
export const THRESHOLDS = {
  /** Days left on the 180 before a case is worth mentioning. */
  statutoryWarn: 30,
  /** Days left before it is worth interrupting somebody. */
  statutoryUrgent: 20,
  /** Days before a promised return date that the promise is worth chasing. */
  promiseWarn: 7,
  /** Days without any event before a case counts as silent. */
  silent: 7,
  /** Days a request may sit with the desk before it is stuck rather than new. */
  deskStale: 7,
} as const

/**
 * How long a box is in a truck, by how it travels.
 *
 * Used to tell "it has not arrived yet" from "it should have arrived" — the
 * difference between a quiet row and a question. These are the carrier's own
 * service promises for Chennai to anywhere in India, rounded up; DIMS has no
 * tracking feed, so the alternative to an estimate is asking the requestor to
 * confirm an arrival two minutes after the box left.
 */
export const TRANSIT_DAYS: Readonly<Record<string, number>> = {
  AIR: 2,
  ROAD: 5,
}

export const TRANSIT_DAYS_UNKNOWN = 4

/** When a box that left on `dispatchedAt` is expected, and whether it is late. */
export function arrivalExpected(
  leg: { readonly dispatchedAt: string | null; readonly dispatchMode?: string | null },
  now: When,
): { readonly due: Date; readonly overdue: boolean } | null {
  const left = ms(leg.dispatchedAt)
  if (left === null) return null
  const allowed = TRANSIT_DAYS[leg.dispatchMode ?? ''] ?? TRANSIT_DAYS_UNKNOWN
  const due = new Date(left + allowed * DAY_MS)
  const at = ms(now) ?? Date.now()
  return { due, overdue: at > due.getTime() }
}
