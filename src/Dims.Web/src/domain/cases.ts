/**
 * Every case, in four buckets, and the words that go above them.
 *
 * The screen this replaces was a twenty-column table with a status filter, and
 * the only question it answered quickly was "is this row the one I typed into
 * the search box". The four buckets answer the question people actually bring
 * to a case list — going out, out, coming home, done — and the detail sentence
 * on each tile says what is inside it without opening it.
 *
 * Pure, and here rather than in the screen, for the reason `today.ts` gives:
 * collapsing twenty-three leg statuses into four piles is exactly the mapping
 * that must not drift between Today, this list and the chase board. The chip
 * is `chipForLeg` itself, shared rather than copied.
 */

import type { CaseSummary, ChaseRow, CaseLegRow, RequestSummary } from '../api/client'
import { stageOfLeg, type StageFacts } from './stage'
import { paths } from '../app/routes'
import { formatDate } from '../lib/format'
import { liveLeg } from './journey/legs'
import { shortPlaceName } from './journey/names'
import type { OneThingChip } from './oneThing'
import { cityOnTheRow, look, placeOfLeg, placeRole, startWorthSaying, type Facing, type Place } from './place'
import { chipForLeg, spell, withTheRest } from './today'
import {
  isAtCustomer,
  isCaseShut,
  isComingBackForDesk,
  isOnTheDesk,
  isOnTheRoad,
  isShut,
  opensAtTheDesk,
} from './journey/status'

export type CaseBucketKey = 'goingOut' | 'out' | 'comingBack' | 'closed'

/** A leg that was cancelled or refused never says where a case is. */
/** The papers exist and the box has not gone. */
/** Heading home, or waiting to be sent home. */
/** A case that is over. */

const NOTHING: OneThingChip = { text: 'No movement on it', tone: 'grey', icon: 'tick' }

export interface CaseRow {
  readonly key: string
  readonly caseId: string
  readonly bucket: CaseBucketKey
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
  /**
   * Every challan the case has drawn, in the order they were drawn, a cancelled
   * one left out. The row said only the live movement's (27-Sep-2026, Jorja:
   * "show all challan numbers at row level"), and a round trip is two.
   */
  readonly challans: readonly string[]
  readonly chip: OneThingChip
  /** Chased red, or inside the last month of statutory life. */
  readonly late: boolean
  /** Lower sorts first: days of statutory life left, or a large number. */
  readonly urgency: number
  readonly one: CaseSummary
  readonly leg: CaseLegRow | null
  /** Whoever has it or is getting it: the far end on the way out, the near one coming home. */
  readonly customer: string | null
  /** Where it is in the journey, in the words every screen says (28-Sep). See `stage.ts`. */
  readonly facts: StageFacts | null
  /**
   * The challans a row lists: every one drawn, and the return still to come
   * where the demo is due back or over and no return challan exists -- "RET/--
   * to arrange" -- so a round trip reads as two lines before it is one.
   */
  readonly challanLines: readonly { readonly number: string; readonly pending: boolean }[]
}

export function isCancelledLeg(leg: CaseLegRow): boolean {
  return isShut(leg.status)
}

/** The leg that says where the instrument is. A cancelled one never does. */
export function liveOpenLeg(legs: readonly CaseLegRow[]): CaseLegRow | undefined {
  return liveLeg(legs.filter((leg) => !isCancelledLeg(leg)))
}

export function isClosed(one: Pick<CaseSummary, 'status'>): boolean {
  return isCaseShut(one.status)
}

/** Back at Chennai and checked in, with the case still open. */
export function canCloseCase(one: Pick<CaseSummary, 'status'>, leg: CaseLegRow | null | undefined): boolean {
  return !isClosed(one) && leg?.status === 'GRN_RECORDED'
}

/**
 * Whether the next step on this movement is taken at the dispatch desk, where
 * the case page sends the reader rather than trying to be a second desk.
 *
 * This used to leave GRN_RECORDED out while `today.ts` put it in, so the same
 * case linked to the movement page from one board and to the case page from
 * another. The movement page wins: it is where the GRN was just recorded, and
 * where its own toast says "Close the case next".
 */
export function onTheDispatchDesk(leg: CaseLegRow | null | undefined): boolean {
  if (!leg) return false
  return opensAtTheDesk(leg.status)
}

function bucketOf(one: CaseSummary, leg: CaseLegRow | null): CaseBucketKey {
  if (isClosed(one)) return 'closed'
  if (!leg) return 'goingOut'
  if (isComingBackForDesk(leg.status)) return 'comingBack'
  if (leg.direction === 'RETURN') return 'comingBack'
  if (isAtCustomer(leg.status)) return 'out'
  return 'goingOut'
}

function closedChip(one: CaseSummary): OneThingChip {
  if (one.status === 'CONVERTED_TO_SALE') return { text: 'Sold to the customer', tone: 'grey', icon: 'tick' }
  if (one.legs.some((leg) => leg.grnRecordedAt)) return { text: 'Received back', tone: 'grey', icon: 'tick' }
  return { text: 'Written off', tone: 'grey', icon: 'x' }
}

export function caseRows(input: {
  cases: readonly CaseSummary[]
  chase: readonly ChaseRow[]
  allowances?: readonly { readonly name: string; readonly legMaxDurationDays: number | null }[] | undefined
  /** Onward bookings raised and not yet approved, by case. */
  onwards?: ReadonlyMap<string, RequestSummary> | undefined
  now?: Date | undefined
}): CaseRow[] {
  const flagged = new Map(input.chase.map((row) => [row.caseId, row]))
  const now = input.now ?? new Date()
  const allowanceOf = (name: string) => input.allowances?.find((one) => one.name === name)?.legMaxDurationDays ?? null
  const rows: CaseRow[] = []

  for (const one of input.cases) {
    const leg = liveOpenLeg(one.legs) ?? null
    const bucket = bucketOf(one, leg)
    const flag = flagged.get(one.id)
    const clock = one.caseClock
    const running = clock.started && !clock.stopped
    const closed = bucket === 'closed'
    const challans = one.legs
      .filter((each) => !isCancelledLeg(each))
      .map((each) => each.challanNumber)
      .filter((number): number is string => Boolean(number))

    const facts = leg
      ? stageOfLeg(leg, one, { onward: input.onwards?.get(one.id) ?? null, allowanceDays: allowanceOf(one.categoryName), now })
      : null
    const returning = one.legs.some((each) => each.direction === 'RETURN' && !isCancelledLeg(each))
    const due = facts && ['D3', 'D4', 'E1'].includes(facts.key)
    const waiting = one.legs.some((each) => each.direction === 'RETURN' && !isCancelledLeg(each) && !each.challanNumber)
    const challanLines = [
      ...challans.map((number) => ({ number, pending: false })),
      ...(!returning && due ? [{ number: 'RET/— to arrange', pending: true }] : []),
      ...(waiting ? [{ number: 'RET/— pending', pending: true }] : []),
    ]

    rows.push({
      key: one.id,
      caseId: one.id,
      bucket,
      href: paths.case(one.id),
      place: leg ? placeOfLeg(leg.status, leg) : 'out',
      title: withTheRest(one.instrument, leg?.unitCount),
      status: look(leg ? placeOfLeg(leg.status, leg) : 'out').word,
      where: cityOnTheRow(
        placeRole(leg ? placeOfLeg(leg.status, leg) : 'out'),
        leg,
        one.currentCity ?? shortPlaceName(one.currentlyAt) ?? null,
      ),
      from: startWorthSaying(leg),
      facing: placeRole(leg ? placeOfLeg(leg.status, leg) : 'out'),
      // The case's own reference is the table's first column and the search's; the row names
      // the person and the unit.
      identity: [one.requestor, one.serialNumber].filter(Boolean).join(' · '),
      aside: challans.length ? challans.join(' · ') : null,
      challans,
      chip: closed ? closedChip(one) : leg ? chipForLeg(leg, one, flag) : NOTHING,
      late: !closed && (flag?.severity === 'RED' || (running && clock.remainingDays <= 30)),
      urgency: closed ? 900 : running ? clock.remainingDays : 300,
      one,
      leg,
      customer:
        (leg ? shortPlaceName(leg.direction === 'RETURN' ? leg.from : leg.to) : shortPlaceName(one.currentlyAt)) ||
        null,
      facts,
      challanLines,
    })
  }

  return rows.sort(caseOrder)
}

/** Late first, then whatever has least statutory life left: the order the desk chases in. */
export function caseOrder(a: CaseRow, b: CaseRow): number {
  return a.late === b.late ? a.urgency - b.urgency : a.late ? -1 : 1
}

/** The four piles, as the grid's Status filter. Closed is loaded only when it is asked for. */
export const CASE_PILES: readonly {
  readonly key: CaseBucketKey
  readonly label: string
  readonly tone: 'blue' | 'green' | 'yellow' | 'grey'
  readonly icon: 'truck' | 'building' | 'home' | 'tick'
}[] = [
  { key: 'goingOut', label: 'Going out', tone: 'blue', icon: 'truck' },
  { key: 'out', label: 'Out on demo', tone: 'green', icon: 'building' },
  { key: 'comingBack', label: 'Coming back', tone: 'yellow', icon: 'home' },
  { key: 'closed', label: 'Closed', tone: 'grey', icon: 'tick' },
]

/**
 * What the search box searches: the references a person actually has to hand
 * -- a challan off a paper, a serial off a label, an e-way bill or a waybill
 * off a courier's slip -- plus who, where and what for.
 */
export function caseSearchText(row: CaseRow): string {
  const one = row.one
  return [
    one.caseRef,
    one.instrument,
    one.serialNumber,
    one.requestor,
    one.currentlyAt,
    one.currentCity,
    one.categoryName,
    ...one.legs.flatMap((leg) => [leg.challanNumber, leg.ewayBillNumber, leg.awbNumber, leg.to, leg.toCity]),
  ]
    .filter(Boolean)
    .join(' ')
}

// ---- the words above the buckets -------------------------------------------

/** The heading is a fact, and it is the first thing read. */
export function caseHeading(rows: readonly CaseRow[], loading = false): string {
  if (loading) return 'Counting what is out.'

  const open = rows.filter((row) => row.bucket !== 'closed')
  if (!open.length) return 'Nothing is out.'
  const late = open.filter((row) => row.late).length
  return `${spell(open.length)} open.${late ? ` ${late} running late.` : ''}`
}

function sentence(parts: readonly string[], fallback: string): string {
  return parts.length ? `${parts.join(' · ')}.` : fallback
}

/** One computed sentence per tile: what is in it, or what would be. */
export function bucketDetail(key: CaseBucketKey, rows: readonly CaseRow[]): string {
  const legs = rows.map((row) => row.leg)
  const count = (test: (leg: CaseLegRow) => boolean) => legs.filter((leg) => leg && test(leg)).length

  switch (key) {
    case 'goingOut': {
      if (!rows.length) return 'Nothing is on its way out.'
      const desk = count((leg) => isOnTheDesk(leg.status))
      const road = count((leg) => leg.status === 'DISPATCHED')
      return sentence(
        [desk ? `${desk} with papers` : '', road ? `${road} on the road` : ''].filter(Boolean),
        'Each one is waiting on a paper or a booking.',
      )
    }
    case 'out': {
      if (!rows.length) return 'Nothing is at a customer.'
      const installed = count((leg) => Boolean(leg.installedAt))
      const waiting = rows.length - installed
      return sentence(
        [installed ? `${installed} installed` : '', waiting ? `${waiting} not installed yet` : ''].filter(Boolean),
        'All of them are at a customer.',
      )
    }
    case 'comingBack': {
      if (!rows.length) return 'Nothing is coming home.'
      const route = count((leg) => leg.status === 'RELEASED')
      const papers = rows.filter((row) => row.one.returnDocumentsMissing.length > 0).length
      const road = count((leg) => isOnTheRoad(leg.status))
      const close = count((leg) => leg.status === 'GRN_RECORDED')
      return sentence(
        [
          route ? `${route} to route` : '',
          papers ? `${papers} waiting on papers` : '',
          road ? `${road} on the road` : '',
          close ? `${close} to close` : '',
        ].filter(Boolean),
        'On their way back to Chennai.',
      )
    }
    case 'closed': {
      if (!rows.length) return 'Nothing has closed yet.'
      const sold = rows.filter((row) => row.one.status === 'CONVERTED_TO_SALE').length
      const back = rows.filter(
        (row) => row.one.status !== 'CONVERTED_TO_SALE' && row.one.legs.some((leg) => leg.grnRecordedAt),
      ).length
      const off = rows.length - sold - back
      return sentence(
        [back ? `${back} received back` : '', off ? `${off} written off` : '', sold ? `${sold} sold` : ''].filter(Boolean),
        'All of them are done.',
      )
    }
  }
}

// ---- one leg, in words -----------------------------------------------------

/**
 * A movement's heading on the desk: which hop, which way, its challan.
 * "Leg 2 of 3 · Onward to Patna · DEMO/031/26". A single hop is just its way.
 */
export function legHeadline(leg: CaseLegRow): string {
  return `${hopLine(leg)} · ${leg.challanNumber ?? 'no challan yet'}`
}

/**
 * Which hop of the journey this is, in the desk's words: "Leg 2 of 3 · Onward
 * to Patna". Counts the legs that carried something, so a cancelled one does
 * not make the next "leg 3". Never on the requestor's side, whose words are
 * Forward and Return and nothing else.
 */
export function hopLine(leg: Pick<CaseLegRow, 'direction' | 'isOnward' | 'hop' | 'hops' | 'toCity' | 'to'>): string {
  const where = leg.toCity ?? shortPlaceName(leg.to)
  const way = leg.direction === 'RETURN' ? 'Return to Chennai' : `${leg.isOnward ? 'Onward' : 'Forward'} to ${where}`
  if (leg.hop === null) return `Cancelled · ${way}`
  return leg.hops && leg.hops > 1 ? `Leg ${leg.hop} of ${leg.hops} · ${way}` : way
}

/**
 * A movement that is over, in the one line somebody reading a finished case
 * actually wants: where it went and when it got there.
 *
 * A case with six movements drew six full rails, stacked, each about two
 * hundred and fifty pixels of ticks with dates under them. On a closed case
 * that is a very long page holding nothing anybody needs - the question asked
 * of a closed case is "where has this been", and eight stations per leg answer
 * it at forty times the length. The rail is still one press away.
 */
export function legJourney(leg: CaseLegRow): string {
  const ends = `${leg.fromCity ?? shortPlaceName(leg.from) ?? '?'} to ${leg.toCity ?? shortPlaceName(leg.to)}`
  const when = [
    leg.dispatchedAt ? `left ${formatDate(leg.dispatchedAt)}` : '',
    leg.deliveredAt ? `arrived ${formatDate(leg.deliveredAt)}` : '',
    leg.grnRecordedAt ? `received ${formatDate(leg.grnRecordedAt)}` : '',
  ].filter(Boolean)
  return when.length ? `${ends} · ${when.join(' · ')}` : `${ends} · nothing has moved`
}

/** When a movement moved, without its two ends -- for under an itinerary that already draws them. */
export function legDates(leg: CaseLegRow): string {
  const when = [
    leg.dispatchedAt ? `left ${formatDate(leg.dispatchedAt)}` : '',
    leg.deliveredAt ? `arrived ${formatDate(leg.deliveredAt)}` : '',
    leg.grnRecordedAt ? `received ${formatDate(leg.grnRecordedAt)}` : '',
  ].filter(Boolean)
  return when.length ? when.join(' · ') : 'Nothing has moved yet.'
}

/** The cancelled movements, as the one quiet line they deserve. */
export function cancelledLine(legs: readonly CaseLegRow[]): string | null {
  const gone = legs.filter(isCancelledLeg)
  if (!gone.length) return null
  const numbers = gone.map((leg) => leg.challanNumber).filter(Boolean).join(', ')
  return `${gone.length} cancelled${numbers ? ` — ${numbers}` : ''}`
}

/** An API clause with the full stop it was written without. */
export function asClause(clause: string): string {
  const trimmed = clause.trim()
  if (!trimmed) return ''
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** The same, standing on its own, so it starts with a capital. */
export function asSentence(clause: string): string {
  const stopped = asClause(clause)
  return stopped ? stopped.charAt(0).toUpperCase() + stopped.slice(1) : ''
}

// ---- taking it off the register --------------------------------------------

/**
 * Why an instrument is being taken off the register. Kept short deliberately:
 * a free-text reason on a Finance-facing record is one nobody can count.
 */
export const WRITE_OFF_REASONS = [
  { value: 'DAMAGED_BEYOND_REPAIR', label: 'Damaged beyond repair' },
  { value: 'CONDEMNED_BY_SERVICE', label: 'Condemned by service' },
  { value: 'LOST', label: 'Lost or unaccounted for' },
  { value: 'END_OF_LIFE', label: 'End of life' },
] as const

export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number]['value']

/** The API's own refusal, said before the button is pressed rather than after. */
export const WRITE_OFF_NEEDS_FINANCE =
  'Taking an instrument off the register is a Finance entry. Confirm they have been told before recording it here.'

export const PICK_A_WRITE_OFF_REASON = 'Pick why it is not coming back.'

// ---- chasing ---------------------------------------------------------------

const CHASE_LABELS: Readonly<Record<string, string>> = {
  DOCUMENTS: 'Chase the papers',
  DELIVERY_CONFIRMATION: 'Ask if it arrived',
  DEMO_STATUS: 'Ask if the demo is finished',
  STATUTORY_LIMIT: 'Warn about the 180 days',
  RETURN_PICKUP: 'Chase the pickup',
  GENERAL: 'Send a reminder',
}

export function chaseLabel(kind: string): string {
  return CHASE_LABELS[kind] ?? 'Send a reminder'
}

/** The distinct chases this case's flags would raise, in flag order. */
export function chaseKinds(flags: readonly { chase: string | null }[]): string[] {
  const seen: string[] = []
  for (const flag of flags) {
    if (flag.chase && !seen.includes(flag.chase)) seen.push(flag.chase)
  }
  return seen
}

// ---- the file ---------------------------------------------------------------

/**
 * One row per leg, because a case with four legs is four movements and the
 * sheet this is reconciled against has a line for each. The leg status keeps
 * its enum word: this is a file, not a screen.
 */
export const CASE_CSV_HEADERS: readonly string[] = [
  'Case',
  'Case status',
  'Purpose',
  'Division',
  'Requestor',
  'Instrument',
  'Serial',
  'Leg',
  'Direction',
  'Challan',
  'E-way bill',
  'From',
  'To',
  'Leg status',
  'Picked up',
  'Delivered',
  'Free to move',
  'Received',
  'Case day',
  'Statutory limit',
]

export function caseCsvRows(cases: readonly CaseSummary[]): (string | number)[][] {
  return cases.flatMap((one) =>
    (one.legs.length ? one.legs : [null]).map((leg) => [
      one.caseRef,
      one.status,
      one.categoryName,
      one.division,
      one.requestor,
      one.instrument,
      one.serialNumber ?? '',
      leg ? leg.legSequence : '',
      leg ? (leg.direction === 'RETURN' ? 'Return' : 'Forward') : '',
      leg?.challanNumber ?? '',
      leg?.ewayBillNumber ?? '',
      leg?.from ?? '',
      leg?.to ?? '',
      leg?.status ?? '',
      leg?.dispatchedAt ? formatDate(leg.dispatchedAt) : '',
      leg?.deliveredAt ? formatDate(leg.deliveredAt) : '',
      leg?.releasedAt ? formatDate(leg.releasedAt) : '',
      leg?.grnRecordedAt ? formatDate(leg.grnRecordedAt) : '',
      one.caseClock.started ? one.caseClock.elapsedDays : 'not dispatched',
      one.caseClock.limitDays,
    ]),
  )
}
