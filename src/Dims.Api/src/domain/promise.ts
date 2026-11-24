/**
 * The date somebody said it would come back, and whether that day has gone.
 *
 * There are two of these and only one of them was ever tracked.
 *
 * **The plan** is `DemoRequest.expectedReturnDate`: the day the requestor typed
 * into the wizard, before anything shipped. It is what they told the customer.
 * It was captured, stored, and read by nobody — the projection's own comment
 * said as much ("read by nobody downstream as anything but what somebody
 * hoped for").
 *
 * **The allowance** is `MovementLeg.legDueDate`: the category's days counted
 * from the installation. It is a business rule, it does not exist until the
 * engineer has been, and it is the only one the chase board, the ageing report
 * and the Running late pile have ever measured.
 *
 * Between them is a hole you could drive a truck through. A unit dispatched in
 * September against a plan of "back by 20 November", never installed, has no
 * allowance date at all: `legDueDate` is null, every overdue rule reads null,
 * and nothing says a word until the *statutory* clock comes within thirty days
 * — which can be a hundred and fifty days later. And once it is installed the
 * allowance quietly replaces the plan, so a promise of 20 November becomes
 * 19 December and the customer who was told November hears nothing.
 *
 * So: a case is measured against **the earlier of the two**, because that is
 * the first day somebody has to explain. Both are kept and named, because
 * "you said November" and "the category allows ninety days" are different
 * conversations with different people.
 *
 * Pure (blueprint C-1). Days in, days out; the caller supplies `now`.
 */

import { DAY_MS, utcDayStart } from './clocks'

/** Which of the two dates a promise came from. */
export type PromiseKind = 'planned' | 'allowance'

export interface PromiseFacts {
  /** What the requestor typed at booking. Null on a leg with no booking. */
  readonly plannedReturnDate: Date | null
  /** The category's allowance from the installation. Null until installed. */
  readonly legDueDate: Date | null
  /** No promise binds before the instrument has left Chennai. */
  readonly dispatchedAt: Date | null
  /** Any of these ends it: the promise has done its job. */
  readonly releasedAt: Date | null
  readonly grnRecordedAt: Date | null
  readonly direction: 'FORWARD' | 'RETURN'
}

export interface ReturnPromise {
  readonly dueDate: Date
  readonly kind: PromiseKind
  /** Negative once the day has gone. Whole days, midnight to midnight. */
  readonly daysLeft: number
  readonly overdue: boolean
  /** The other date, when there is one and it says something different. */
  readonly otherDate: Date | null
  readonly otherKind: PromiseKind | null
}

/**
 * Whole days from one midnight to another.
 *
 * Midnights rather than instants, because a promise is a date: something due
 * today is not overdue at nine in the morning, and something due yesterday is
 * a day late however late in the evening you ask.
 */
function daysBetweenDays(from: Date, to: Date): number {
  return Math.round((utcDayStart(to) - utcDayStart(from)) / DAY_MS)
}

/**
 * The promise a case is measured against, or null when none binds.
 *
 * Null before dispatch — a plan for a booking that has not shipped is a plan
 * slipping, which is the review queue's problem and not a broken promise —
 * and null once the instrument is released, received or on its way home.
 */
export function returnPromise(facts: PromiseFacts, now: Date): ReturnPromise | null {
  if (!facts.dispatchedAt) return null
  if (facts.direction === 'RETURN' || facts.releasedAt || facts.grnRecordedAt) return null

  const candidates: { date: Date; kind: PromiseKind }[] = []
  if (facts.plannedReturnDate) candidates.push({ date: facts.plannedReturnDate, kind: 'planned' })
  if (facts.legDueDate) candidates.push({ date: facts.legDueDate, kind: 'allowance' })
  if (!candidates.length) return null

  candidates.sort((a, b) => a.date.getTime() - b.date.getTime())
  const binding = candidates[0]!
  const other = candidates.find((one) => one.date.getTime() !== binding.date.getTime()) ?? null

  const daysLeft = daysBetweenDays(now, binding.date)
  return {
    dueDate: binding.date,
    kind: binding.kind,
    daysLeft,
    overdue: daysLeft < 0,
    otherDate: other?.date ?? null,
    otherKind: other?.kind ?? null,
  }
}

/**
 * The plan a case is measured against, once an extension may have moved it.
 *
 * A granted extension is the person the matrix names saying the demo may run
 * longer, so the booking's own date stops binding — otherwise the morning
 * after it was granted the case would read "twelve days past the promised
 * return". What binds instead is the allowance the grant lengthened, on its
 * own, so the screen names it as the allowance rather than as "the date you
 * gave". Only where no allowance was ever written — a unit counted from
 * delivery because nobody installed it — does the date granted stand in.
 *
 * The booking's own date is never rewritten; this is what the projections
 * hand to `returnPromise` in its place.
 */
export function effectivePlan(booked: Date | null, extendedTo: Date | null, legDueDate: Date | null): Date | null {
  if (!extendedTo) return booked
  return legDueDate ? null : extendedTo
}

/**
 * What to call it on screen.
 *
 * "Past the return date" is true of both and says nothing about who to ring.
 * A broken plan is a conversation with the customer the requestor made it to;
 * a broken allowance is a conversation with the business.
 */
export function promiseWords(promise: ReturnPromise): { what: string; whose: string } {
  return promise.kind === 'planned'
    ? { what: 'the date the requestor gave', whose: 'what the customer was told' }
    : { what: 'the demo allowance', whose: 'what the purpose allows' }
}
