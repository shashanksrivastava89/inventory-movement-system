/**
 * What an approver is looking at, in words.
 *
 * The screen this replaces put a drawn phone beside a mock of the email and
 * left the decision itself in the middle of both. The decision is the screen,
 * so everything a person needs to take it — how long it has waited, what else
 * this requestor already has out, where it is going — is a computed sentence
 * rather than a layout.
 *
 * Pure, and here rather than in the screen, because "waited three days" is
 * said in four places and must not disagree with itself.
 */

import type { ApprovalRow, DecidedRow, ExtensionView } from '../api/client'
import type { IconName } from '../ui/Icon'
import type { Tone } from '../ui/Row'
import { paths } from '../app/routes'
import { decisionWord, isYes } from './chain'
import { formatDate } from '../lib/format'
import { askWord, howMuchLonger } from './more-time'
import type { Facing } from './place'
import { spell } from './today'

/** A duration in the units a person would say it in. */
export function waited(hours: number): string {
  const whole = Math.max(0, Math.floor(hours))
  if (whole < 1) return 'under an hour'
  if (whole < 24) return whole === 1 ? '1 hour' : `${whole} hours`
  const days = Math.floor(whole / 24)
  return days === 1 ? '1 day' : `${days} days`
}

/**
 * A decision said yes — an approval, or a cross-check passed on. The other
 * two are a request sent back and a request declined.
 */
export function isApproval(row: DecidedRow): boolean {
  return isYes(row)
}

export function oldestOf(rows: readonly ApprovalRow[]): ApprovalRow | null {
  let found: ApprovalRow | null = null
  for (const row of rows) {
    if (!found || row.ageHours > found.ageHours) found = row
  }
  return found
}

/** The heading is a fact, and it is the first thing read. */
export function approvalsHeading(rows: readonly ApprovalRow[], loading = false, moreTime = 0): string {
  if (loading) return 'Counting what is waiting on you.'

  const all = rows.length + moreTime
  if (!all) return 'Nothing is waiting on you.'
  return `${spell(all)} waiting on you.`
}

/** One more fact: how long the one at the front has been standing there. */
export function approvalsSub(rows: readonly ApprovalRow[], loading: boolean): string {
  // The heading already says it is counting; a second line saying so is one too many.
  if (loading && !rows.length) return ''
  const oldest = oldestOf(rows)
  return oldest ? `Oldest has waited ${waited(oldest.ageHours)}.` : ''
}

/**
 * What somebody has decided, in the words for what they decide: an approver
 * approves and declines, a reviewer passes on — and either may send back.
 * A reviewer is not told they have turned nothing down.
 */
function tally(rows: readonly DecidedRow[]): string {
  const n = (decision: string) => rows.filter((row) => row.decision === decision).length
  const approving = rows.some((row) => row.decision === 'APPROVE' || row.decision === 'REJECT') || !n('PASS')
  return [
    approving ? `${n('APPROVE')} approved` : '',
    n('PASS') ? `${n('PASS')} passed on` : '',
    n('SEND_BACK') ? `${n('SEND_BACK')} sent back` : '',
    approving ? `${n('REJECT')} declined` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "GEL DOCUMENTATION UNIT E395 + 2 more" — the first unit leads, the rest are a count. */
export function unitsTitle(units: readonly { description: string }[], fallback: string): string {
  const first = units[0]
  if (!first) return fallback
  const more = units.length - 1
  return more > 0 ? `${first.description} + ${more} more` : first.description
}

// ---- the rows --------------------------------------------------------------

export interface WaitingView {
  readonly key: string
  readonly requestor: string
  readonly title: string
  readonly identity: string
  readonly city: string | null
  readonly aside: string | null
  readonly waitedText: string
  /** "Arjun Pike has 4 cases open · 2 overdue", or null when none are. */
  readonly overdue: string | null
  readonly onward: boolean
}

export function waitingView(row: ApprovalRow): WaitingView {
  const where = row.customer ?? row.shipTo
  return {
    key: row.taskId,
    requestor: row.requestor,
    title: unitsTitle(row.units, row.requestRef),
    identity: [row.requestor, row.division, where ? `for ${where}` : null].filter(Boolean).join(' · '),
    /*
     * Where it is going.
     *
     * The approver decides from a phone in thirty seconds and their queue was
     * the only list in the app with no place on it at all — the one persona
     * with the least context, given the least.
     */
    city: row.shipToCity,
    aside: row.legMaxDurationDays ? `${row.legMaxDurationDays} days` : null,
    waitedText: `waiting ${waited(row.ageHours)}`,
    overdue: row.requestorExposure.overdueCases > 0 ? `${row.requestorExposure.overdueCases} overdue` : null,
    onward: row.isOnwardLeg,
  }
}

/** The exposure sentence, which is the one input the old process never had. */
export function exposureWords(row: ApprovalRow): { readonly text: string; readonly bad: boolean } {
  const { openCases, overdueCases } = row.requestorExposure
  if (overdueCases > 0) {
    return { text: `${row.requestor} has ${openCases} cases open · ${overdueCases} overdue`, bad: true }
  }
  const cases = openCases === 1 ? '1 case' : `${openCases} cases`
  return { text: `${cases} open, none overdue`, bad: false }
}

/** Which task a request id belongs to, for the link that arrives by email. */
export function taskForRequest(rows: readonly ApprovalRow[], requestId: string): ApprovalRow | null {
  return rows.find((row) => row.requestId === requestId) ?? null
}

// ---- the decided history ---------------------------------------------------

/** The history's one question: was it a yes. A send-back counts as declined, as it always has. */
export type Lens = 'approved' | 'turned-down'

/** How many this person has decided — approvals and cross-checks, and more time granted or refused. */
export function decidedHeading(rows: readonly DecidedRow[], loading = false, moreTime = 0): string {
  if (loading) return 'Looking up what you have decided.'

  const all = rows.length + moreTime
  if (!all) return 'You have decided nothing yet.'
  return `${spell(all)} decided.`
}

export function decidedSub(rows: readonly DecidedRow[], moreTime = 0): string {
  const parts = [rows.length ? tally(rows) : null, moreTime ? `${spell(moreTime).toLowerCase()} on more time` : null]
  const said = parts.filter(Boolean).join('; ')
  return said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}.` : ''
}

// ---- the grid ----------------------------------------------------------------

/** A word with its tone and glyph: the state a row is in, or a fact beside it. */
export interface Said {
  readonly text: string
  readonly tone: Tone
  readonly icon: IconName
}

/**
 * One row of the approver's grid (note 3): a request to cross-check or to
 * approve, an ask for more time, or something already decided. The queue and
 * the history are one grid over two sets of rows, so a decision looks the same
 * the day it waits and the day it is taken.
 */
export interface ApproverItem {
  readonly key: string
  /** Where the deciding is done; null for a decision, which cannot be opened or changed. */
  readonly href: string | null
  readonly kind: 'REVIEW' | 'APPROVE' | 'MORE_TIME'
  readonly title: string
  readonly ref: string
  readonly customer: string | null
  readonly city: string | null
  readonly facing: Facing
  readonly requestor: string
  readonly division: string | null
  readonly purpose: string
  /** What is asked of them, or what they decided. */
  readonly state: Said
  /** The facts beside it: what else the requestor has overdue, an onward move, the reason given. */
  readonly notes: readonly Said[]
  /** "3 days" waiting, or the day it was decided. */
  readonly when: string
  readonly whenSub: string | null
  /** Hours waited, for the queue's order. */
  readonly ageHours: number
  /** When it was decided, for the history's order. */
  readonly decidedAt: string | null
  /** Which side of the history's one question it falls: approved, declined, or still open. */
  readonly lens: Lens | null
}

/** What an approver can narrow the queue to: the three things they are asked for. */
export const ASKED_KINDS: readonly {
  readonly value: ApproverItem['kind']
  readonly label: string
  readonly tone: 'yellow' | 'blue'
  readonly icon: 'doc' | 'tick' | 'clock'
  /** Said on the tile when there are none. */
  readonly none: string
}[] = [
  { value: 'REVIEW', label: 'Cross-checks', tone: 'yellow', icon: 'doc', none: 'Nothing to cross-check.' },
  { value: 'APPROVE', label: 'Approvals', tone: 'blue', icon: 'tick', none: 'Nothing waiting for your approval.' },
  { value: 'MORE_TIME', label: 'More time', tone: 'yellow', icon: 'clock', none: 'Nobody has asked for more time.' },
]

/**
 * The two answers a history is read for; "declined" includes a send-back,
 * as it always has. The values are the old `?lens=` ones, so those links land.
 */
export const OUTCOMES: readonly {
  readonly value: Lens
  readonly label: string
  readonly tone: 'green' | 'red'
  readonly icon: 'tick' | 'x'
}[] = [
  { value: 'approved', label: 'Approved', tone: 'green', icon: 'tick' },
  { value: 'turned-down', label: 'Declined', tone: 'red', icon: 'x' },
]

/** What is waiting on this person: the requests and the asks for more time, longest first. */
export function waitingItems(tasks: readonly ApprovalRow[], asks: readonly ExtensionView[]): ApproverItem[] {
  const fromTasks = tasks.map((row): ApproverItem => {
    const view = waitingView(row)
    const notes: Said[] = []
    if (view.overdue) notes.push({ text: view.overdue, tone: 'red', icon: 'bang' })
    if (view.onward) notes.push({ text: 'onward move', tone: 'blue', icon: 'swap' })
    if (view.aside) notes.push({ text: `allowed ${view.aside}`, tone: 'grey', icon: 'clock' })
    return {
      key: `task:${row.taskId}`,
      href: paths.approval(row.taskId),
      kind: row.level === 'REVIEW' ? 'REVIEW' : 'APPROVE',
      title: view.title,
      ref: row.requestRef,
      customer: row.customer ?? row.shipTo,
      city: row.shipToCity,
      facing: 'to',
      requestor: row.requestor,
      division: row.division,
      purpose: row.categoryName,
      state:
        row.level === 'REVIEW'
          ? { text: 'Cross-check', tone: 'yellow', icon: 'user' }
          : { text: 'To approve', tone: 'yellow', icon: 'bang' },
      notes,
      when: waited(row.ageHours),
      whenSub: null,
      ageHours: row.ageHours,
      decidedAt: null,
      lens: null,
    }
  })
  const fromAsks = asks.map(
    (ask): ApproverItem => ({
      key: `ask:${ask.id}`,
      href: paths.extension(ask.id),
      kind: 'MORE_TIME',
      title: ask.instrument,
      ref: ask.caseRef,
      customer: ask.customer,
      city: ask.city,
      facing: 'at',
      requestor: ask.requestor,
      division: null,
      purpose: ask.categoryName,
      state: { text: `More time, +${ask.days}d`, tone: 'yellow', icon: 'clock' },
      notes: [{ text: howMuchLonger(ask), tone: 'blue', icon: 'clock' }],
      when: waited(ask.ageHours),
      whenSub: null,
      ageHours: ask.ageHours,
      decidedAt: null,
      lens: null,
    }),
  )
  return [...fromAsks, ...fromTasks].sort(waitingOrder)
}

/** What this person has decided: every decision and every ask for more time, newest first. */
/**
 * What heads a decision's record: what was decided, by whom and when. Named rather than
 * "you", because a delegate or a member of the group the step named may be the one reading.
 */
export function decisionSentence(row: DecidedRow): string {
  const by = row.onBehalfOf ? `${row.decidedBy} for ${row.onBehalfOf}` : row.decidedBy
  return `${decisionWord(row).word} by ${by} on ${formatDate(row.decidedAt)}.`
}

/** Whether the request was changed and sent again after this decision was taken. */
export function sentAgainSince(row: Pick<DecidedRow, 'round' | 'currentRound'>): boolean {
  return row.currentRound > row.round
}

/** The record's heading: what the request asked for, or its reference while that loads. */
export function decisionTitle(
  request: { readonly lines: readonly { readonly description: string }[] } | null,
  requestRef: string,
): string {
  const first = request?.lines[0]
  if (!first) return requestRef
  const more = (request?.lines.length ?? 1) - 1
  return more > 0 ? `${first.description} + ${more} more` : first.description
}

export function decidedItems(rows: readonly DecidedRow[], asks: readonly ExtensionView[]): ApproverItem[] {
  const fromDecisions = rows.map((row): ApproverItem => {
    const said = decisionWord(row)
    const by = row.onBehalfOf ? `${row.decidedBy} for ${row.onBehalfOf}` : row.decidedBy
    const reason = row.reason?.trim()
    return {
      key: `decision:${row.decisionId}`,
      // It opens as a record: the decision, stamped on the request it was about.
      href: paths.decision(row.decisionId),
      kind: row.level === 'REVIEW' ? 'REVIEW' : 'APPROVE',
      title: row.requestRef,
      ref: row.requestRef,
      customer: row.customer,
      city: null,
      facing: 'to',
      requestor: row.requestor,
      division: row.division,
      purpose: row.categoryName,
      state: { text: said.word, tone: said.tone, icon: glyphFor(said.tone) },
      // Who decided is worth a word only when it was somebody deciding for somebody else.
      notes: [
        ...(reason ? [{ text: `“${reason}”`, tone: 'grey' as const, icon: 'pen' as const }] : []),
        ...(row.onBehalfOf ? [{ text: `by ${by}`, tone: 'grey' as const, icon: 'user' as const }] : []),
      ],
      when: formatDate(row.decidedAt),
      whenSub: `waited ${waited(row.waitedHours)}`,
      ageHours: row.waitedHours,
      decidedAt: row.decidedAt,
      lens: isApproval(row) ? 'approved' : 'turned-down',
    }
  })
  const fromAsks = asks.map((ask): ApproverItem => {
    const word = askWord(ask.status)
    return {
      key: `ask:${ask.id}`,
      href: paths.extension(ask.id),
      kind: 'MORE_TIME',
      title: ask.instrument,
      ref: ask.caseRef,
      customer: ask.customer,
      city: ask.city,
      facing: 'at',
      requestor: ask.requestor,
      division: null,
      purpose: ask.categoryName,
      state: { text: word.word, tone: word.tone, icon: glyphFor(word.tone) },
      notes: [{ text: howMuchLonger(ask), tone: 'grey', icon: 'clock' }],
      when: ask.decidedAt ? formatDate(ask.decidedAt) : '—',
      whenSub: null,
      ageHours: ask.ageHours,
      decidedAt: ask.decidedAt,
      lens: ask.status === 'GRANTED' ? 'approved' : ask.status === 'REFUSED' ? 'turned-down' : null,
    }
  })
  return [...fromDecisions, ...fromAsks].sort(decidedOrder)
}

/** A yes is a tick, a send-back a step back, a no a cross, anything else a dot. */
function glyphFor(tone: Tone): IconName {
  if (tone === 'green') return 'tick'
  if (tone === 'yellow') return 'chevL'
  if (tone === 'red') return 'x'
  return 'clock'
}

/** Longest waiting first: the one at the front has stood there longest. */
export function waitingOrder(a: ApproverItem, b: ApproverItem): number {
  return b.ageHours - a.ageHours
}

/** Newest decision first. */
export function decidedOrder(a: ApproverItem, b: ApproverItem): number {
  return (b.decidedAt ?? '').localeCompare(a.decidedAt ?? '')
}

/** Everything an approver might type: the reference, the unit, whose, where. */
export function approverSearchText(item: ApproverItem): string {
  return [item.ref, item.title, item.customer, item.city, item.requestor, item.division, item.purpose]
    .filter(Boolean)
    .join(' ')
}
