/**
 * Sales Admin's day, in four piles and a warning.
 *
 * The screen that this replaces opened on four fleet tiles, a search box, four
 * filter pills and three sections sorted by urgency — and the first question
 * it answered was "how many instruments exist", which nobody asks at 9am. The
 * question is "what is waiting on me", so that is what the piles are.
 *
 * Pure, and here rather than in the screen, because collapsing twenty-three
 * statuses into five piles is exactly the kind of mapping that must not drift
 * between Today, the case list and the chase board.
 *
 * On the chip for a movement: the authority on what can be done is the
 * server's transition table, which the movement page asks directly. A list row
 * cannot afford a call per case, so the chip here is built from facts the leg
 * already carries — a booking with no token has not been booked — ordered the
 * way the API's own gates fire. A row that says "Docket not sent" and turns
 * out to want the e-way bill first is a small error on a list; opening it
 * shows the truth.
 */

import type { CaseSummary, ChaseRow, CaseLegRow, RequestSummary } from '../api/client'
import type { IconName } from '../ui/Icon'
import { paths } from '../app/routes'
import { liveLeg } from './journey/legs'
import { waitsOnTheHolder } from './desk'
import { deskNext, stepWord } from './desk-home'
import { oneThingForRequest, type OneThingChip } from './oneThing'
import { stageOfLeg as factsOfLeg, stageOfRequest as factsOfRequest, type StageFacts } from './stage'
import { carrierName } from './journey/names'
import { cityOnTheRow, placeOfLeg, placeRole, startWorthSaying, type Facing, type Place } from './place'
import { formatDate } from '../lib/format'
import { shortPlaceName } from './journey/names'
import { look } from './place'
import { elapsedDays, THRESHOLDS } from './journey/time'
import { promiseOf, PROMISE_WARNING_DAYS, promiseWords, type Promise_ } from './promise'
export { promiseOf, PROMISE_WARNING_DAYS, promiseWords } from './promise'
export type { Promise_, PromiseKind, PromiseSource } from './promise'
import {
  isComingBackForDesk,
  isOnTheDesk,
  isWithOthers,
  opensAtTheDesk,
  REQUEST_NOT_YET_MOVING,
  REQUEST_WITH_OTHERS,
  type RequestStatus,
} from './journey/status'

export type BucketKey = 'toCheck' | 'toShip' | 'comingBack' | 'withOthers' | 'late' | 'done'

export interface TodayPile {
  readonly key: BucketKey
  readonly label: string
  readonly tone: 'yellow' | 'blue' | 'green' | 'red' | 'grey'
  /** Read before the title is. See `ui/Row.tsx BucketSpec`. */
  readonly icon: IconName
}

/**
 * The tiles over Active requests (`?open=`), which are its status filter, in
 * the order the desk works them.
 *
 * Four, not six (Jorja, 24-Sep-2026: "the tiles are too many -- split
 * Requests into Active and All"). Done went to All requests with the other
 * endings. With others is the one pile that is never the desk's move, so it
 * is the sentence under the heading rather than a tile, and its rows are the
 * rest of the list when no tile is pressed.
 */
export const TODAY_PILES: readonly TodayPile[] = [
  { key: 'toCheck', label: 'To check', tone: 'yellow', icon: 'doc' },
  { key: 'toShip', label: 'To ship', tone: 'blue', icon: 'truck' },
  { key: 'comingBack', label: 'Coming back', tone: 'green', icon: 'home' },
  { key: 'late', label: 'Running late', tone: 'red', icon: 'clock' },
]

/**
 * Every pile the address may name. With others has no tile, but a link that
 * said `?open=withOthers` still narrows the list to it.
 */
export const TODAY_PILE_KEYS: readonly { readonly value: BucketKey; readonly label: string }[] = [
  ...TODAY_PILES.map((pile) => ({ value: pile.key, label: pile.label })),
  { value: 'withOthers', label: 'With others' },
]

/**
 * How a request ended, or that it has not: the tiles over All requests.
 *
 * The endings lead because they are what that screen is for -- the active
 * ones have a screen of their own -- and they are three, not one "Done",
 * because a round trip finished, a booking withdrawn and a booking refused
 * are three different conversations. The two that end a booking say the
 * stage table's words (28-Sep-2026, the evening's notes): the rows under them
 * say Cancelled and Declined, and a tile in other words over them was two
 * words for one thing. Declined is every side's word since 29-Sep-2026; the
 * requester's tiles keep Not going ahead, because their rows do
 * (`REQUESTOR_ENDINGS`).
 */
export type Ending = 'done' | 'notGoingAhead' | 'turnedDown' | 'active'

export interface EndingPile {
  readonly key: Ending
  readonly label: string
  readonly tone: 'yellow' | 'blue' | 'green' | 'red' | 'grey'
  readonly icon: IconName
}

export const ENDINGS: readonly EndingPile[] = [
  { key: 'done', label: 'Done', tone: 'green', icon: 'tick' },
  { key: 'notGoingAhead', label: 'Cancelled', tone: 'grey', icon: 'back' },
  { key: 'turnedDown', label: 'Declined', tone: 'red', icon: 'x' },
  { key: 'active', label: 'Active', tone: 'blue', icon: 'swap' },
]

export interface TodayItem {
  readonly key: string
  /**
   * A booking that has not become a movement, or a movement.
   *
   * Both can be late and they are late about different things — a request
   * nobody has reviewed for a month, against an instrument past its return
   * date — so the sentence over the pile has to count them apart.
   */
  readonly kind: 'request' | 'case'
  readonly buckets: readonly BucketKey[]
  /** Finished, and how; or still going. The tiles over All requests. */
  readonly ending: Ending
  /**
   * Where it has got to inside its pile: "Docket to send", "With the
   * approver", "Withdrawn". The one filter under the tiles (`?stage=`), from a
   * closed list in the order a booking meets them (`STAGES`).
   */
  readonly stage: Stage
  readonly href: string
  readonly place: Place
  readonly title: string
  /** The state, in words. See `ui/Row.tsx`. */
  readonly status: string
  /**
   * The city, on its own rather than as the first segment of the identity
   * line. A place is one of the two things a logistics queue is read for, and
   * it was arriving as one more middot-separated string among four. The row
   * draws it with a pin; see `ui/Cues.tsx`.
   */
  readonly where: string | null
  /** Where the movement started, when it is under way. See `ui/Cues.tsx`. */
  readonly from: string | null
  /**
   * Whether that city is where it is, or where it is going.
   *
   * "Being packed · Jodhpur" is a destination and "Free to move · Hyderabad" is
   * where it stands, and until the row said which, a reader had to know the
   * status vocabulary to tell them apart.
   */
  readonly facing: Facing
  readonly identity: string
  readonly aside: string | null
  readonly chip: OneThingChip
  readonly caseId: string | null
  /** When it was promised back, where that promise is still running. */
  readonly promise?: Promise_ | undefined
  /**
   * Days of statutory life left, negative once the wall has gone by, absent
   * where the clock has not started or has stopped.
   *
   * Carried as a fact rather than read back out of `urgency`. The sentence
   * under the Running late tile used to reconstruct its reasons from the sort
   * key, which meant a return promise coming due in three days was reported
   * as "1 near the 180-day limit" -- a different clock, a different problem
   * and a different person to ring.
   */
  readonly statutory?: number | undefined
  /** Lower sorts first. Days of statutory life left, or a large number. */
  readonly urgency: number
  /** When it was raised, and when anything last happened to it — the lists' other two sorts. */
  readonly createdAt: string
  readonly lastActivityAt: string
  /**
   * A return the holder hands to the carrier and records: booked, papered, and
   * waiting on the person next to the box rather than on the desk.
   */
  readonly handOver?: boolean | undefined
  /** The grid's columns: its reference, who it is for, where it goes, what for, which division. */
  readonly ref: string
  readonly caseRef: string | null
  readonly requestor: string
  readonly customer: string | null
  readonly purpose: string
  readonly division: string
  readonly serial: string | null
  /**
   * Where it is in the journey, in the words every screen says (28-Sep): the
   * status, the line under it, whose move it is, the next step and the date.
   * See `stage.ts`. The tabs over Active requests are read off it.
   */
  readonly facts: StageFacts
  /** Who carries it, where a carrier is booked: the Courier filter. */
  readonly courier: string | null
  /** The day the carrier said it would collect, while the box has not gone. */
  readonly pickupDate: string | null
}

/** Statuses where the papers exist and the box has not gone. */

/** Statuses on the way home, or waiting to be sent home. */

/** Statuses where somebody other than Sales Admin has it. */

/** Request statuses that are somebody else's move. */

export interface TodayInput {
  readonly requests: readonly RequestSummary[]
  readonly cases: readonly CaseSummary[]
  readonly chase: readonly ChaseRow[]
  readonly now?: Date | undefined
  /** Each purpose's allowance in days, by its name: "day 78 of 90". */
  readonly allowances?: readonly { readonly name: string; readonly legMaxDurationDays: number | null }[] | undefined
}


/**
 * What state a booking is in, said in the words the desk uses.
 *
 * A request has not become a movement yet, so it has no `Place`; it still has
 * a state, and the row has to say it rather than leaving the reader to infer
 * it from the chip beside it.
 */
const REQUEST_STATE: Readonly<Record<string, string>> = {
  DRAFT: 'Half-written',
  IN_REVIEW: 'With the FAS reviewer',
  RETURNED: 'Sent back to be changed',
  SUBMITTED: 'Waiting on a review',
  AWAITING_STOCK: 'Waiting for a unit',
  VALIDATED: 'Checked, not yet sent on',
  PENDING_APPROVAL: 'With the approver',
  APPROVED: 'Approved',
  REJECTED: 'Declined',
  WITHDRAWN: 'Withdrawn',
  FULFILLED: 'Moving',
}

/**
 * The stages, in the order a booking meets them: the filter under the tiles.
 *
 * The list's own select used to be its order -- eleven entries, each two
 * column names and a direction ("Customer · city, Z to A") -- and it read as
 * a filter that made no sense (Jorja: "the filter should be on the
 * sub-status"). This is that sub-status: one closed list, so every screen
 * that filters by it says the same words, and a stage a screen invents fails
 * to compile rather than appearing in one select only.
 */
export const STAGES = [
  'Waiting on a review',
  'With the FAS reviewer',
  'Sent back to be changed',
  'Waiting for a unit',
  'Checked, not yet sent on',
  'With the approver',
  'Being packed',
  'Pickup request to send',
  'Booking to record',
  'E-way bill to record',
  'Docket to send',
  'Ready to dispatch',
  'With the holder to hand over',
  'On its way',
  'With the customer',
  'Free to move',
  'Waiting on return papers',
  'De-installation to record',
  'Return challan to draw',
  'Coming back',
  'Case to close',
  'On the shelf',
  'Back home',
  'Out of action',
  'Back and closed',
  'Sold',
  'Withdrawn',
  'Declined',
] as const

export type Stage = (typeof STAGES)[number]

/**
 * The heading each stage sits under in the select, so a long list reads as
 * five short ones: a booking, at the desk, out, coming home, finished.
 */
function stageGroup(stage: Stage): string {
  const at = STAGES.indexOf(stage)
  if (at < STAGES.indexOf('Being packed')) return 'Being booked'
  if (at < STAGES.indexOf('With the customer')) return 'Going out'
  if (at < STAGES.indexOf('Waiting on return papers')) return 'Out'
  if (at < STAGES.indexOf('On the shelf')) return 'Coming home'
  return 'Finished'
}

const REQUEST_STAGE: Readonly<Record<string, Stage>> = {
  SUBMITTED: 'Waiting on a review',
  IN_REVIEW: 'With the FAS reviewer',
  RETURNED: 'Sent back to be changed',
  AWAITING_STOCK: 'Waiting for a unit',
  VALIDATED: 'Checked, not yet sent on',
  PENDING_APPROVAL: 'With the approver',
  REJECTED: 'Declined',
  WITHDRAWN: 'Withdrawn',
}

const PLACE_STAGE: Readonly<Record<Place, Stage>> = {
  shelf: 'On the shelf',
  packing: 'Being packed',
  outbound: 'On its way',
  there: 'With the customer',
  free: 'Free to move',
  inbound: 'Coming back',
  home: 'Back home',
  out: 'Out of action',
}

/**
 * Where a movement has got to, from the facts its row carries -- the desk's
 * own gates in the order the API fires them, the same walk as `chipForLeg`
 * without the promise and the chase flags, which say how it is doing rather
 * than where it is.
 */
export function stageOfLeg(leg: CaseLegRow, one: CaseSummary): Stage {
  if (one.status === 'CONVERTED_TO_SALE') return 'Sold'
  if (one.status === 'CLOSED') return 'Back and closed'
  if (leg.status === 'RETURN_REQUESTED') {
    if (one.returnDocumentsMissing.length) return 'Waiting on return papers'
    if (leg.installedAt && !leg.deInstalledAt) return 'De-installation to record'
    return 'Return challan to draw'
  }
  if (isOnTheDesk(leg.status)) {
    if (!leg.carrierToken && leg.challanNumber && !leg.pickupFormDrawn) return 'Pickup request to send'
    if (!leg.carrierToken) return 'Booking to record'
    if (leg.ewayBillRequired && !leg.ewayBillNumber) return 'E-way bill to record'
    if (!leg.docketSentAt) return 'Docket to send'
    if (waitsOnTheHolder(leg) === 'record') return 'With the holder to hand over'
    return 'Ready to dispatch'
  }
  if (leg.status === 'GRN_RECORDED') return 'Case to close'
  return PLACE_STAGE[placeOfLeg(leg.status, leg)]
}

/** A booking's stage, from its status. One the list never shows reads as being booked. */
export function stageOfRequest(status: string): Stage {
  return REQUEST_STAGE[status] ?? 'Checked, not yet sent on'
}

/**
 * The stage select's choices: only the stages the rows in front of it have,
 * in the order a booking meets them, each with how many.
 *
 * Within To ship that is four or five entries a person recognises as the
 * pile's own steps, rather than every stage there is.
 */
export function stageChoices(
  rows: readonly { readonly stage: Stage }[],
): { value: string; label: string; group: string }[] {
  const counted = new Map<Stage, number>()
  for (const row of rows) counted.set(row.stage, (counted.get(row.stage) ?? 0) + 1)
  return STAGES.filter((stage) => counted.has(stage)).map((stage) => ({
    value: stage,
    label: `${stage} (${counted.get(stage) ?? 0})`,
    group: stageGroup(stage),
  }))
}

export function todayItems(input: TodayInput): TodayItem[] {
  const now = input.now ?? new Date()
  const flagged = new Map(input.chase.map((row) => [row.caseId, row]))
  const onwards = onwardsByCase(input.requests)
  const allowanceOf = (name: string) => input.allowances?.find((one) => one.name === name)?.legMaxDurationDays ?? null
  const items: TodayItem[] = []

  for (const request of input.requests) {
    const buckets: BucketKey[] = []
    if (request.status === 'SUBMITTED') buckets.push('toCheck')
    // Sent back is with its owner, and still going: All requests counts it active.
    else if (REQUEST_WITH_OTHERS.includes(request.status as RequestStatus) || request.status === 'RETURNED')
      buckets.push('withOthers')
    // Declined or withdrawn: over, and on the dashboard as such. A fulfilled
    // one is not here at all -- its case is.
    else if (request.status === 'REJECTED' || request.status === 'WITHDRAWN') buckets.push('done')
    if (!buckets.length) continue

    /**
     * A booking nobody has moved is late, the same as an instrument nobody has
     * sent back.
     *
     * REQ-2026-00033 sat for thirty-one days waiting for a unit that never
     * freed. Its row said "31 days" — and nothing else did. It was not on the
     * chase board, not in Running late, and the requestor's side said only
     * "with Sales Admin · checking", which after a month is a lie of omission.
     * A week is the line: longer than that and somebody has to be told, not
     * merely able to find out.
     */
    const waiting = elapsedDays(request.submittedAt ?? request.createdAt, now) ?? 0
    if (waiting >= THRESHOLDS.deskStale && !buckets.includes('done')) buckets.push('late')

    const line = request.lines[0]
    const more = request.lines.length - 1
    items.push({
      key: `request:${request.id}`,
      kind: 'request',
      buckets,
      ending: request.status === 'REJECTED' ? 'turnedDown' : request.status === 'WITHDRAWN' ? 'notGoingAhead' : 'active',
      stage: stageOfRequest(request.status),
      href: paths.review(request.id),
      // Declined or withdrawn, it never left the shelf.
      place: request.status === 'REJECTED' || request.status === 'WITHDRAWN' ? 'shelf' : 'packing',
      title: line ? `${line.description}${more > 0 ? ` + ${more} more` : ''}` : request.requestRef,
      status: REQUEST_STATE[request.status] ?? 'Being booked',
      where: request.shipTo?.city ?? request.city,
      // Only a unit standing at a customer says where it starts; the shelf is every booking's.
      from: request.lines.find((line) => line.pickedFrom?.inField)?.pickedFrom?.city ?? null,
      facing: 'to',
      // Who asked. The customer is the table's column and the review's first line; on the
      // row it was the longest thing, in capitals, cut off halfway through.
      identity: request.requestor,
      aside: request.requestRef,
      chip: oneThingForRequest(request, 'SALES_ADMIN', now),
      caseId: request.demoCaseId,
      createdAt: request.createdAt,
      lastActivityAt: request.lastActivityAt,
      ref: request.requestRef,
      caseRef: request.caseRef ?? null,
      requestor: request.requestor,
      customer: shortPlaceName(request.shipTo?.name ?? request.customer) || null,
      purpose: request.categoryName,
      division: request.division,
      serial: null,
      facts: factsOfRequest(request, now, { allowanceDays: allowanceOf(request.categoryName) }),
      courier: null,
      pickupDate: null,
      // A stuck one sorts above a fresh one: thirty-one days of waiting is
      // more urgent than this morning's, and the pile is read top-down.
      urgency: (request.status === 'SUBMITTED' ? 100 : 400) - Math.min(waiting, 90),
    })
  }

  for (const one of input.cases) {
    const leg = liveLeg(one.legs)
    if (!leg) continue
    const closed = one.status === 'CLOSED' || one.status === 'CONVERTED_TO_SALE'
    const row = flagged.get(one.id)

    const buckets: BucketKey[] = []
    // Booked, papered, and the holder's to hand over and record: not the desk's pile.
    const handOver = waitsOnTheHolder(leg) === 'record'
    // Finished, and an onward booking already raised for it: that waits on its approver.
    const onward = leg.status === 'RELEASED' ? onwards.get(one.id) : undefined
    if (closed) buckets.push('done')
    else if (onward) buckets.push('withOthers')
    else if (isOnTheDesk(leg.status)) buckets.push(handOver ? 'withOthers' : 'toShip')
    else if (isComingBackForDesk(leg.status)) buckets.push('comingBack')
    else if (isWithOthers(leg.status)) buckets.push('withOthers')

    /*
     * Late is three things, not one: a chase flag, the statutory wall in
     * sight, or the return promise coming due. The third is the one that
     * bites first and was not being counted at all.
     */
    const promise = promiseOf(leg, one, now)
    const late =
      row?.severity === 'RED' ||
      (one.caseClock.started && !one.caseClock.stopped && one.caseClock.remainingDays <= 30) ||
      (promise ? promise.overdue || promise.daysLeft <= PROMISE_WARNING_DAYS : false)
    if (late && !closed) buckets.push('late')
    if (!buckets.length) continue

    const place = placeOfLeg(leg.status, leg)
    items.push({
      key: `case:${one.id}`,
      kind: 'case',
      buckets,
      ending: closed ? 'done' : 'active',
      stage: stageOfLeg(leg, one),
      href: onTheDesk(leg) ? paths.move(leg.id) : paths.case(one.id),
      place,
      title: withTheRest(one.instrument, leg.unitCount),
      status: look(place).word,
      where: cityOnTheRow(placeRole(place), leg, one.currentCity ?? shortPlaceName(one.currentlyAt) ?? null),
      from: startWorthSaying(leg),
      facing: placeRole(place),
      identity: [one.requestor, one.serialNumber].filter(Boolean).join(' · '),
      aside: leg.challanNumber ?? one.caseRef,
      chip: chipForLeg(leg, one, row, now, onward),
      caseId: one.id,
      createdAt: one.createdAt,
      lastActivityAt: one.lastActivityAt,
      ref: leg.challanNumber ?? one.caseRef,
      caseRef: one.caseRef,
      requestor: one.requestor,
      // Whoever has it, or is getting it: the far end on the way out, the near one coming home.
      customer: shortPlaceName(leg.direction === 'RETURN' ? leg.from : leg.to) || null,
      purpose: one.categoryName,
      division: one.division,
      serial: one.serialNumber,
      facts: factsOfLeg(leg, one, { onward: onward ?? null, allowanceDays: allowanceOf(one.categoryName), now }),
      courier: leg.carrierCode ? carrierName(leg.carrierCode) : null,
      pickupDate: leg.dispatchedAt ? null : leg.pickupDate,
      ...(handOver ? { handOver } : {}),
      ...(promise ? { promise } : {}),
      ...(one.caseClock.started && !one.caseClock.stopped ? { statutory: one.caseClock.remainingDays } : {}),
      // A promise already broken sorts above a statutory clock with weeks on it.
      urgency: promise
        ? Math.min(promise.daysLeft, one.caseClock.started && !one.caseClock.stopped ? one.caseClock.remainingDays : 300)
        : one.caseClock.started && !one.caseClock.stopped
          ? one.caseClock.remainingDays
          : 300,
    })
  }

  return items.sort((a, b) => a.urgency - b.urgency)
}

/**
 * Why the Running late pile is late, counted three ways.
 *
 * A promised return date that has gone by and a statutory limit closing in are
 * different problems, so they are counted separately — rolled into one number
 * the tile read as a GST problem when it was usually somebody who had not sent
 * an instrument back.
 *
 * And a case *past* the 180-day limit is counted apart from one approaching
 * it, which is the whole point of this function existing in the domain. It
 * used to say "1 near the 180-day limit" for a case fifty-one days over,
 * because the test was `urgency <= 30` and a negative number satisfies it.
 * Near and past are not degrees of the same thing: near is a date to work
 * towards, past is Finance raising a tax invoice.
 */
export function lateDetail(items: readonly TodayItem[]): string {
  // Only the pile this sentence sits under, whoever hands the items over.
  const late = items.filter((item) => item.buckets.includes('late'))

  /*
   * Counted from the same facts that put a row in the pile, not from the sort
   * key. There are four rules and this used to count three of them through
   * `urgency`, so a case flagged red on the chase board with no promise and no
   * statutory clock in sight fell between them: on a scenario database the
   * tile read **6** directly over the words **"Nothing is late."**
   *
   * The remainder is computed rather than given a rule of its own, so the
   * parts add up to the number above them whatever a later rule does.
   */
  const broken = late.filter((item) => item.promise?.overdue).length
  const soon = late.filter((item) => item.promise && !item.promise.overdue).length
  const over = late.filter((item) => !item.promise && item.statutory !== undefined && item.statutory < 0).length
  const near = late.filter(
    (item) => !item.promise && item.statutory !== undefined && item.statutory >= 0 && item.statutory <= THRESHOLDS.statutoryWarn,
  ).length
  /**
   * A booking nobody has moved, counted apart from an instrument nobody has
   * sent back. REQ-2026-00033 waited thirty-one days for a unit and appeared
   * in no count at all -- its row said "31 days" and nothing else did.
   */
  const stuck = late.filter((item) => item.kind === 'request').length
  const flagged = Math.max(0, late.length - broken - soon - over - near - stuck)

  const parts: string[] = []
  if (broken) parts.push(`${broken} past the return date`)
  if (soon) parts.push(`${soon} due back within the week`)
  if (over) parts.push(`${over} past the 180-day limit`)
  if (near) parts.push(`${near} near the 180-day limit`)
  if (stuck) parts.push(`${stuck} stuck at the desk`)
  if (flagged) parts.push(`${flagged} flagged to chase`)
  return parts.length ? `${parts.join(' · ')}.` : 'Nothing is late.'
}

/** A movement whose next step is taken at the desk opens at the desk. */
function onTheDesk(leg: CaseLegRow): boolean {
  return opensAtTheDesk(leg.status)
}

/**
 * A movement's first unit, and how many more travel with it.
 *
 * A booking can carry two units from one pickup point, and the case is headed
 * by the first: the desk's row for the dPCR pair read "DG-200 DROPLET
 * GENERATOR" alone while the challan listed the reader beside it.
 */
export function withTheRest(first: string, unitCount: number | undefined): string {
  const more = (unitCount ?? 1) - 1
  return more > 0 ? `${first} + ${more} more` : first
}

/**
 * Onward bookings raised and not yet approved, by the case they move on.
 *
 * Until its approval there is no movement, so the released one it will take
 * over is still the row -- and it said "Decide where it goes next" beside the
 * booking that had decided it.
 */
export function onwardsByCase(requests: readonly RequestSummary[]): Map<string, RequestSummary> {
  const out = new Map<string, RequestSummary>()
  for (const request of requests) {
    if (!request.isOnwardLeg || !request.demoCaseId) continue
    if (!REQUEST_NOT_YET_MOVING.includes(request.status as RequestStatus)) continue
    if (!out.has(request.demoCaseId)) out.set(request.demoCaseId, request)
  }
  return out
}

/**
 * What this movement is waiting for, in the order the API's own gates fire:
 * the e-way bill number, then the docket, then Part B of the bill.
 */
export function chipForLeg(
  leg: CaseLegRow,
  one: CaseSummary,
  row: ChaseRow | undefined,
  now: Date = new Date(),
  /** An onward booking raised for it and not yet approved. */
  onward?: RequestSummary | undefined,
): OneThingChip {
  const worst = row?.flags.find((flag) => flag.severity === 'RED') ?? row?.flags[0]

  /*
   * A broken promise outranks everything else a row could say. The desk is
   * not going to act on "with Arjun Pike" when the date he gave passed
   * nine days ago.
   */
  const promise = promiseOf(leg, one, now)
  if (promise && (promise.overdue || promise.daysLeft <= PROMISE_WARNING_DAYS)) {
    /*
     * Which date, not just "the return date".
     *
     * A day past the requestor's own word to a customer and a day past the
     * category's allowance are two different phone calls. The chip says which
     * one has gone, and the hover says the other date where there is one.
     */
    const owed = promise.kind === 'planned' ? 'the promised return' : 'the demo allowance'
    const also = promise.otherDate
      ? ` The ${promise.otherKind === 'planned' ? 'requestor said' : 'allowance runs to'} ${formatDate(promise.otherDate)}.`
      : ''
    return {
      text: promise.overdue
        ? `${-promise.daysLeft} days past ${owed}`
        : promise.daysLeft === 0
          ? `Due back today — ${owed}`
          : `Due back in ${promise.daysLeft} days`,
      tone: promise.overdue ? 'red' : 'yellow',
      icon: 'clock',
      title: `Owed back on ${formatDate(promise.dueDate)}, which is ${promiseWords(promise).whose}.${also}`,
    }
  }

  if (leg.status === 'RETURN_REQUESTED') {
    const missing = one.returnDocumentsMissing
    if (missing.length) {
      // One paper is worth naming. Two names truncate to nothing useful, so
      // the count goes on the chip and the names go on the movement.
      const first = missing[0]?.label ?? 'a paper'
      const labels = missing.map((paper) => paper.label).join(' and ')
      return {
        text: missing.length === 1 ? `Waiting on the ${lower(first)}` : `Waiting on ${missing.length} papers`,
        tone: 'yellow',
        icon: 'doc',
        title: `Waiting on ${labels}`,
      }
    }
    if (leg.installedAt && !leg.deInstalledAt) {
      return { text: 'Record the de-installation', tone: 'yellow', icon: 'bang' }
    }
    return { text: 'Draw the return challan', tone: 'yellow', icon: 'bang' }
  }

  if (isOnTheDesk(leg.status)) {
    // Asked before booked: the request is what the carrier answers with a token.
    if (!leg.carrierToken && leg.challanNumber && !leg.pickupFormDrawn) {
      return { text: 'Send the pickup request', tone: 'yellow', icon: 'mail' }
    }
    if (!leg.carrierToken) return { text: 'Record the booking', tone: 'yellow', icon: 'bang' }
    // The e-way bill's number before the docket; its paper may follow — see `deskStep`.
    if (leg.ewayBillRequired && !leg.ewayBillNumber) {
      return { text: 'Record the e-way bill', tone: 'red', icon: 'bang' }
    }
    if (!leg.docketSentAt) return { text: 'Send the docket', tone: 'yellow', icon: 'mail' }
    if (waitsOnTheHolder(leg) === 'record') return { text: `with ${one.requestor} · to hand over`, tone: 'blue', icon: 'truck' }
    return { text: 'Record the dispatch', tone: 'green', icon: 'truck' }
  }

  if (leg.status === 'GRN_RECORDED') return { text: 'Close the case', tone: 'green', icon: 'tick' }
  if (leg.status === 'RELEASED' && onward) {
    const to = onward.shipTo?.city ?? onward.city
    const who = onward.currentStep?.names ?? onward.approver
    return {
      text: [to ? `Going on to ${to}` : 'Going on', who ? `with ${who}` : null].filter(Boolean).join(' · '),
      tone: 'blue',
      icon: 'arrowR',
    }
  }
  if (leg.status === 'RELEASED') return { text: 'Decide where it goes next', tone: 'yellow', icon: 'swap' }
  if (leg.cancellationRequestedAt) return { text: `${one.requestor} asked to cancel`, tone: 'red', icon: 'bang' }

  if (worst) {
    return { text: short(worst.headline), tone: worst.severity === 'RED' ? 'red' : 'yellow', icon: 'clock', title: worst.detail }
  }

  return { text: `with ${one.requestor}`, tone: 'blue', icon: 'clock' }
}

function short(text: string, max = 52): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

/** "Field service report for the de-installation" reads better mid-sentence. */
function lower(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1)
}

// ---- the words above the piles ---------------------------------------------

const SPELLED = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']

export function spell(n: number): string {
  return SPELLED[n] ?? String(n)
}

export function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** The heading is a fact, and it is the first thing read. */
/**
 * The heading, which is the first thing read and so may not lie.
 *
 * An empty list and a list that has not arrived look identical from here, and
 * "Nothing is waiting on you." over five noughts is a false all-clear -- a
 * person can read it and walk away before the answer lands.
 */
export function todayHeading(items: readonly TodayItem[], loading = false): string {
  if (loading) return 'Counting what is waiting on you.'

  const inBucket = (key: BucketKey) => items.filter((item) => item.buckets.includes(key)).length
  const toCheck = inBucket('toCheck')
  const toShip = inBucket('toShip')
  const comingBack = inBucket('comingBack')

  const parts: string[] = []
  if (toCheck) parts.push(`${spell(toCheck)} to check.`)
  if (toShip) parts.push(`${spell(toShip)} to ship.`)
  if (parts.length) return parts.join(' ')
  if (comingBack) return `Nothing to check or ship. ${spell(comingBack)} coming back.`
  return 'Nothing is waiting on you.'
}

/**
 * The grid's own order before a header is pressed: what is the desk's to do
 * first, then whatever was touched most recently. "With others" is the one
 * pile that is not the desk's, so it waits below.
 */
export function todayOrder(a: TodayItem, b: TodayItem): number {
  const mine = (item: TodayItem) =>
    item.buckets.includes('done') ? 2 : item.buckets.some((bucket) => bucket !== 'withOthers') ? 0 : 1
  return mine(a) - mine(b) || b.lastActivityAt.localeCompare(a.lastActivityAt)
}

/**
 * The sentence on each tile: what is under it, before it is opened.
 *
 * Computed from the rows in the pile, and said when the pile is empty, so a
 * nought never stands over nothing at all.
 */
export function todayTileDetail(key: BucketKey, items: readonly TodayItem[], loading = false): string {
  const pile = items.filter((item) => item.buckets.includes(key))
  if (loading) return ''
  if (!pile.length) {
    return {
      toCheck: 'Nothing is waiting for a review.',
      toShip: 'Nothing has papers and no wheels.',
      comingBack: 'Nothing is on its way home.',
      late: 'Nothing is late.',
      withOthers: 'Nothing is out.',
      done: 'Opened when you ask for it.',
    }[key]
  }
  if (key === 'toCheck') {
    const first = [...pile].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
    return first ? `Oldest is from ${first.requestor}.` : ''
  }
  if (key === 'toShip') {
    const ready = pile.filter((item) => item.chip.text === 'Record the dispatch').length
    return ready ? `${ready} ready to go out.` : 'Each one is waiting on a paper or a booking.'
  }
  if (key === 'comingBack') {
    const papers = pile.filter((item) => item.chip.text.startsWith('Waiting on')).length
    const close = pile.filter((item) => item.chip.text === 'Close the case').length
    const parts: string[] = []
    if (papers) parts.push(`${papers} waiting on papers`)
    if (close) parts.push(`${close} to close`)
    return parts.length ? `${parts.join(' · ')}.` : 'On their way back to Chennai.'
  }
  if (key === 'late') return lateDetail(pile)
  if (key === 'withOthers') {
    const sentBack = pile.filter((item) => item.stage === 'Sent back to be changed').length
    const approvers = pile.filter((item) => item.kind === 'request').length - sentBack
    const handing = pile.filter((item) => item.handOver).length
    const out = pile.length - approvers - sentBack - handing
    const parts: string[] = []
    if (approvers) parts.push(`${approvers} with approvers`)
    if (sentBack) parts.push(`${sentBack} sent back to be changed`)
    if (handing) parts.push(`${handing} for the holder to hand over`)
    if (out) parts.push(`${out} out on demo`)
    return parts.length ? `${parts.join(' · ')}.` : ''
  }
  const closed = pile.filter((item) => item.kind === 'case').length
  const stopped = pile.length - closed
  const parts: string[] = []
  if (closed) parts.push(`${closed} back and closed`)
  if (stopped) parts.push(`${stopped} declined or withdrawn`)
  return `${parts.join(' · ')}.`
}

/**
 * Under Active requests' heading: the pile with no tile, said once.
 *
 * With others is never the desk's move, so it is a sentence rather than a
 * tile -- but it is still most of what is out, and a dashboard that stopped
 * saying so would read as if nothing were.
 */
export function othersLine(items: readonly TodayItem[]): string {
  const n = items.filter((item) => item.buckets.includes('withOthers')).length
  return n ? `${n} with others: ${todayTileDetail('withOthers', items)}` : ''
}

/** The sentence on each tile over All requests. */
export function endingDetail(key: Ending, items: readonly TodayItem[], loading = false): string {
  if (loading) return ''
  const pile = items.filter((item) => item.ending === key)
  if (key === 'done') {
    if (!pile.length) return 'Nothing has come all the way round yet.'
    const sold = pile.filter((item) => item.stage === 'Sold').length
    const home = pile.length - sold
    return `${[home ? `${home} back and closed` : '', sold ? `${sold} sold to the customer` : ''].filter(Boolean).join(' · ')}.`
  }
  if (key === 'notGoingAhead') {
    return pile.length ? `Withdrawn by whoever raised ${pile.length === 1 ? 'it' : 'them'}.` : 'Nothing has been withdrawn.'
  }
  if (key === 'turnedDown') return pile.length ? 'Each with the reason it was given.' : 'Nothing has been declined.'
  if (!pile.length) return 'Nothing is under way.'
  const desk = pile.filter((item) => item.buckets.some((b) => b === 'toCheck' || b === 'toShip' || b === 'comingBack')).length
  const others = pile.length - desk
  return `${[desk ? `${desk} with the desk` : '', others ? `${others} with others` : ''].filter(Boolean).join(' · ')}.`
}

/** All requests' own order: whatever moved last on top, because it is the record rather than the work. */
export function allRequestsOrder(a: TodayItem, b: TodayItem): number {
  return b.lastActivityAt.localeCompare(a.lastActivityAt) || b.createdAt.localeCompare(a.createdAt)
}

const ENDING_WORDS: Readonly<Record<Ending, string>> = {
  done: 'Done',
  notGoingAhead: 'Cancelled',
  turnedDown: 'Declined',
  active: 'Active',
}

export const REQUEST_CSV_HEADERS = [
  'Reference',
  'Case',
  'Instrument',
  'Serial',
  'Customer',
  'City',
  'Requestor',
  'Purpose',
  'Division',
  'Ending',
  'Status',
  'Stage',
  'Next',
  'Raised',
  'Last activity',
] as const

/**
 * What the export writes: the rows on screen, one line each, in the words the
 * table says them -- the status, the step the filter names and the desk's next
 * step -- and dates as the app prints them.
 */
export function requestCsvRows(items: readonly TodayItem[]): string[][] {
  return items.map((item) => [
    item.ref,
    item.caseRef ?? '',
    item.title,
    item.serial ?? '',
    item.customer ?? '',
    item.where ?? '',
    item.requestor,
    item.purpose,
    item.division,
    ENDING_WORDS[item.ending],
    item.facts.status,
    stepWord(item.facts.key),
    deskNext(item.facts),
    formatDate(item.createdAt),
    formatDate(item.lastActivityAt),
  ])
}

/** Everything the desk might type to find a row. */
export function todaySearchText(item: TodayItem): string {
  return [item.ref, item.caseRef, item.title, item.serial, item.requestor, item.customer, item.where, item.from, item.purpose]
    .filter(Boolean)
    .join(' ')
}
