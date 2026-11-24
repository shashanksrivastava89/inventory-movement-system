/**
 * The window the requestor is planning for.
 *
 * Two dates asked at booking: when the demo is meant to happen, and when they
 * expect to be finished with it. Neither binds anything — the dates that bind
 * are stamped from what actually happened, at dispatch, at installation and at
 * GRN — but a plan that is already impossible is worth refusing while somebody
 * can still move a date.
 *
 * One rule, and it is the same allowance the return-by promise is computed from
 * later: the gap between the two cannot exceed what the category allows. Asking
 * for a 90-day window under a purpose that allows 45 is not a request anyone can
 * approve, and finding that out at the approval step wastes two people's day.
 *
 * Pure, so the rule is one function rather than a copy on each side of the wire.
 */

export interface DemoWindow {
  /** When the demo is meant to happen. */
  readonly demoDate: Date | null
  /** When the requestor expects to be finished with it. */
  readonly expectedReturnDate: Date | null
}

export interface WindowProblem {
  readonly code: 'DEMO_DATE_IN_THE_PAST' | 'RETURN_BEFORE_DEMO' | 'WINDOW_LONGER_THAN_ALLOWED'
  readonly message: string
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Midnight, so a comparison is about days rather than hours. */
function atMidnight(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/** Whole days from one to the other, both read as calendar days. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((atMidnight(to) - atMidnight(from)) / DAY_MS)
}

/**
 * What is wrong with the planned window, if anything.
 *
 * Returns every problem rather than the first, because a form that reveals one
 * fault per submission is a form people submit four times. Absent dates are not
 * a problem here: whether they are required is the form's business, and a draft
 * is allowed to be incomplete.
 */
export function demoWindowProblems(
  window: DemoWindow,
  categoryDays: number | null,
  today: Date,
): readonly WindowProblem[] {
  const problems: WindowProblem[] = []
  const { demoDate, expectedReturnDate } = window

  if (demoDate && daysBetween(today, demoDate) < 0) {
    problems.push({
      code: 'DEMO_DATE_IN_THE_PAST',
      message: 'The demo date is in the past. This is a plan for a booking that has not happened yet.',
    })
  }

  if (expectedReturnDate && demoDate && daysBetween(demoDate, expectedReturnDate) < 0) {
    problems.push({
      code: 'RETURN_BEFORE_DEMO',
      message: 'The expected return is before the demo. It cannot come back before it goes.',
    })
  }

  if (expectedReturnDate && demoDate && categoryDays !== null) {
    const wanted = daysBetween(demoDate, expectedReturnDate)
    if (wanted > categoryDays) {
      problems.push({
        code: 'WINDOW_LONGER_THAN_ALLOWED',
        message: `That is ${wanted} days with the instrument, and this purpose allows ${categoryDays}. Move the return date in, or raise it under a purpose that allows longer.`,
      })
    }
  }

  return problems
}
