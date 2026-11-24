/**
 * More time on an overrun demo, in words: what an ask says while it waits and
 * once it is decided, and what the sheet holds before it is sent.
 *
 * Pure, and the only place these sentences are written, so the requester's
 * page, the desk's movement page and the approver's decision say the same
 * thing about the same ask. Whether more time may be asked for at all is the
 * server's to say; this only words what it said.
 */

import type { ExtensionView, LegExtension } from '../api/client'
import { formatDate } from '../lib/format'
import type { Tone } from '../ui/Row'

/** The newest ask on a movement — the server sends them newest first. */
export function latestAsk(extensions: readonly LegExtension[] | undefined): LegExtension | null {
  return extensions?.[0] ?? null
}

/** An ask as one line, with the tone its state carries. */
export function askLine(ask: Pick<LegExtension, 'status' | 'askedTo' | 'waitingOn' | 'decidedBy'>): {
  tone: Tone
  text: string
} {
  switch (ask.status) {
    case 'PENDING':
      return { tone: 'yellow', text: `More time asked for, to ${formatDate(ask.askedTo)} — with ${ask.waitingOn ?? 'the approver'}` }
    case 'GRANTED':
      return { tone: 'green', text: `More time granted, to ${formatDate(ask.askedTo)}, by ${ask.decidedBy ?? 'the approver'}` }
    case 'REFUSED':
      return { tone: 'red', text: `More time refused by ${ask.decidedBy ?? 'the approver'}` }
    default:
      return { tone: 'grey', text: 'An ask for more time was withdrawn' }
  }
}

/** What was said about it, quoted: the reason while it waits, the decision's note after. */
export function askNote(ask: Pick<LegExtension, 'status' | 'reason' | 'decisionNote'>): string | null {
  const said = ask.status === 'PENDING' ? ask.reason : ask.decisionNote
  return said?.trim() ? `“${said.trim()}”` : null
}

/** A state as a word, for the approver's lists. */
export function askWord(status: LegExtension['status']): { tone: Tone; word: string } {
  switch (status) {
    case 'PENDING':
      return { tone: 'yellow', word: 'Waiting' }
    case 'GRANTED':
      return { tone: 'green', word: 'Granted' }
    case 'REFUSED':
      return { tone: 'red', word: 'Refused' }
    default:
      return { tone: 'grey', word: 'Withdrawn' }
  }
}

/** How much longer, in the approver's terms: "42 more days, to 01-Nov-2026". */
export function howMuchLonger(ask: Pick<ExtensionView, 'days' | 'askedTo'>): string {
  return `${ask.days === 1 ? '1 more day' : `${ask.days} more days`}, to ${formatDate(ask.askedTo)}`
}

// ---- the sheet --------------------------------------------------------------------

export interface MoreTimeForm {
  readonly askedTo: string
  readonly reason: string
}

export const EMPTY_MORE_TIME: MoreTimeForm = { askedTo: '', reason: '' }

/** The first day an ask may name: the day after the later of today and the day it runs to. */
export function earliestAsk(runsTo: string, today: string): string {
  const from = runsTo.slice(0, 10) > today ? runsTo.slice(0, 10) : today
  const next = new Date(`${from}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

/** What stops the sheet being sent. The server checks the dates again, in its own words. */
export function moreTimeProblem(form: MoreTimeForm | null): string | null {
  if (!form?.askedTo) return 'Say the day it should now run to.'
  if (!form.reason.trim()) return 'Say why it needs longer, so the person deciding knows.'
  return null
}
