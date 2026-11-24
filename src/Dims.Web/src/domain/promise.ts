/**
 * The return promise: the day it is owed back, and which of two dates said so.
 *
 * Out of `today.ts` (28-Sep-2026) so the journey's words (`stage.ts`) can read
 * it without importing the desk's list, which reads them. `today.ts` still
 * exports it, so nothing that imported it from there moved.
 */

import type { CaseLegRow } from '../api/client'
import { calendarDaysBetween } from './journey/time'

/**
 * The date somebody promised it back, and how that promise is doing.
 *
 * Two different clocks go wrong here and only one of them was watched. The
 * 180-day GST limit is the statutory wall, and the desk was already told when
 * a case neared it. The return promise is the date this booking said it would
 * be finished -- the purpose's own allowance, counted from installation --
 * and it comes due weeks earlier. Missing it is the ordinary way a demo
 * drifts, and until now nothing said so.
 */
/** Which of the two dates a promise came from. */
export type PromiseKind = 'planned' | 'allowance'

/** What a promise needs off the case: the date the requestor gave. */
export interface PromiseSource {
  readonly plannedReturnDate: string | null
}

export interface Promise_ {
  readonly dueDate: string
  readonly daysLeft: number
  readonly overdue: boolean
  readonly kind: PromiseKind
  /** The other date, where there is one and it says something different. */
  readonly otherDate?: string | undefined
  readonly otherKind?: PromiseKind | undefined
}

/** What to call it: two different conversations with two different people. */
export function promiseWords(promise: Promise_): { what: string; whose: string } {
  return promise.kind === 'planned'
    ? { what: 'the date you gave', whose: 'what the customer was told' }
    : { what: 'the demo allowance', whose: 'what the purpose allows' }
}

/** Whole days between two instants, by date rather than by the hour. */
const daysUntil = (due: Date, now: Date): number => calendarDaysBetween(now, due) ?? 0

/**
 * The date it is owed back, and which of the two said so.
 *
 * There are two and only one of them was watched. `legDueDate` is the
 * category's allowance counted from the installation; `plannedReturnDate` is
 * the day the requestor typed into the wizard and told the customer. This read
 * only the first — which does not exist until the engineer has been, so a unit
 * out since September against a plan of "back by 20 November" and never
 * installed had no promise at all, and nothing said a word until the statutory
 * clock came within thirty days.
 *
 * The earlier of the two binds, because that is the first day somebody has to
 * explain. The rule is `domain/promise.ts` on the API, and `today.test.ts`
 * reads that file to check these two still agree.
 */
export function promiseOf(leg: CaseLegRow, one: PromiseSource | null, now: Date): Promise_ | null {
  // A plan for a booking that has not shipped is a plan slipping, which is the
  // review queue's business and not a broken promise.
  if (!leg.dispatchedAt) return null
  // It is only a promise while the instrument is still out. Once it is on its
  // way home the date has done its job.
  if (leg.grnRecordedAt || leg.releasedAt || leg.direction === 'RETURN') return null

  const said: { date: string; kind: PromiseKind }[] = []
  if (one?.plannedReturnDate) said.push({ date: one.plannedReturnDate, kind: 'planned' })
  if (leg.legDueDate) said.push({ date: leg.legDueDate, kind: 'allowance' })
  if (!said.length) return null

  said.sort((a, b) => a.date.localeCompare(b.date))
  const binding = said[0]!
  const other = said.find((entry) => entry.date !== binding.date) ?? null
  const daysLeft = daysUntil(new Date(binding.date), now)
  return {
    dueDate: binding.date,
    daysLeft,
    overdue: daysLeft < 0,
    kind: binding.kind,
    ...(other ? { otherDate: other.date, otherKind: other.kind } : {}),
  }
}

/** How close to the promise counts as needing a person. */
export const PROMISE_WARNING_DAYS = 7
