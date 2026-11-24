/**
 * The reminder schedule (28-Sep-2026, the canvas after Jorja's 25-Sep review).
 *
 * "People forget", and a system that waits for them to remember is a system
 * that finds out a demo ran over when Finance asks. So DIMS asks, few times and
 * each time one thing:
 *
 *   Shipped             at dispatch, to the requester -- nothing to do
 *   Has it arrived?     two days after it was expected, if nobody has said
 *   Is it installed?    three days after delivery, for a unit that installs
 *   Due back            fifteen days before, seven days before and on the day,
 *                       to the requester and Sales Admin
 *   Overdue             weekly after that, the requester's manager copied
 *                       from fourteen days over
 *   Pickup scheduled    when the trip home is booked, to the holder
 *   Not received yet    seven days after it left for home, to Sales Admin
 *
 * Each milestone is sent once, keyed on its own day (`NotificationLog`), and
 * only while it is the latest one: a job that starts on a world already weeks
 * in does not send a month of reminders at once -- a milestone older than its
 * cadence is left unsaid. The app's `domain/told.ts` lays the same schedule out
 * for a case, and `told.test.ts` holds the two together.
 *
 * Pure (C-1): facts in, what is due out.
 */

export type ReminderRule =
  | 'SHIPPED'
  | 'HAS_IT_ARRIVED'
  | 'IS_IT_INSTALLED'
  | 'DUE_BACK_15'
  | 'DUE_BACK_7'
  | 'DUE_BACK_0'
  | 'OVERDUE'
  | 'PICKUP_SCHEDULED'
  | 'NOT_RECEIVED_YET'

/** The offsets, in days. The app's `REMINDER_DAYS` says the same numbers. */
export const REMINDER_DAYS = {
  arrivedAfterExpected: 2,
  installedAfterDelivery: 3,
  dueBackFirst: 15,
  dueBackSecond: 7,
  overdueEvery: 7,
  managerAfter: 14,
  notReceivedAfter: 7,
} as const

/** How long a box is in a truck: the app's `TRANSIT_DAYS`, for "expected around". */
export const TRANSIT_DAYS: Readonly<Record<string, number>> = { AIR: 2, ROAD: 5 }
export const TRANSIT_DAYS_UNKNOWN = 4

const DAY = 86_400_000

/** The statuses a demo runs in, where "due back" and "overdue" mean anything. */
const AT_THE_CUSTOMER: readonly string[] = ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE']

export interface ReminderLeg {
  readonly id: string
  readonly direction: 'FORWARD' | 'RETURN'
  readonly status: string
  readonly dispatchedAt: Date | null
  readonly dispatchMode: string | null
  readonly deliveredAt: Date | null
  readonly installedAt: Date | null
  readonly releasedAt: Date | null
  readonly legDueDate: Date | null
  readonly pickupBookedAt: Date | null
  readonly grnRecordedAt: Date | null
}

export interface ReminderCase {
  readonly caseId: string
  readonly open: boolean
  /** Whether the unit installs: null is "yes" (a clock that starts late is a promise kept). */
  readonly requiresInstallation: boolean | null
  /** The date the requester gave, until more time is granted (`effectivePlan`). */
  readonly plannedReturnDate: Date | null
  readonly legs: readonly ReminderLeg[]
}

export interface DueReminder {
  readonly rule: ReminderRule
  readonly legId: string
  /** The milestone's own day: the key it is sent once under. */
  readonly scheduledFor: Date
  /** The day it is about: when it is expected, when it is due back. */
  readonly about: Date | null
  /** Days over the due date, for an overdue one. */
  readonly daysOver?: number | undefined
  /** Copy the requester's manager: fourteen days or more over. */
  readonly copyManager?: boolean | undefined
}

const dayStart = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
const plus = (at: Date, days: number) => new Date(dayStart(at).getTime() + days * DAY)
const daysBetween = (from: Date, to: Date) => Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / DAY)

/** When a box that left on `dispatchedAt` is expected. */
export function expectedArrival(leg: Pick<ReminderLeg, 'dispatchedAt' | 'dispatchMode'>): Date | null {
  if (!leg.dispatchedAt) return null
  return plus(leg.dispatchedAt, TRANSIT_DAYS[leg.dispatchMode ?? ''] ?? TRANSIT_DAYS_UNKNOWN)
}

/** The day it is owed back: the earlier of the date given and the allowance. */
export function owedBack(one: Pick<ReminderCase, 'plannedReturnDate'>, leg: Pick<ReminderLeg, 'legDueDate'>): Date | null {
  const dates = [one.plannedReturnDate, leg.legDueDate].filter((date): date is Date => !!date)
  if (!dates.length) return null
  return dates.reduce((earliest, date) => (date < earliest ? date : earliest))
}

/**
 * The milestones due now for one case, each the latest of its kind and no
 * older than its cadence. Whether it has already gone is the caller's to ask.
 */
export function dueReminders(one: ReminderCase, now: Date): DueReminder[] {
  if (!one.open) return []
  const out: DueReminder[] = []
  const today = dayStart(now)
  /** Due, and not so old that a newer milestone has taken over. */
  const fresh = (at: Date, window: number) => at.getTime() <= now.getTime() && daysBetween(at, today) < window

  // The live trip out, and the live trip home.
  const newestFirst = [...one.legs].reverse()
  const forward = newestFirst.find((leg) => leg.direction === 'FORWARD' && leg.status !== 'CANCELLED' && !!leg.dispatchedAt)
  const back = newestFirst.find((leg) => leg.direction === 'RETURN' && leg.status !== 'CANCELLED')

  if (forward && !back) {
    if (forward.status === 'DISPATCHED' && forward.dispatchedAt && fresh(forward.dispatchedAt, 2)) {
      out.push({ rule: 'SHIPPED', legId: forward.id, scheduledFor: dayStart(forward.dispatchedAt), about: expectedArrival(forward) })
    }
    const expected = expectedArrival(forward)
    if (forward.status === 'DISPATCHED' && !forward.deliveredAt && expected) {
      const at = plus(expected, REMINDER_DAYS.arrivedAfterExpected)
      if (fresh(at, 7)) out.push({ rule: 'HAS_IT_ARRIVED', legId: forward.id, scheduledFor: at, about: expected })
    }
    if (
      AT_THE_CUSTOMER.includes(forward.status) &&
      forward.deliveredAt &&
      !forward.installedAt &&
      one.requiresInstallation !== false
    ) {
      const at = plus(forward.deliveredAt, REMINDER_DAYS.installedAfterDelivery)
      if (fresh(at, 7)) out.push({ rule: 'IS_IT_INSTALLED', legId: forward.id, scheduledFor: at, about: forward.deliveredAt })
    }

    const due = AT_THE_CUSTOMER.includes(forward.status) && !forward.releasedAt ? owedBack(one, forward) : null
    if (due) {
      const left = daysBetween(today, due)
      if (left < 0) {
        const over = -left
        const weeks = Math.floor(over / REMINDER_DAYS.overdueEvery)
        if (weeks >= 1) {
          out.push({
            rule: 'OVERDUE',
            legId: forward.id,
            scheduledFor: plus(due, weeks * REMINDER_DAYS.overdueEvery),
            about: dayStart(due),
            daysOver: over,
            copyManager: over >= REMINDER_DAYS.managerAfter,
          })
        }
      } else if (left === 0) {
        out.push({ rule: 'DUE_BACK_0', legId: forward.id, scheduledFor: dayStart(due), about: dayStart(due) })
      } else if (left <= REMINDER_DAYS.dueBackSecond) {
        out.push({ rule: 'DUE_BACK_7', legId: forward.id, scheduledFor: plus(due, -REMINDER_DAYS.dueBackSecond), about: dayStart(due) })
      } else if (left <= REMINDER_DAYS.dueBackFirst) {
        out.push({ rule: 'DUE_BACK_15', legId: forward.id, scheduledFor: plus(due, -REMINDER_DAYS.dueBackFirst), about: dayStart(due) })
      }
    }
  }

  if (back) {
    if (back.status === 'PICKUP_BOOKED' && back.pickupBookedAt && fresh(back.pickupBookedAt, 3)) {
      out.push({ rule: 'PICKUP_SCHEDULED', legId: back.id, scheduledFor: dayStart(back.pickupBookedAt), about: null })
    }
    if (back.status === 'RETURN_IN_TRANSIT' && back.dispatchedAt) {
      const at = plus(back.dispatchedAt, REMINDER_DAYS.notReceivedAfter)
      if (fresh(at, 7)) out.push({ rule: 'NOT_RECEIVED_YET', legId: back.id, scheduledFor: at, about: back.dispatchedAt })
    }
  }

  return out
}

/** Who each reminder goes to: the requester, the desk, or both. */
export function audienceOf(rule: ReminderRule): ('REQUESTOR' | 'SALES_ADMIN')[] {
  switch (rule) {
    case 'DUE_BACK_15':
    case 'DUE_BACK_7':
    case 'DUE_BACK_0':
    case 'OVERDUE':
      return ['REQUESTOR', 'SALES_ADMIN']
    case 'NOT_RECEIVED_YET':
      return ['SALES_ADMIN']
    default:
      return ['REQUESTOR']
  }
}

/** The code a reminder is logged under, so a case can say what its requester was told. */
export function logCodeOf(rule: ReminderRule): string {
  return `REMINDER_${rule}`
}
