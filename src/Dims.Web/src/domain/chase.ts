/**
 * The Chase board: everything still out, what each one needs, and when it is
 * promised back.
 *
 * It took the Ageing report in (24-Sep-2026). The two said the same thing
 * twice -- what is late, and who to ring -- and disagreed about what late
 * meant: Ageing counted the 180-day wall and the demo allowance, the board
 * counted flags, and neither said the date somebody had promised. So there is
 * one board, over every case still out (`GET /admin/follow-ups?all=1`), and
 * its tiles are the kinds of trouble plus the ones in none:
 *
 *   Due back      the promise -- the day the requestor gave, or the purpose's
 *                 allowance, whichever comes first -- passed or within a week
 *   180 days      the statutory wall, near or gone
 *   Silent        a delivery nobody confirmed, a return that went quiet
 *   Stuck         at a desk step, or waiting on papers
 *   Free to move  released, or a cancellation asked for, and nowhere decided
 *   On track      out, and inside every clock and promise
 *
 * A case can be in more than one: due back and near the wall is two problems.
 * The API decides what is wrong (`domain/attention.ts`); this only sorts it.
 * Pure, so the piles and their sentences can be held still by a test.
 */

import type { AttentionFlag, ChaseRow } from '../api/client'
import type { IconName } from '../ui/Icon'
import { formatDate } from '../lib/format'

export type PileKey = 'promise' | 'statutory' | 'silent' | 'stuck' | 'free' | 'onTrack'

export interface Pile {
  readonly key: PileKey
  readonly title: string
  readonly tone: 'red' | 'yellow' | 'blue' | 'green' | 'grey'
  /** Read before the title is. See `ui/Row.tsx BucketSpec`. */
  readonly icon: IconName
  readonly codes: readonly string[]
}

export const PILES: readonly Pile[] = [
  { key: 'promise', title: 'Due back', tone: 'red', icon: 'clock', codes: ['LEG_OVERDUE', 'LEG_DUE_SOON'] },
  { key: 'statutory', title: 'Near the 180-day limit', tone: 'red', icon: 'shield', codes: ['STATUTORY_BREACHED', 'STATUTORY_NEAR'] },
  { key: 'silent', title: 'Silent', tone: 'yellow', icon: 'question', codes: ['DELIVERY_UNCONFIRMED', 'RETURN_STUCK'] },
  {
    key: 'stuck',
    title: 'Stuck',
    tone: 'blue',
    icon: 'bang',
    codes: ['RETURN_DOCUMENTS_MISSING', 'RETURN_NOT_BOOKED', 'AWAITING_DISPATCH', 'AWAITING_CLOSURE'],
  },
  { key: 'free', title: 'Free to move', tone: 'green', icon: 'swap', codes: ['AWAITING_ROUTING'] },
  { key: 'onTrack', title: 'On track', tone: 'grey', icon: 'tick', codes: [] },
]

/** The flag a row leads with: a red one, else the first the API listed. */
export function worstFlag(row: ChaseRow): AttentionFlag | undefined {
  return row.flags.find((flag) => flag.severity === 'RED') ?? row.flags[0]
}

/**
 * Every pile a row is in. A requestor asking to cancel is always a routing
 * decision, whatever else is true of it; a row with no flag at all is on track.
 */
export function pilesOf(row: ChaseRow): PileKey[] {
  const out = PILES.filter((pile) => row.flags.some((flag) => pile.codes.includes(flag.code))).map((pile) => pile.key)
  if (row.cancellationRequestedAt && !out.includes('free')) out.push('free')
  if (!out.length) out.push(row.severity ? 'stuck' : 'onTrack')
  return out
}

export function inPile(rows: readonly ChaseRow[], key: PileKey): ChaseRow[] {
  return rows.filter((row) => pilesOf(row).includes(key))
}

// ---- the words -------------------------------------------------------------

export function chaseHeading(total: number, loading = false): string {
  if (loading) return 'Looking for what needs somebody.'

  return total ? `${total} need somebody.` : 'Nothing needs you.'
}

/** Under the heading: how many are out, and how many of those cannot wait. */
export function chaseSub(board: { red: number; neverChased: number; onTrack?: number | undefined; rows: readonly unknown[] } | null): string {
  if (!board) return ''
  const parts: string[] = [`${board.rows.length} out`]
  if (board.red) parts.push(`${board.red} cannot wait`)
  if (board.neverChased) parts.push(`${board.neverChased} never chased`)
  if (board.onTrack) parts.push(`${board.onTrack} on track`)
  return parts.join(' · ')
}

function has(rows: readonly ChaseRow[], code: string): number {
  return rows.filter((row) => row.flags.some((flag) => flag.code === code)).length
}

function sentence(parts: readonly (readonly [number, string])[]): string {
  const said = parts.filter(([n]) => n).map(([n, word]) => `${n} ${word}`)
  return said.length ? `${said.join(', ')}.` : ''
}

/** One computed sentence per pile, and what it says when the pile is empty. */
export function pileDetail(key: PileKey, rows: readonly ChaseRow[]): string {
  if (!rows.length) {
    return {
      promise: 'Every promised date is more than a week off.',
      statutory: 'Nothing within 30 days of the limit.',
      silent: 'Every movement has been confirmed at the other end.',
      stuck: 'Nothing is waiting on a desk step.',
      free: 'Nothing is waiting for a destination.',
      onTrack: 'Nothing is out.',
    }[key]
  }
  if (key === 'promise') {
    return sentence([
      [has(rows, 'LEG_OVERDUE'), 'past the promised date'],
      [has(rows, 'LEG_DUE_SOON'), 'due back within a week'],
    ])
  }
  if (key === 'statutory') {
    const past = has(rows, 'STATUTORY_BREACHED')
    const near = has(rows, 'STATUTORY_NEAR')
    return past
      ? sentence([
          [past, 'past it'],
          [near, 'within 30 days'],
        ])
      : `${near} within 30 days. Past it, Finance raises a tax invoice.`
  }
  if (key === 'silent') {
    const worst = [...rows].sort((a, b) => daysOf(b) - daysOf(a))[0]
    return worst ? `Longest silence: ${worst.instrument}, ${daysOf(worst)} days.` : ''
  }
  if (key === 'stuck') {
    return sentence([
      [has(rows, 'RETURN_DOCUMENTS_MISSING'), 'waiting on papers'],
      [has(rows, 'AWAITING_DISPATCH') + has(rows, 'RETURN_NOT_BOOKED'), 'at the desk'],
      [has(rows, 'AWAITING_CLOSURE'), 'to close'],
    ])
  }
  if (key === 'free') {
    const asked = rows.filter((row) => row.cancellationRequestedAt).length
    return sentence([
      [rows.length - asked, 'released'],
      [asked, 'cancellation asked'],
    ])
  }
  const next = [...rows]
    .filter((row) => row.promise)
    .sort((a, b) => (a.promise?.dueDate ?? '').localeCompare(b.promise?.dueDate ?? ''))[0]
  return next?.promise ? `Next back: ${formatDate(next.promise.dueDate)}.` : `${rows.length} inside every clock.`
}

/** How long this row has been quiet, from whatever the API last stamped. */
function daysOf(row: ChaseRow): number {
  const match = /(\d+)\s*day/.exec(worstFlag(row)?.headline ?? '')
  return match?.[1] ? Number(match[1]) : 0
}

// ---- the promise ---------------------------------------------------------------

/**
 * When it is promised back, on the row: "back by 20-Nov-2026", with how late
 * or how close. Tone says which: red once gone, yellow inside the week.
 */
export function promiseTag(row: ChaseRow): { text: string; tone: 'red' | 'yellow' | 'grey' } | null {
  const promise = row.promise
  if (!promise) return null
  const on = formatDate(promise.dueDate)
  if (promise.overdue) {
    const days = Math.abs(promise.daysLeft)
    return { text: `${days} ${days === 1 ? 'day' : 'days'} past ${on}`, tone: 'red' }
  }
  if (promise.daysLeft === 0) return { text: `back by today, ${on}`, tone: 'yellow' }
  if (promise.daysLeft <= 7) return { text: `back by ${on}, in ${promise.daysLeft}d`, tone: 'yellow' }
  return { text: `back by ${on}`, tone: 'grey' }
}

/**
 * The promise in a sentence, for the opened row: which date it is, and the
 * other one when they differ, because "you said November" and "the purpose
 * allows ninety days" are different conversations with different people.
 */
export function promiseSentence(row: ChaseRow): string {
  const promise = row.promise
  if (!promise) {
    return row.plannedReturnDate
      ? `Booked back by ${formatDate(row.plannedReturnDate)}; no promise runs while it is not at the customer.`
      : 'No return date binds it yet.'
  }
  const which = promise.kind === 'planned' ? 'the date the requestor gave' : "the purpose's allowance"
  const other =
    promise.otherDate && promise.otherKind
      ? ` ${promise.otherKind === 'planned' ? 'The requestor gave' : 'The allowance ends'} ${formatDate(promise.otherDate)}.`
      : ''
  return `Promised back by ${formatDate(promise.dueDate)}, ${which}.${other}`
}

/** The order a person chases in: worst first, then the earliest promise. */
export function chaseOrder(a: ChaseRow, b: ChaseRow): number {
  const rank = (row: ChaseRow) => (row.severity === 'RED' ? 0 : row.severity === 'AMBER' ? 1 : 2)
  const due = (row: ChaseRow) => row.promise?.dueDate ?? '9999'
  const wall = (row: ChaseRow) => (row.caseClock.started ? row.caseClock.remainingDays : 9_999)
  return rank(a) - rank(b) || due(a).localeCompare(due(b)) || wall(a) - wall(b)
}

/** Everything the desk might type to find a row. */
export function chaseSearchText(row: ChaseRow): string {
  return [
    row.instrument,
    row.serialNumber,
    row.challanNumber,
    row.caseRef,
    row.customer,
    row.place,
    row.city,
    row.stateName,
    row.requestor,
    row.categoryName,
  ]
    .filter(Boolean)
    .join(' ')
}

// ---- chasing ---------------------------------------------------------------

/** What a reminder of each kind is called, in the words of the thing it asks for. */
export { CHASE_VERBS, chaseVerb } from './journey/words'

/** The reminders worth offering on a row: the ones its own flags ask for. */
export function chasesFor(row: ChaseRow): string[] {
  const kinds = row.flags.map((flag) => flag.chase).filter((kind): kind is string => Boolean(kind))
  return [...new Set(kinds.length ? kinds : ['GENERAL'])]
}

export function chasedLine(row: ChaseRow): string {
  if (!row.followUpCount) return 'never chased'
  return `chased ${row.followUpCount}×`
}

/** Which challan or case, and whose. */
export function rowIdentity(row: ChaseRow): string {
  return [row.challanNumber ?? row.caseRef, row.requestor].filter(Boolean).join(' · ')
}

/** Where it is standing. Drawn with a pin rather than joined into the line. */
export function rowWhere(row: ChaseRow): string | null {
  return row.city ?? row.place ?? null
}
