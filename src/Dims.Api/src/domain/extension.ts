/**
 * Asking for more time on a demo that has run past its allowance.
 *
 * The matrix's last column — "If Extension Needed, beyond TAT of Individual
 * Category" — comes into play only once the category's allowance has been
 * crossed. Crossing it extends nothing by itself: somebody asks, with a date
 * and a reason, and the person the matrix names decides. An extension nobody
 * decides is chased, never granted by default.
 *
 * ## How far it can go
 *
 * Two walls stand at the end of every demo, and the earlier one wins:
 *
 *   the auto-return    DIMS raises the return by itself this many days before
 *                      the 180-day statutory limit (`AUTO_RETURN_LEAD_DAYS`,
 *                      10) — an extension past that day would promise days
 *                      the system then takes back
 *   the return buffer  the margin a return-by date always keeps from the wall
 *                      so the truck home has time (`RETURN_BUFFER_DAYS`, 5)
 *
 * ## Days, not a date
 *
 * The date somebody asks for is turned into a number of days on top of the
 * allowance, and the days are what is kept. The demo clock can restart — an
 * installation recorded late moves its start — and a granted date would then
 * be a promise measured from a day that no longer applies. Days travel with
 * the clock.
 *
 * Pure (C-1).
 */

import { addDays, daysBetween, utcDayStart } from './clocks'
import { dayLabel as onDate } from './dates'

/** Where a demo is running, and so where there is something to extend. */
export const EXTENDABLE_STATUSES: readonly string[] = ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE']

const NOT_STARTED: readonly string[] = [
  'DRAFT',
  'SUBMITTED',
  'AWAITING_STOCK',
  'VALIDATED',
  'PENDING_APPROVAL',
  'APPROVED',
  'CHALLAN_GENERATED',
  'SIGNED',
  'PICKUP_BOOKED',
  'DISPATCHED',
]

/** The last day an extension may run to, or null where the case has no clock yet. */
export function extensionCap(
  statutoryDueDate: Date | null,
  autoReturnLeadDays: number,
  returnBufferDays: number,
): Date | null {
  if (!statutoryDueDate) return null
  return addDays(new Date(utcDayStart(statutoryDueDate)), -Math.max(autoReturnLeadDays, returnBufferDays))
}

export interface ExtensionAskFacts {
  readonly legStatus: string
  /** From `legClock`, live — the hourly job that marks a leg overdue lags. */
  readonly clock: {
    readonly started: boolean
    readonly overdue: boolean
    readonly dueDate: Date | null
    /** Days left on the allowance, where it has one: the ask opens inside the window. */
    readonly remainingDays?: number | null | undefined
  }
  readonly statutoryDueDate: Date | null
  readonly autoReturnLeadDays: number
  readonly returnBufferDays: number
  readonly waitingExtension: boolean
}

/**
 * How many days before the allowance ends more time may be asked for (28-Sep).
 *
 * The first "Due back" mail goes fifteen days out with "Request more time" on
 * it, and an ask that could only be made once the demo was already overdue
 * was an ask made too late for anybody to plan the pickup around.
 */
export const ASK_WINDOW_DAYS = 15

export type ExtensionAsk =
  | { readonly may: true; readonly runsTo: Date; readonly latest: Date }
  | { readonly may: false; readonly why: string }

/**
 * Whether an extension may be asked for now, and if not, why not.
 *
 * Always an answer, never an absence: the button stays on the screen with the
 * sentence beside it, so somebody wondering whether their overrun demo can be
 * extended is told, rather than left to find the button missing.
 */
export function mayAskForExtension(facts: ExtensionAskFacts): ExtensionAsk {
  if (NOT_STARTED.includes(facts.legStatus)) {
    return { may: false, why: 'The demo has not started yet, so there is nothing to extend.' }
  }
  if (!EXTENDABLE_STATUSES.includes(facts.legStatus)) {
    return { may: false, why: 'This demo has ended, so there is nothing to extend.' }
  }
  if (!facts.clock.started || !facts.clock.dueDate) {
    return { may: false, why: 'The demo clock has not started yet, so there is nothing to extend.' }
  }
  const left = facts.clock.remainingDays
  const inWindow = left !== undefined && left !== null && left <= ASK_WINDOW_DAYS
  if (!facts.clock.overdue && !inWindow) {
    const opens = new Date(facts.clock.dueDate.getTime() - ASK_WINDOW_DAYS * 86_400_000)
    return {
      may: false,
      why: `More time can be asked for from ${ASK_WINDOW_DAYS} days before the allowance ends, on ${onDate(opens)}.`,
    }
  }
  if (facts.waitingExtension) {
    return { may: false, why: 'An ask for more time is already waiting for a decision.' }
  }
  const latest = extensionCap(facts.statutoryDueDate, facts.autoReturnLeadDays, facts.returnBufferDays)
  if (!latest || latest.getTime() <= utcDayStart(facts.clock.dueDate)) {
    return {
      may: false,
      why: latest
        ? `It cannot run any longer: DIMS raises the return itself on ${onDate(latest)}.`
        : 'This case has no statutory clock, so there is nothing to measure more time against.',
    }
  }
  return { may: true, runsTo: facts.clock.dueDate, latest }
}

/**
 * Whether a date is one an extension may run to, as a refusal or null.
 *
 * Asked when the extension is raised and again when it is decided: the wall
 * does not move, but a decision taken a week after the ask is taken a week
 * closer to it.
 */
export function refuseExtensionDate(asked: Date, runsTo: Date, latest: Date, now: Date): string | null {
  const day = utcDayStart(asked)
  if (day <= utcDayStart(now)) return 'The new date has to be in the future.'
  if (day <= utcDayStart(runsTo)) return `The new date has to be after the one it runs to now, ${onDate(runsTo)}.`
  if (day > utcDayStart(latest)) {
    return `The latest it can run to is ${onDate(latest)} — DIMS raises the return itself after that.`
  }
  return null
}

/** The days an extension adds: from the day the demo runs to now, to the day asked for. */
export function extensionDays(runsTo: Date, asked: Date): number {
  return daysBetween(new Date(utcDayStart(runsTo)), new Date(utcDayStart(asked)))
}

export interface ExtensionOfferFacts extends ExtensionAskFacts {
  /** The approval matrix's flag. Extensions are its last column, so they come with it. */
  readonly on: boolean
  readonly direction: string
}

/**
 * What a movement page says about more time, or null where the question does
 * not arise.
 *
 * Null with the flag off, on a movement home, and outside a running demo —
 * before delivery there is no demo, after release there is none left, and a
 * button explaining either to somebody who did not ask would be noise. While
 * the demo runs the answer is always there, with its sentence until the
 * allowance is crossed: "after 03-Nov-2026" tells the holder the date that
 * matters before it arrives.
 */
export function extensionOffer(facts: ExtensionOfferFacts): ExtensionAsk | null {
  if (!facts.on || facts.direction !== 'FORWARD') return null
  if (!EXTENDABLE_STATUSES.includes(facts.legStatus)) return null
  return mayAskForExtension(facts)
}

/**
 * How far granted extensions now let a movement run, or null where none was
 * granted.
 *
 * The movement's own due date once there is one, because the days travel with
 * the clock: a late installation that moved the start moved the end with it,
 * and the date granted a month ago is no longer the answer. Before the demo
 * clock was written — a unit the category counts from installation, delivered
 * and never installed — the latest date granted stands in.
 */
export function extendedTo(leg: {
  readonly legDueDate: Date | null
  readonly extensions: readonly { readonly status: string; readonly askedTo: Date }[]
}): Date | null {
  const granted = leg.extensions.filter((one) => one.status === 'GRANTED')
  if (!granted.length) return null
  if (leg.legDueDate) return leg.legDueDate
  return granted.reduce((latest, one) => (one.askedTo > latest ? one.askedTo : latest), granted[0]!.askedTo)
}
