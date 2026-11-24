/**
 * The journey, everywhere (28-Sep-2026).
 *
 * Requested · Approved · Preparing for dispatch · Dispatched · Delivered ·
 * Installed · On demo · Return · Returning · Received: the same stops on the
 * movement page, the case page and the requester's page, and as six dots on
 * every Cases row. Before the box has gone the stepper shows the preparation
 * and folds the way home into one stop; after, the preparation is history and
 * the way home is two.
 *
 * And the three clocks, as rows a person can read: what each counts from,
 * where it ends, how much is left, and which one binds.
 *
 * Pure (C-1).
 */

import type { CaseLegRow, CaseSummary } from '../api/client'
import { legsOf } from './journey/legs'
import { isShut } from './journey/status'
import { carrierName, firstNameOf } from './journey/names'
import { calendarDaysBetween, DAY_MS } from './journey/time'
import { shortDay, type Reader, type StageFacts, type StageKey } from './stage'

export type StopState = 'done' | 'current' | 'late' | 'todo'

export interface JourneyStop {
  readonly label: string
  readonly note: string
  readonly state: StopState
}

export interface JourneyInput {
  readonly one: Pick<CaseSummary, 'legs' | 'requestor' | 'requiresInstallation' | 'createdAt'>
  readonly facts: StageFacts
  readonly reader: Reader
  /** When the booking was raised, and who approved it, where the page knows. */
  readonly requestedAt?: string | null | undefined
  readonly approvedBy?: string | null | undefined
  readonly allowanceDays?: number | null | undefined
  readonly now?: Date | undefined
}

type StopKey = 'requested' | 'approved' | 'preparing' | 'dispatched' | 'delivered' | 'installed' | 'demo' | 'return' | 'returning' | 'received'

/** Which stop a stage is at, and whether it is late there. */
const AT: Readonly<Record<StageKey, StopKey>> = {
  A1: 'requested',
  A2: 'approved',
  A3: 'approved',
  A4: 'approved',
  A5: 'approved',
  A6: 'approved',
  A7: 'approved',
  A8: 'approved',
  B1: 'preparing',
  B2: 'preparing',
  B3: 'preparing',
  B4: 'preparing',
  B5: 'dispatched',
  C1: 'delivered',
  C2: 'delivered',
  C3: 'returning',
  D1: 'installed',
  D2: 'demo',
  D3: 'demo',
  D4: 'demo',
  D5: 'demo',
  E1: 'return',
  E2: 'return',
  E3: 'return',
  E4: 'return',
  E5: 'return',
  F1: 'received',
  F2: 'received',
  F3: 'received',
  F4: 'received',
  F5: 'received',
}

export function journeyStops(input: JourneyInput): JourneyStop[] {
  const now = input.now ?? new Date()
  const { one, facts } = input
  const { forward, back } = legsOf(one)
  const day = (at: string | null | undefined) => shortDay(at, now)
  const gone = !!forward?.dispatchedAt
  const plugAndPlay = one.requiresInstallation === false
  const finished = !!forward?.releasedAt || facts.homeward || ['E1', 'E2', 'E3', 'E4', 'E5'].includes(facts.key)

  const keys: StopKey[] = gone
    ? ['requested', 'approved', 'dispatched', 'delivered', 'installed', 'demo', 'return', 'returning', 'received']
    : ['requested', 'approved', 'preparing', 'dispatched', 'delivered', 'installed', 'demo', 'return', 'received']
  const shown = plugAndPlay ? keys.filter((key) => key !== 'installed') : keys

  // Where it is. A homeward desk stage sits at Return until the box goes.
  let at: StopKey = AT[facts.key]
  if (facts.homeward && ['B2', 'B3', 'B4', 'B5'].includes(facts.key)) at = 'return'
  if (plugAndPlay && at === 'installed') at = 'demo'
  if (!gone && at === 'returning') at = 'return'
  const current = shown.indexOf(at)
  const allDone = facts.key === 'F2' || facts.key === 'F3' || facts.key === 'F1'
  const late = facts.key === 'C2' || facts.key === 'D4' || facts.key === 'E3' || (facts.late && facts.key.startsWith('B'))

  const days = forward?.installedAt ?? (plugAndPlay ? forward?.deliveredAt : null)
  const dayOf = (() => {
    if (!days) return ''
    const n = calendarDaysBetween(days, forward?.releasedAt ?? now) ?? 0
    return input.allowanceDays ? `day ${n} of ${input.allowanceDays}` : `${n} days`
  })()

  const doneNote: Record<StopKey, string> = {
    requested: [firstNameOf(one.requestor), day(input.requestedAt ?? one.createdAt)].filter(Boolean).join(' · '),
    approved: [input.approvedBy, day(forward?.challanDate)].filter(Boolean).join(' · '),
    preparing: 'Chennai demo room',
    dispatched: [day(forward?.dispatchedAt), carrierName(forward?.carrierCode)].filter(Boolean).join(' · '),
    delivered: day(forward?.deliveredAt),
    installed: day(forward?.installedAt),
    demo: dayOf,
    return: day(back?.challanDate ?? forward?.releasedAt),
    returning: day(back?.dispatchedAt),
    received: ['Chennai', day(back?.grnRecordedAt)].filter(Boolean).join(' · '),
  }
  const label: Record<StopKey, string> = {
    requested: 'Requested',
    approved: 'Approved',
    preparing: 'Preparing for dispatch',
    dispatched: 'Dispatched',
    delivered: 'Delivered',
    installed: 'Installed',
    demo: finished ? 'Demo finished' : 'On demo',
    return: 'Return',
    returning: 'Returning',
    received: 'Received',
  }
  const todoNote: Partial<Record<StopKey, string>> = {
    installed: 'once it is there',
    demo: input.allowanceDays ? `${input.allowanceDays} days` : '',
    received: 'Chennai',
  }

  return shown.map((key, i) => {
    if (allDone || i < current) return { label: label[key], note: key === 'demo' && finished ? day(forward?.releasedAt) : doneNote[key], state: 'done' as const }
    if (i === current) {
      return { label: label[key], note: currentNote(facts, key, input.reader, dayOf), state: late ? ('late' as const) : ('current' as const) }
    }
    return { label: label[key], note: todoNote[key] ?? '', state: 'todo' as const }
  })
}

/** What the stop it is at says: the step inside it, short. */
function currentNote(facts: StageFacts, key: StopKey, reader: Reader, dayOf: string): string {
  switch (facts.key) {
    case 'A2':
    case 'A6':
      return facts.detail
    case 'A4':
    case 'A5':
      return reader === 'desk' ? facts.status.toLowerCase() : 'with Sales Admin'
    case 'B1':
      return 'pickup to request'
    case 'B2':
      return facts.waitsOn ? `waiting on ${facts.waitsOn}` : 'token awaited'
    case 'B3':
      return 'e-way bill needed'
    case 'B4':
      return 'docket to send'
    case 'B5':
      return facts.when
    case 'C1':
      return facts.when
    case 'C2':
      return reader === 'requester' ? `${facts.detail.split(' · ')[0] ?? ''} · confirm it` : facts.detail
    case 'D1':
      return 'installation pending'
    case 'D2':
    case 'D3':
    case 'D5':
      return [dayOf, facts.key === 'D3' ? facts.status.toLowerCase() : null].filter(Boolean).join(' · ')
    case 'D4':
      return facts.status.toLowerCase()
    case 'E1':
      return reader === 'desk' ? 'to arrange' : 'Sales Admin arranges it'
    case 'E2':
      return 'going on to another customer'
    case 'E3':
      return 'on hold · papers missing'
    case 'E4':
      return 'de-installation pending'
    case 'E5':
      return facts.detail
    case 'C3':
      return facts.when
    default:
      return key === 'received' ? 'Chennai' : ''
  }
}

// ---- six dots, for a row ------------------------------------------------------------

/** Requested · Dispatched · Delivered · On demo · Returning · Received. */
export const DOT_STOPS = ['Requested', 'Dispatched', 'Delivered', 'On demo', 'Returning', 'Received'] as const

/** Which of the six a stage is at; six means all done. */
export function dotIndex(facts: StageFacts): number {
  const k = facts.key
  if (k === 'F2' || k === 'F3' || k === 'F4') return 6
  if (k === 'F1') return 5
  if (k === 'C3' || k.startsWith('E') || (facts.homeward && k.startsWith('B'))) return 4
  if (k.startsWith('D')) return 3
  if (k === 'C1' || k === 'C2') return 2
  if (k.startsWith('B')) return 1
  return 0
}

// ---- three clocks, as rows -------------------------------------------------------------

export interface ClockRow {
  readonly name: 'Promise' | 'Purpose' | 'GST limit'
  /** What it counts: "the date Arjun gave at booking". */
  readonly basis: string
  readonly start: string
  readonly end: string
  /** The same day at the width of a table cell: "18-Feb-27" in another year. */
  readonly endShort: string
  /** How far along, 0-100. */
  readonly pct: number
  /** "23 days left", "not started", "4 days over". */
  readonly left: string
  readonly note: string
  /** The earlier of the first two: the date the desk works to. */
  readonly binds: boolean
  readonly over: boolean
  readonly started: boolean
  /** How a stopped clock ended: inside what it measured, or past it. Null while it runs. */
  readonly outcome: 'within' | 'over' | null
  /** The outcome at the width of a table cell: "within", "5d over". */
  readonly outcomeShort: string | null
}

export interface ClockInput {
  readonly one: Pick<CaseSummary, 'legs' | 'requestor' | 'requiresInstallation' | 'plannedReturnDate' | 'caseClock' | 'categoryName'>
  readonly allowanceDays: number | null
  readonly reader: Reader
  readonly now?: Date | undefined
}

/** A day in another year, with two digits of it: what fits in a table cell. */
const compact = (said: string) => said.replace(/^(\d{2}-[A-Z][a-z]{2})-\d{2}(\d{2})$/, '$1-$2')

const left = (days: number) => (days < 0 ? `${-days} days over` : days === 0 ? 'due today' : `${days} ${days === 1 ? 'day' : 'days'} left`)
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

/**
 * When the demo ended, for the two clocks that measure it: the holder's
 * "finished", else the engineer taking it out, else the movement that took it
 * away being raised -- a return the desk raised itself, or an onward move.
 * Null while it runs.
 *
 * It was the release alone, so a demo the desk brought home without one never
 * stopped: a case returned and closed on 25-Sep read "33 days left" on its
 * promise three days later (28-Sep-2026).
 */
export function demoEndedAt(one: Pick<CaseSummary, 'legs'>): string | null {
  const { forward } = legsOf(one)
  if (!forward) return null
  const next = one.legs.find((leg) => leg.legSequence > forward.legSequence && !isShut(leg.status))
  const took = next ? (next.raisedAt ?? next.challanDate ?? next.dispatchedAt ?? null) : null
  const ends = [forward.releasedAt, forward.deInstalledAt, took].filter((at): at is string => !!at)
  return ends.length ? ends.reduce((a, b) => (new Date(a) < new Date(b) ? a : b)) : null
}

/**
 * The three clocks: Promise -- the date the requester gave; Purpose -- the
 * purpose's allowance from the installation; GST limit -- 180 days from
 * leaving Chennai, never reset. The earlier of the first two binds.
 */
export function clockRows(input: ClockInput): ClockRow[] {
  const now = input.now ?? new Date()
  const { one } = input
  const { forward } = legsOf(one)
  const day = (at: string | Date | null | undefined) => shortDay(at, now)
  const plug = one.requiresInstallation === false
  const startAt = forward?.installedAt ?? (plug ? forward?.deliveredAt : null) ?? null
  const startWord = startAt ? `${forward?.installedAt ? 'installed' : 'delivered'} ${day(startAt)}` : plug ? 'from delivery' : 'from installation'
  const stoppedAt = demoEndedAt(one)
  const upTo = stoppedAt ? new Date(stoppedAt) : now

  const purposeEnd: string | null =
    forward?.legDueDate ??
    (startAt && input.allowanceDays ? new Date(new Date(startAt).getTime() + input.allowanceDays * DAY_MS).toISOString() : null)
  const promiseEnd = one.plannedReturnDate

  const span = (from: string | null, to: string | null) => {
    if (!from || !to) return { pct: 0, remaining: null as number | null }
    const total = calendarDaysBetween(from, to) ?? 0
    const used = calendarDaysBetween(from, upTo) ?? 0
    const remaining = calendarDaysBetween(upTo, to) ?? 0
    return { pct: total > 0 ? Math.max(0, Math.min(100, Math.round((used / total) * 100))) : 100, remaining }
  }
  const promiseSpan = span(startAt ?? forward?.dispatchedAt ?? null, promiseEnd)
  const purposeSpan = span(startAt, purposeEnd)
  const bindsPromise = !!promiseEnd && (!purposeEnd || promiseEnd <= purposeEnd)
  const who = input.reader === 'requester' ? 'you' : firstNameOf(one.requestor)
  const finished = !!stoppedAt

  const ended = stoppedAt ? `ended ${day(stoppedAt)}` : ''
  const promiseWords = (() => {
    if (!stoppedAt || !promiseEnd) {
      return { left: promiseEnd ? 'ended' : 'no date given', note: ended, outcome: null, short: promiseEnd ? 'ended' : null } as const
    }
    const spare = calendarDaysBetween(stoppedAt, promiseEnd) ?? 0
    return spare >= 0
      ? { left: spare ? `${days(spare)} early` : 'on the day', note: `${ended} · within the promise`, outcome: 'within', short: 'within' } as const
      : { left: `${days(-spare)} late`, note: `${ended} · past the promise`, outcome: 'over', short: `${-spare}d over` } as const
  })()
  const purposeWords = (() => {
    if (!stoppedAt || !startAt) return { left: 'never started', note: ended, outcome: null, short: null } as const
    const used = calendarDaysBetween(startAt, stoppedAt) ?? 0
    const allowed = input.allowanceDays ?? (purposeEnd ? (calendarDaysBetween(startAt, purposeEnd) ?? 0) : null)
    if (allowed === null) return { left: `${days(used)} on demo`, note: ended, outcome: null, short: null } as const
    return used <= allowed
      ? { left: `day ${used} of ${allowed}`, note: `${ended} · within the allowance`, outcome: 'within', short: 'within' } as const
      : { left: `day ${used} of ${allowed}`, note: `${ended} · ${days(used - allowed)} over`, outcome: 'over', short: `${used - allowed}d over` } as const
  })()

  const clock = one.caseClock
  const gstPct = clock.started ? Math.max(0, Math.min(100, Math.round((clock.elapsedDays / clock.limitDays) * 100))) : 0

  return [
    {
      name: 'Promise',
      basis: input.reader === 'requester' ? 'the date you gave' : `the date ${who} gave at booking`,
      start: startAt ? startWord : 'from installation',
      end: promiseEnd ? day(promiseEnd) : '—',
      endShort: promiseEnd ? compact(day(promiseEnd)) : '—',
      pct: promiseEnd && (startAt || forward?.dispatchedAt) ? promiseSpan.pct : 0,
      left: finished ? promiseWords.left : !promiseEnd ? 'no date given' : promiseSpan.remaining === null ? 'not started' : left(promiseSpan.remaining),
      note: finished
        ? promiseWords.note
        : !promiseEnd
        ? 'the allowance binds'
        : bindsPromise
          ? input.reader === 'requester' ? 'this is the date that counts' : 'binds · the date the desk works to'
          : 'not binding · the allowance ends first',
      binds: bindsPromise && !finished && !!promiseEnd && promiseSpan.remaining !== null,
      over: finished ? promiseWords.outcome === 'over' : (promiseSpan.remaining ?? 1) < 0,
      started: !!promiseEnd && promiseSpan.remaining !== null,
      outcome: finished ? promiseWords.outcome : null,
      outcomeShort: finished ? promiseWords.short : null,
    },
    {
      name: 'Purpose',
      basis: `${one.categoryName}${input.allowanceDays ? ` · ${input.allowanceDays} days` : ''} from ${plug ? 'delivery' : 'installation'}`,
      start: startWord,
      end: purposeEnd ? day(purposeEnd) : '—',
      endShort: purposeEnd ? compact(day(purposeEnd)) : '—',
      pct: purposeSpan.pct,
      left: finished ? purposeWords.left : purposeSpan.remaining === null ? 'not started' : left(purposeSpan.remaining),
      note: finished
        ? purposeWords.note
        : !startAt
        ? `starts when it is ${plug ? 'delivered' : 'installed'}`
        : !bindsPromise
          ? input.reader === 'requester' ? 'this is the date that counts' : 'binds · the return is booked for this day'
          : 'the promise ends first',
      binds: !bindsPromise && !!purposeEnd && !finished && !!startAt,
      over: finished ? purposeWords.outcome === 'over' : (purposeSpan.remaining ?? 1) < 0,
      started: !!startAt,
      outcome: finished ? purposeWords.outcome : null,
      outcomeShort: finished ? purposeWords.short : null,
    },
    {
      name: 'GST limit',
      basis: '180 days from leaving Chennai',
      start: forward?.dispatchedAt ? `dispatched ${day(forward.dispatchedAt)}` : 'from dispatch',
      end: clock.dueDate ? day(clock.dueDate) : '—',
      endShort: clock.dueDate ? compact(day(clock.dueDate)) : '—',
      pct: gstPct,
      left: clock.stopped ? `day ${clock.elapsedDays} of ${clock.limitDays}` : clock.started ? left(clock.remainingDays) : 'not started',
      note: clock.stopped
        ? clock.elapsedDays > clock.limitDays
          ? `back at Chennai · ${days(clock.elapsedDays - clock.limitDays)} past the limit`
          : 'back at Chennai · within the limit'
        : clock.started
          ? 'never resets'
          : 'starts when it leaves Chennai',
      binds: false,
      over: clock.breached,
      started: clock.started,
      outcome: clock.stopped ? (clock.elapsedDays > clock.limitDays ? 'over' : 'within') : null,
      outcomeShort: clock.stopped
        ? clock.elapsedDays > clock.limitDays
          ? `${clock.elapsedDays - clock.limitDays}d over`
          : 'within'
        : null,
    },
  ]
}

/** The desk's working date: whichever of the promise and the allowance binds. */
export function workingDate(rows: readonly ClockRow[]): ClockRow | null {
  return rows.find((row) => row.binds) ?? null
}

export type { CaseLegRow }
