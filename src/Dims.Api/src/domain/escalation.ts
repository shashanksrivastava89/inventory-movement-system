/**
 * Asking again, and asking somebody else.
 *
 * Two things the walk found sitting still. REQ-2026-00110 had waited **thirty
 * days** on Feargal's decision; the matrix says `escalateAfterHours: 48`, and
 * all that ever did was add the delegate to the *list of people who may act*.
 * Nobody was told. And CASE-2026-0005 was fifty-one days past the statutory
 * wall, chased once, a month ago.
 *
 * A reminder nobody widens is a reminder the recipient learns to ignore, and
 * an escalation with no ladder is a policy with one rung. This is the ladder:
 * who hears about it, on which day, and in what words.
 *
 * ## The two rules it keeps
 *
 * **At most one a day, per thing.** An hourly job that notices an overdue
 * approval twenty-four times a day is a job that gets filtered to a folder.
 *
 * **Each rung adds, never replaces.** The approver still hears on day four;
 * the delegate hears as well. Taking somebody off the list is how an
 * escalation becomes a way of quietly handing a problem to a stranger.
 *
 * Pure (blueprint C-1). The job supplies the dates and does the sending.
 */

import { DAY_MS, utcDayStart } from './clocks'

export type Rung = 'APPROVER' | 'DELEGATE' | 'SALES_ADMIN'

export interface Step {
  /** Everybody who hears about it at this point, in the order they were added. */
  readonly tell: readonly Rung[]
  /** How long it has been waiting, in whole days, for the sentence. */
  readonly days: number
  /** The rung reached, for the audit line and for a test to name. */
  readonly rung: number
}

/**
 * The ladder, in days past the point where it should have been decided.
 *
 * Deliberately slow at the bottom and flat at the top. An approval one day
 * late is somebody's inbox on a Monday; one a fortnight late is a process
 * that has stopped, and there is nobody above Sales Admin to escalate to who
 * would know what to do with it.
 */
export const RUNGS: readonly { readonly afterDays: number; readonly adds: Rung }[] = [
  { afterDays: 0, adds: 'APPROVER' },
  { afterDays: 2, adds: 'DELEGATE' },
  { afterDays: 5, adds: 'SALES_ADMIN' },
]

/**
 * Who to tell about an approval that is past its due date, and whether today
 * is a day to tell them.
 *
 * Null when it is not due yet, or when somebody has already been told today.
 */
export function approvalStep(input: {
  /** When the matrix said it should have been decided by. */
  readonly dueAt: Date
  /** When anybody was last told, or null if nobody ever has been. */
  readonly lastToldAt: Date | null
  readonly now: Date
}): Step | null {
  const late = input.now.getTime() - input.dueAt.getTime()
  if (late < 0) return null

  const told = input.lastToldAt ? utcDayStart(input.lastToldAt) : null
  if (told !== null && told === utcDayStart(input.now)) return null

  const days = Math.floor(late / DAY_MS)
  const reached = RUNGS.filter((rung) => days >= rung.afterDays)
  if (!reached.length) return null

  return { tell: reached.map((rung) => rung.adds), days, rung: reached.length }
}

/**
 * What the reminder says, which changes as it climbs.
 *
 * The first is a nudge, the last names what it is holding up. Neither is
 * rude: the person on the other end has sixty of these a quarter and the one
 * thing that makes them read it is being told something they did not know.
 */
export function approvalReminder(
  step: Step,
  about: { requestRef: string; requestor: string; instrument: string; level?: string | undefined },
): {
  title: string
  body: string
} {
  const waiting = step.days === 0 ? 'today' : step.days === 1 ? 'a day' : `${step.days} days`
  // A FAS cross-check or the desk's check is chased like an approval, with
  // its own words: there is no delegate to hand a review to.
  const asked = about.level === 'REVIEW' ? 'cross-check' : about.level === 'DESK' ? 'desk check' : 'decision'

  if (step.rung === 1) {
    return {
      title: `${about.requestRef} is waiting on you`,
      body: `${about.requestor} asked for ${about.instrument} and it has been with you ${waiting} past the date it should have been decided by.`,
    }
  }
  if (step.rung === 2) {
    return {
      title: `${about.requestRef} has waited ${waiting}`,
      body:
        asked === 'decision'
          ? `${about.requestor} is still waiting on a decision about ${about.instrument}.`
          : `${about.requestor} is still waiting on your ${asked} of ${about.instrument}.`,
    }
  }
  return {
    title: `${about.requestRef} has waited ${waiting} — nobody has decided`,
    body: `${about.requestor} asked for ${about.instrument} and no decision has been made. Sales Admin has been told, because at this point the booking is not going to happen on its own.`,
  }
}
