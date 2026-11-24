/**
 * The words (28-Sep-2026, the canvas after Jorja's 25-Sep review).
 *
 * One status per stage, in the words a courier app uses -- the same word for the
 * desk and the requester -- and beside it the next step for whoever has to take
 * it. "Next step" is the desk's phrase; "Action needed" is the requester's.
 * "Waiting on <who> · <n> days" is the wait, and it turns red past its
 * allowance.
 *
 * Every list, page and mail reads its status word from here: the desk's Active
 * requests, Cases, the movement and case pages, the requester's home and
 * booking page. A word a screen invents is a word the other screens do not
 * say, which is how "Being packed", "To ship" and "With others" came to name
 * one box on three screens.
 *
 * Colour means one thing. Yellow: a next step for the reader. Blue: waiting on
 * somebody else, inside their allowance. Red: waiting too long, or a date
 * passed. Grey: nothing to do. Green: done. A place is never coloured.
 *
 * Pure (C-1): facts in, words out.
 */

import type { CaseLegRow, CaseSummary, RequestSummary } from '../api/client'
import { waitsOnTheHolder } from './desk'
import { liveLeg } from './journey/legs'
import { carrierName, firstNameOf, shortPlaceName } from './journey/names'
import { isAtCustomer, isCaseShut, isOnTheDesk, phaseOf } from './journey/status'
import { arrivalExpected, calendarDaysBetween, DAY_MS } from './journey/time'
import { promiseOf } from './promise'

export type Tone = 'y' | 'b' | 'r' | 'g' | 'k'
export type Reader = 'desk' | 'requester'

/** The stages, keyed as the canvas's word table keys them. */
export type StageKey =
  | 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8'
  | 'B1' | 'B2' | 'B3' | 'B4' | 'B5'
  | 'C1' | 'C2' | 'C3'
  | 'D1' | 'D2' | 'D3' | 'D4' | 'D5'
  | 'E1' | 'E2' | 'E3' | 'E4' | 'E5'
  | 'F1' | 'F2' | 'F3' | 'F4' | 'F5'

/**
 * Where a row sits on the desk's Active requests: the tabs, in the order the
 * desk works them. `done` is not a tab -- it is All requests' business.
 */
export type DeskJob = 'new' | 'ship' | 'transit' | 'demo' | 'ret' | 'done'

/** The requester's tiles. A row can be in two: an action inside a stage. */
export type RequesterGroup = 'action' | 'approval' | 'arriving' | 'demo' | 'returning' | 'done' | 'draft' | 'ended'

/** The status word each stage says, before a date or a courier is put in it. */
export const STAGE_WORDS: Readonly<Record<StageKey, string>> = {
  A1: 'Draft',
  A2: 'Awaiting cross-check',
  A3: 'Returned for changes',
  A4: 'Awaiting review',
  A5: 'Awaiting stock',
  A6: 'Awaiting approval',
  A7: 'Declined',
  A8: 'Cancelled',
  B1: 'Preparing for dispatch',
  B2: 'Preparing for dispatch',
  B3: 'Preparing for dispatch',
  B4: 'Preparing for dispatch',
  B5: 'Pickup scheduled',
  C1: 'In transit',
  C2: 'Delivery not confirmed',
  C3: 'Returning',
  D1: 'Delivered',
  D2: 'On demo',
  D3: 'Due back',
  D4: 'Overdue',
  D5: 'Extension requested',
  E1: 'Demo finished',
  E2: 'Onward move awaiting approval',
  E3: 'Return on hold',
  E4: 'De-installation pending',
  E5: 'Preparing return pickup',
  F1: 'Received at Chennai',
  F2: 'Closed',
  F3: 'Sold to the customer',
  F4: 'Written off',
  F5: 'Cancelled',
}

/** The order a booking meets the stages; the endings last, a booking's own among them. */
export const STAGE_ORDER: readonly StageKey[] = [
  'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B1', 'B2', 'B3', 'B4', 'B5', 'C1', 'C2', 'D1', 'D2', 'D3', 'D4', 'D5',
  'E1', 'E2', 'E3', 'E4', 'E5', 'C3', 'F1', 'F2', 'F3', 'F4', 'F5', 'A7', 'A8',
]

/**
 * The heading a stage sits under in a status select, so every stage there is
 * -- All requests, the Delayed tab, a requester's two tables -- reads as the
 * journey's phases rather than thirty words in a row. By the stage, not the
 * tab: a return's docket is the same step as a first movement's.
 */
export function phaseOfStage(key: StageKey): string {
  if (['A7', 'A8', 'F2', 'F3', 'F4', 'F5'].includes(key)) return 'Finished'
  if (key === 'C3' || key === 'F1' || key.startsWith('E')) return 'Coming back'
  if (key.startsWith('A')) return 'Being booked'
  if (key.startsWith('B')) return 'Preparing'
  if (key.startsWith('C')) return 'On the road'
  return 'On demo'
}

/**
 * How long each wait may run before it is too long: the allowance that turns
 * "Waiting on Blue Dart · 2 days" red. Days, counted by the calendar.
 */
export const ALLOWANCE = {
  /** A cross-check or an approval: chased after two days. */
  decision: 2,
  /** The carrier's answer to a pickup request: a token, usually within a day. */
  token: 2,
  /** The requester changing a booking sent back to them. */
  changes: 3,
  /** The holder handing a booked box to the carrier. */
  handOver: 3,
  /** An engineer coming, at either end of a demo. */
  engineer: 7,
  /** A return paper somebody owes. */
  papers: 5,
  /** A box on its way home. Past this, "Not received yet" goes to the desk. */
  homeward: 7,
} as const

/** How many days before the promise the desk is asked to arrange the return. */
export const DUE_BACK_WINDOW = 15

/** Everything a row, a header or a card needs to say where a thing is. */
export interface StageFacts {
  readonly key: StageKey
  /** The status word, dated where the stage carries one: "Due back 10-Oct". */
  readonly status: string
  /** The line under it: "pickup requested · token awaited". */
  readonly detail: string
  /** Who it waits on now, by name, where that is somebody other than the desk. */
  readonly waitsOn: string | null
  /** How long it has waited on them. */
  readonly waitDays: number | null
  /** Past its allowance: a wait too long or a date gone by. The Delayed tab. */
  readonly late: boolean
  /** How far past, for putting the longest wait first. */
  readonly overBy: number
  /** The desk's next step, where it is the desk's: "Send the docket". */
  readonly deskAct: string | null
  /** The requester's, where one is needed of them: "Confirm the delivery". */
  readonly requesterAct: string | null
  /** A step the requester may take and need not: "Finish the demo early". */
  readonly requesterMay: string | null
  readonly job: DeskJob
  readonly groups: readonly RequesterGroup[]
  /** The date column: "Blue Dart collects 28-Sep". */
  readonly when: string
  readonly whenTone: 'y' | 'r' | null
  /** A quiet line under the wait: "the e-way bill can go in meanwhile". */
  readonly note: string | null
  /** On the way home: the return challan, the pickup, the carrier. */
  readonly homeward: boolean
}

// ---- small words ---------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/**
 * A day as a list says it: "10-Oct" this year, "05-Jan-2027" in another.
 *
 * The full form is the app's rule (C-5); a row that says "due back 10-Oct" a
 * dozen times down a list is read, and one that says "10-Oct-2026" is skimmed.
 */
export function shortDay(value: string | Date | null | undefined, now: Date = new Date()): string {
  if (!value) return ''
  const at = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(at.getTime())) return ''
  const day = `${String(at.getDate()).padStart(2, '0')}-${MONTHS[at.getMonth()]}`
  return at.getFullYear() === now.getFullYear() ? day : `${day}-${at.getFullYear()}`
}

/** Whole calendar days from one moment to another, never negative. */
function since(from: string | Date | null | undefined, now: Date): number | null {
  if (!from) return null
  const days = calendarDaysBetween(from, now)
  return days === null ? null : Math.max(0, days)
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "the carrier" when the leg has not named one. */
function courierOf(leg: Pick<CaseLegRow, 'carrierCode'>): string {
  return carrierName(leg.carrierCode) || 'the carrier'
}

function lower(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1)
}

/** What a stage waits on and for how long, turned into facts: late past the allowance. */
function wait(who: string | null, from: string | Date | null | undefined, allowance: number, now: Date) {
  const days = since(from, now)
  const over = days === null ? 0 : days - allowance
  return { waitsOn: who, waitDays: days, late: over > 0, overBy: Math.max(0, over) }
}

const quiet = { waitsOn: null, waitDays: null, late: false, overBy: 0 } as const

// ---- a booking that is not a movement yet ------------------------------------------

/**
 * A booking's stage, from its status, while nothing has moved.
 *
 * Once it is approved its case speaks for it (`stageOfCase`); a booking turned
 * down or withdrawn is over and says so.
 */
export function stageOfRequest(
  request: RequestSummary,
  now: Date = new Date(),
  context: { readonly allowanceDays?: number | null | undefined } = {},
): StageFacts {
  const submitted = request.submittedAt ?? request.createdAt
  const base = {
    requesterMay: null,
    note: null,
    homeward: false,
    whenTone: null,
  } as const
  const units = request.lines.filter((line) => !line.struckAt).length || request.lines.length

  switch (request.status) {
    case 'DRAFT':
      return {
        ...base,
        key: 'A1',
        status: STAGE_WORDS.A1,
        detail: `started ${shortDay(request.createdAt, now)}`,
        ...quiet,
        deskAct: null,
        requesterAct: 'Finish and submit',
        job: 'done',
        groups: ['draft'],
        when: `started ${shortDay(request.createdAt, now)}`,
      }
    case 'IN_REVIEW': {
      const reviewer = request.currentStep?.names ?? 'the FAS reviewer'
      return {
        ...base,
        key: 'A2',
        status: STAGE_WORDS.A2,
        detail: `with ${reviewer}`,
        ...wait(reviewer, request.currentStep?.since ?? submitted, ALLOWANCE.decision, now),
        deskAct: null,
        requesterAct: null,
        job: 'new',
        groups: ['approval'],
        when: `submitted ${shortDay(submitted, now)}`,
      }
    }
    case 'RETURNED':
      return {
        ...base,
        key: 'A3',
        status: STAGE_WORDS.A3,
        detail: `with ${request.requestor} to change`,
        ...wait(request.requestor, request.lastActivityAt, ALLOWANCE.changes, now),
        deskAct: null,
        requesterAct: 'Edit and resubmit',
        job: 'new',
        groups: ['action'],
        when: `sent back ${shortDay(request.lastActivityAt, now)}`,
      }
    case 'SUBMITTED':
      return {
        ...base,
        key: 'A4',
        status: STAGE_WORDS.A4,
        detail: [
          request.categoryName,
          context.allowanceDays ? `${context.allowanceDays} days` : null,
          plural(units, 'unit'),
        ]
          .filter(Boolean)
          .join(' · '),
        ...quiet,
        waitsOn: 'Sales Admin',
        waitDays: since(submitted, now),
        deskAct: 'Review',
        requesterAct: null,
        job: 'new',
        groups: ['approval'],
        when: `submitted ${shortDay(submitted, now)}`,
      }
    case 'AWAITING_STOCK':
      return {
        ...base,
        key: 'A5',
        status: STAGE_WORDS.A5,
        detail: 'no free unit',
        ...quiet,
        waitsOn: 'Sales Admin',
        waitDays: since(submitted, now),
        deskAct: 'Assign a unit',
        requesterAct: null,
        job: 'new',
        groups: ['approval'],
        when: `submitted ${shortDay(submitted, now)}`,
      }
    case 'VALIDATED':
    case 'PENDING_APPROVAL': {
      const approver = request.currentStep?.names ?? request.approver ?? 'the approver'
      const asked = request.currentStep?.since ?? submitted
      return {
        ...base,
        key: 'A6',
        status: STAGE_WORDS.A6,
        detail: `with ${approver}`,
        ...wait(approver, asked, ALLOWANCE.decision, now),
        deskAct: null,
        requesterAct: null,
        job: 'new',
        groups: ['approval'],
        when: `sent for approval ${shortDay(asked, now)}`,
      }
    }
    case 'REJECTED':
      return {
        ...base,
        key: 'A7',
        status: STAGE_WORDS.A7,
        detail: request.approver ? `by ${request.approver}` : '',
        ...quiet,
        deskAct: null,
        requesterAct: null,
        requesterMay: 'Clone request',
        job: 'done',
        groups: ['ended'],
        when: `declined ${shortDay(request.lastActivityAt, now)}`,
      }
    case 'WITHDRAWN':
      return {
        ...base,
        key: 'A8',
        status: STAGE_WORDS.A8,
        detail: '',
        ...quiet,
        deskAct: null,
        requesterAct: null,
        job: 'done',
        groups: ['ended'],
        when: `cancelled ${shortDay(request.lastActivityAt, now)}`,
      }
    default:
      // APPROVED or FULFILLED with no movement to read: approved, being prepared.
      return {
        ...base,
        key: 'B1',
        status: STAGE_WORDS.B1,
        detail: 'approved · challan to draw',
        ...quiet,
        waitsOn: 'Sales Admin',
        deskAct: null,
        requesterAct: null,
        job: 'ship',
        groups: ['arriving'],
        when: `approved ${shortDay(request.lastActivityAt, now)}`,
      }
  }
}

// ---- a movement ------------------------------------------------------------------

export interface CaseStageContext {
  /** An onward booking raised for this case and not yet approved. */
  readonly onward?: RequestSummary | null | undefined
  /** The purpose's allowance in days: "day 78 of 90". */
  readonly allowanceDays?: number | null | undefined
  readonly now?: Date | undefined
}

/**
 * A movement's stage, from the facts its row carries: the desk's gates in the
 * order the API fires them, the clocks for a demo, the papers for a return.
 *
 * Null for a case with no movement worth reading.
 */
export function stageOfCase(one: CaseSummary, context: CaseStageContext = {}): StageFacts | null {
  const leg = liveLeg(one.legs)
  if (!leg) return null
  return stageOfLeg(leg, one, context)
}

export function stageOfLeg(leg: CaseLegRow, one: CaseSummary, context: CaseStageContext = {}): StageFacts {
  const now = context.now ?? new Date()
  const base = { requesterMay: null, note: null, whenTone: null } as const
  const homeward = leg.direction === 'RETURN'
  const holder = one.requestor

  // ---- F · Home ----
  if (one.status === 'CONVERTED_TO_SALE') {
    return {
      ...base,
      key: 'F3',
      status: STAGE_WORDS.F3,
      detail: '',
      ...quiet,
      deskAct: null,
      requesterAct: null,
      job: 'done',
      groups: ['done'],
      homeward,
      when: `sold ${shortDay(one.lastActivityAt, now)}`,
    }
  }
  if (isCaseShut(one.status)) {
    const back = leg.grnRecordedAt
    return {
      ...base,
      key: back ? 'F2' : 'F4',
      status: back ? STAGE_WORDS.F2 : STAGE_WORDS.F4,
      detail: back ? `returned and closed ${shortDay(one.lastActivityAt, now)}` : 'closed where it stood',
      ...quiet,
      deskAct: null,
      requesterAct: null,
      job: 'done',
      groups: ['done'],
      homeward,
      when: `closed ${shortDay(one.lastActivityAt, now)}`,
    }
  }
  if (phaseOf(leg.status) === 'ended') {
    return {
      ...base,
      key: 'F5',
      status: STAGE_WORDS.F5,
      detail: '',
      ...quiet,
      deskAct: null,
      requesterAct: null,
      job: 'done',
      groups: ['ended'],
      homeward,
      when: shortDay(one.lastActivityAt, now),
    }
  }
  if (leg.status === 'GRN_RECORDED') {
    return {
      ...base,
      key: 'F1',
      status: STAGE_WORDS.F1,
      detail: `GRN recorded ${shortDay(leg.grnRecordedAt, now)} · case to close`,
      ...quiet,
      waitsOn: 'Sales Admin',
      deskAct: 'Close the case',
      requesterAct: null,
      job: 'ret',
      groups: ['done'],
      homeward,
      when: `received ${shortDay(leg.grnRecordedAt, now)}`,
    }
  }

  // ---- C3 · On the road home ----
  if (leg.status === 'RETURN_IN_TRANSIT' || (homeward && leg.dispatchedAt)) {
    const journey = arrivalExpected(leg, now)
    const w = wait(courierOf(leg), leg.dispatchedAt, ALLOWANCE.homeward, now)
    return {
      ...base,
      key: 'C3',
      status: STAGE_WORDS.C3,
      detail: ['in transit', courierOf(leg), leg.awbNumber ? `AWB ${leg.awbNumber}` : null].filter(Boolean).join(' · '),
      ...w,
      deskAct: w.late ? 'Chase the courier' : null,
      requesterAct: null,
      job: 'ret',
      groups: ['returning'],
      homeward,
      when: journey ? `arriving ~${shortDay(journey.due, now)}` : `left ${shortDay(leg.dispatchedAt, now)}`,
      note: w.late ? 'not received yet' : 'record the GRN when it lands',
    }
  }

  // ---- B · Getting it out, and getting it back ----
  if (isOnTheDesk(leg.status)) {
    return deskStage(leg, one, now, homeward)
  }

  // ---- E · The demo is over, the return waiting ----
  if (leg.status === 'RETURN_REQUESTED') {
    const missing = one.returnDocumentsMissing
    const raised = leg.challanDate ?? one.lastActivityAt
    if (missing.length) {
      const names = missing.map((paper) => lower(paper.label)).join(' · ')
      const w = wait(missingFrom(missing, one), raised, ALLOWANCE.papers, now)
      return {
        ...base,
        key: 'E3',
        status: STAGE_WORDS.E3,
        detail: `${names} missing`,
        ...w,
        deskAct: 'Chase the papers',
        // The holder is standing next to the engineer: any paper the return
        // waits on is theirs to send as well as the desk's (`stillOwedByHolder`).
        requesterAct: missing.length === 1 ? 'Upload the paper' : 'Upload the papers',
        job: 'ret',
        groups: ['action', 'returning'],
        homeward: true,
        when: `return raised ${shortDay(raised, now)}`,
        note: 'no pickup until the papers are in',
      }
    }
    if (leg.installedAt && !leg.deInstalledAt) {
      return deInstallStage(leg, one, now)
    }
    return {
      ...base,
      key: 'E5',
      status: STAGE_WORDS.E5,
      detail: 'return challan to draw',
      ...quiet,
      waitsOn: 'Sales Admin',
      deskAct: 'Draw the return challan',
      requesterAct: null,
      job: 'ret',
      groups: ['returning'],
      homeward: true,
      when: `return raised ${shortDay(raised, now)}`,
    }
  }

  if (leg.status === 'RELEASED') {
    const onward = context.onward
    if (onward) {
      const approver = onward.currentStep?.names ?? onward.approver ?? 'the approver'
      const to = onward.shipTo?.city ?? onward.city ?? 'another customer'
      return {
        ...base,
        key: 'E2',
        status: STAGE_WORDS.E2,
        detail: `to ${to} · with ${approver}`,
        ...wait(approver, onward.currentStep?.since ?? onward.submittedAt ?? onward.createdAt, ALLOWANCE.decision, now),
        deskAct: null,
        requesterAct: null,
        job: 'ret',
        groups: ['returning'],
        homeward: false,
        when: `raised ${shortDay(onward.submittedAt ?? onward.createdAt, now)}`,
      }
    }
    const said = leg.releaseNote ? ` · "${leg.releaseNote}"` : ''
    // Finished on an installed unit, and nobody has said it came out: the holder's to record.
    const outstanding = !!leg.installedAt && !leg.deInstalledAt
    return {
      ...base,
      key: 'E1',
      status: STAGE_WORDS.E1,
      detail: `return to arrange${said}`,
      ...quiet,
      waitsOn: 'Sales Admin',
      waitDays: since(leg.releasedAt, now),
      deskAct: 'Arrange the return',
      requesterAct: outstanding ? 'Record the de-installation' : null,
      job: 'ret',
      groups: outstanding ? ['action', 'returning'] : ['returning'],
      homeward: false,
      when: `finished ${shortDay(leg.releasedAt, now)}`,
      note: outstanding
        ? leg.deInstallCaseLogRequestedAt
          ? `engineer asked for ${shortDay(leg.deInstallCaseLogRequestedAt, now)}`
          : 'engineer to book'
        : 'or send it on to another customer',
    }
  }

  // ---- C · On the road out ----
  if (leg.status === 'DISPATCHED') {
    const journey = arrivalExpected(leg, now)
    if (journey?.overdue) {
      const w = wait(holder, journey.due, 0, now)
      return {
        ...base,
        key: 'C2',
        status: STAGE_WORDS.C2,
        detail: `expected ${shortDay(journey.due, now)} · nobody has said`,
        ...w,
        late: true,
        deskAct: 'Ask if it arrived',
        requesterAct: 'Confirm the delivery',
        job: 'transit',
        groups: ['action', 'arriving'],
        homeward: false,
        when: `dispatched ${shortDay(leg.dispatchedAt, now)}`,
        whenTone: 'r',
      }
    }
    return {
      ...base,
      key: 'C1',
      status: STAGE_WORDS.C1,
      detail: [courierOf(leg), leg.awbNumber ? `AWB ${leg.awbNumber}` : null].filter(Boolean).join(' · '),
      ...wait(courierOf(leg), leg.dispatchedAt, 99, now),
      deskAct: null,
      requesterAct: null,
      requesterMay: 'Track the shipment',
      job: 'transit',
      groups: ['arriving'],
      homeward: false,
      when: journey ? `arriving ~${shortDay(journey.due, now)}` : `dispatched ${shortDay(leg.dispatchedAt, now)}`,
    }
  }

  // ---- D · With the customer ----
  if (isAtCustomer(leg.status)) {
    return demoStage(leg, one, context, now)
  }

  // Anything else is a booking still being prepared.
  return deskStage(leg, one, now, homeward)
}

/**
 * The four lines before a box goes, and the fifth that says it went, in the
 * order the API's gates fire: the pickup request, the booking, the e-way bill,
 * the docket, the dispatch.
 */
function deskStage(leg: CaseLegRow, one: CaseSummary, now: Date, homeward: boolean): StageFacts {
  const base = { requesterMay: null, note: null, whenTone: null } as const
  const word = homeward ? STAGE_WORDS.E5 : STAGE_WORDS.B1
  const groups: readonly RequesterGroup[] = homeward ? ['returning'] : ['arriving']
  const job: DeskJob = homeward ? 'ret' : 'ship'
  const collects = leg.pickupDate ? `${courierOf(leg)} collects ${shortDay(leg.pickupDate, now)}` : null
  const requested = leg.pickupRequestedAt ?? null

  if (!leg.carrierToken && !requested && !leg.pickupFormDrawn) {
    return {
      ...base,
      key: homeward ? 'E5' : 'B1',
      status: word,
      detail: homeward ? 'return challan drawn · pickup to request' : 'challan drawn · pickup to request',
      ...quiet,
      waitsOn: 'Sales Admin',
      deskAct: 'Send the pickup request',
      requesterAct: null,
      job,
      groups,
      homeward,
      when: `${homeward ? 'challan drawn' : 'approved'} ${shortDay(leg.challanDate, now)}`,
    }
  }
  if (!leg.carrierToken) {
    const w = wait(courierOf(leg), requested ?? leg.challanDate, ALLOWANCE.token, now)
    return {
      ...base,
      key: 'B2',
      status: word,
      detail: w.late ? 'pickup requested · no token yet' : 'pickup requested · token awaited',
      ...w,
      deskAct: w.late ? 'Send the pickup request again' : null,
      requesterAct: null,
      job,
      groups,
      homeward,
      when: requested ? `pickup asked ${shortDay(requested, now)}` : `approved ${shortDay(leg.challanDate, now)}`,
      whenTone: w.late ? 'r' : null,
      note: leg.ewayBillRequired && !leg.ewayBillNumber ? 'the e-way bill can go in meanwhile' : null,
    }
  }
  // The number moves it on; Part B follows when it comes (28-Sep-2026).
  if (leg.ewayBillRequired && !leg.ewayBillNumber) {
    return {
      ...base,
      key: 'B3',
      status: word,
      detail: 'booked · e-way bill needed',
      ...quiet,
      waitsOn: 'Sales Admin',
      deskAct: 'Record the e-way bill',
      requesterAct: null,
      job,
      groups,
      homeward,
      when: collects ?? `booked ${shortDay(leg.pickupBookedAt, now)}`,
    }
  }
  if (!leg.docketSentAt) {
    return {
      ...base,
      key: 'B4',
      status: word,
      detail: leg.ewayBillRequired ? 'booked · e-way bill in · docket to send' : 'booked · docket to send',
      ...quiet,
      waitsOn: 'Sales Admin',
      deskAct: 'Send the docket',
      requesterAct: null,
      job,
      groups,
      homeward,
      when: collects ?? `booked ${shortDay(leg.pickupBookedAt, now)}`,
    }
  }

  // Booked, papered, and the docket gone: whoever stands next to the box.
  const status = leg.pickupDate
    ? `${STAGE_WORDS.B5} · ${courierOf(leg)}, ${shortDay(leg.pickupDate, now)}`
    : STAGE_WORDS.B5
  const who = waitsOnTheHolder(leg)
  if (who) {
    const w = wait(one.requestor, leg.docketSentAt, ALLOWANCE.handOver, now)
    const records = who === 'record'
    return {
      ...base,
      key: 'B5',
      status,
      detail: `docket sent · ${firstNameOf(one.requestor)} hands it over`,
      ...w,
      deskAct: records ? null : 'Record the dispatch',
      requesterAct: 'Hand over to the courier',
      job,
      groups: ['action', ...groups],
      homeward,
      when: collects ?? `docket sent ${shortDay(leg.docketSentAt, now)}`,
      note: records ? 'to hand over' : 'the desk records the dispatch',
    }
  }
  return {
    ...base,
    key: 'B5',
    status,
    detail: ['docket sent', leg.carrierToken ? `${courierOf(leg)}, token ${leg.carrierToken}` : courierOf(leg)].join(' · '),
    ...quiet,
    waitsOn: 'Sales Admin',
    deskAct: 'Record the dispatch',
    requesterAct: null,
    job,
    groups,
    homeward,
    when: collects ?? `docket sent ${shortDay(leg.docketSentAt, now)}`,
    note: 'when the courier has been',
  }
}

/** The engineer to take it out, at the end of a demo. */
function deInstallStage(leg: CaseLegRow, one: CaseSummary, now: Date): StageFacts {
  const asked = leg.deInstallCaseLogRequestedAt
  const w = wait('Case Log India', asked ?? leg.deInstallRequestedAt ?? leg.releasedAt, ALLOWANCE.engineer, now)
  return {
    requesterMay: null,
    note: null,
    whenTone: null,
    key: 'E4',
    status: STAGE_WORDS.E4,
    detail: asked ? `engineer asked for ${shortDay(asked, now)}` : 'engineer to book',
    ...(asked ? w : { ...quiet, waitsOn: 'Sales Admin' }),
    deskAct: asked ? null : 'Book the engineer',
    requesterAct: 'Record the de-installation',
    job: 'ret',
    groups: ['action', 'returning'],
    homeward: leg.direction === 'RETURN',
    when: `finished ${shortDay(leg.releasedAt ?? one.lastActivityAt, now)}`,
  }
}

/** With the customer: installed or waiting for it, the promise, more time asked for. */
function demoStage(leg: CaseLegRow, one: CaseSummary, context: CaseStageContext, now: Date): StageFacts {
  const base = { requesterMay: null, note: null, whenTone: null, homeward: false } as const
  const mustInstall = one.requiresInstallation !== false && !leg.installedAt
  const allowance = context.allowanceDays ?? null
  const started = leg.installedAt ?? (one.requiresInstallation === false ? leg.deliveredAt : null)
  const day = since(started, now)
  const dayOf = day !== null && allowance ? `day ${day} of ${allowance}` : null

  if (mustInstall) {
    const engineer = leg.caseLogRequestedAt ? 'Case Log India' : 'the engineer'
    const w = wait(engineer, leg.caseLogRequestedAt ?? leg.deliveredAt, ALLOWANCE.engineer, now)
    return {
      ...base,
      key: 'D1',
      status: STAGE_WORDS.D1,
      detail: leg.caseLogRequestedAt
        ? `installation pending · engineer asked for ${shortDay(leg.caseLogRequestedAt, now)}`
        : 'installation pending',
      ...w,
      deskAct: null,
      requesterAct: 'Record the installation',
      job: 'demo',
      groups: ['action', 'demo'],
      when: `delivered ${shortDay(leg.deliveredAt, now)}`,
    }
  }

  if (leg.waitingExtension) {
    const asked = leg.waitingExtension
    const approver = asked.waitingOn ?? 'the approver'
    return {
      ...base,
      key: 'D5',
      status: STAGE_WORDS.D5,
      detail: `${plural(asked.days, 'more day')} asked · with ${approver}`,
      ...wait(approver, asked.askedAt, ALLOWANCE.decision, now),
      deskAct: null,
      requesterAct: null,
      job: 'demo',
      groups: ['demo'],
      when: leg.legDueDate ? `due ${shortDay(leg.legDueDate, now)}` : `asked ${shortDay(asked.askedAt, now)}`,
    }
  }

  const promise = promiseOf(leg, one, now)
  if (promise?.overdue) {
    const over = -promise.daysLeft
    return {
      ...base,
      key: 'D4',
      status: `${STAGE_WORDS.D4} · ${plural(over, 'day')}`,
      detail: `was due ${shortDay(promise.dueDate, now)}`,
      waitsOn: one.requestor,
      waitDays: over,
      late: true,
      overBy: over,
      deskAct: 'Arrange the return',
      requesterAct: 'Finish the demo',
      requesterMay: 'Request more time',
      job: 'demo',
      groups: ['action', 'demo'],
      when: `${plural(over, 'day')} past ${shortDay(promise.dueDate, now)}`,
      whenTone: 'r',
    }
  }
  if (promise && promise.daysLeft <= DUE_BACK_WINDOW) {
    return {
      ...base,
      key: 'D3',
      status: `${STAGE_WORDS.D3} ${shortDay(promise.dueDate, now)}`,
      detail: ['on demo', dayOf].filter(Boolean).join(' · '),
      ...quiet,
      waitsOn: 'Sales Admin',
      deskAct: 'Arrange the return',
      requesterAct: 'Finish the demo',
      requesterMay: 'Request more time',
      job: 'demo',
      groups: ['action', 'demo'],
      when: promise.daysLeft === 0 ? 'due back today' : `due back in ${plural(promise.daysLeft, 'day')}`,
      whenTone: 'y',
      note: `${firstNameOf(one.requestor)} may ask for more time`,
    }
  }
  return {
    ...base,
    key: 'D2',
    status: STAGE_WORDS.D2,
    detail: [dayOf, 'nothing due'].filter(Boolean).join(' · '),
    ...quiet,
    deskAct: null,
    requesterAct: null,
    requesterMay: 'Finish the demo early',
    job: 'demo',
    groups: ['demo'],
    when: promise ? `due back ${shortDay(promise.dueDate, now)}` : `delivered ${shortDay(leg.deliveredAt, now)}`,
    note: promise
      ? `nothing to do until ${shortDay(new Date(new Date(promise.dueDate).getTime() - DUE_BACK_WINDOW * DAY_MS), now)}`
      : null,
  }
}

/** The field service report comes from the engineer Case Log India sends; the rest from the holder. */
const ENGINEER_PAPERS: readonly string[] = ['FSR_DEINSTALL']

/** Who the desk chases for a missing paper: the engineer's queue, unless one of them is the holder's. */
function missingFrom(missing: readonly { documentTypeCode: string }[], one: CaseSummary): string {
  return missing.every((paper) => ENGINEER_PAPERS.includes(paper.documentTypeCode)) ? 'Case Log India' : one.requestor
}

// ---- tone, glyphs ----------------------------------------------------------------

const ENDED: readonly StageKey[] = ['A7', 'A8', 'F4', 'F5']
const DONE: readonly StageKey[] = ['F2', 'F3']

/**
 * The colour of a status for its reader.
 *
 * The desk reads a wait past its allowance as red whoever it waits on; the
 * requester reads their own step as yellow, and red only where a date has
 * gone by or the return is held up on them.
 */
export function toneFor(facts: StageFacts, reader: Reader): Tone {
  if (DONE.includes(facts.key)) return 'k'
  if (ENDED.includes(facts.key)) return 'g'
  if (reader === 'requester') {
    if (facts.key === 'F1') return 'k'
    if (facts.key === 'A1') return 'g'
    if (facts.requesterAct) return facts.key === 'D4' || facts.key === 'E3' ? 'r' : 'y'
    return facts.waitsOn ? 'b' : 'g'
  }
  if (facts.key === 'A1') return 'g'
  if (facts.late) return 'r'
  if (facts.deskAct) return 'y'
  return facts.waitsOn ? 'b' : 'g'
}

/** The glyph in a status pill, one per tone: arrow, clock, warning, dash, tick. */
export const TONE_GLYPH: Readonly<Record<Tone, string>> = {
  y: 'M5 12h14M13 6l6 6-6 6',
  b: 'M12 3a9 9 0 100 18 9 9 0 000-18M12 7v5l3 2',
  r: 'M12 3l10 18H2zM12 10v4M12 17v1',
  g: 'M6 12h12',
  k: 'M5 12l4 4L19 7',
}

/** The old tone names, for the parts of the app that still speak them. */
export const TONE_NAME: Readonly<Record<Tone, 'yellow' | 'blue' | 'red' | 'grey' | 'green'>> = {
  y: 'yellow',
  b: 'blue',
  r: 'red',
  g: 'grey',
  k: 'green',
}

/**
 * The wait, in words: "Waiting on Blue Dart · 2 days". Null when nobody else
 * is being waited on, or the reader is the one being waited on.
 */
export function waitLine(facts: StageFacts, reader: Reader, self?: string | null): string | null {
  if (!facts.waitsOn || facts.waitDays === null) return null
  if (reader === 'desk' && (facts.deskAct || facts.waitsOn === 'Sales Admin')) return null
  if (self && facts.waitsOn === self) return null
  if (facts.note === 'to hand over') return `Waiting on ${facts.waitsOn} · to hand over`
  // A wait that began today has lasted no days worth counting: "· 0 days" read as a fault.
  return `Waiting on ${facts.waitsOn} · ${facts.waitDays ? plural(facts.waitDays, 'day') : 'since today'}`
}

/** The next step as the desk's row prints it, or the requester's card. */
export function actFor(facts: StageFacts, reader: Reader): string | null {
  return reader === 'desk' ? facts.deskAct : facts.requesterAct
}

/** Where the instrument stands, short: the far end on the way out, the near one coming home. */
export function customerOf(leg: Pick<CaseLegRow, 'direction' | 'from' | 'to'>): string {
  return shortPlaceName(leg.direction === 'RETURN' ? leg.from : leg.to)
}
