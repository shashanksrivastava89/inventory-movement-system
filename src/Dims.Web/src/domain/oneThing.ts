/**
 * The one thing standing between a row and being finished.
 *
 * A list where every row shows a status makes the reader read all of them at
 * the same weight, which is the same as reading none. So a row carries exactly
 * one chip, and it answers the only question somebody scanning a list has:
 * is this mine, and if so what do I do?
 *
 * In order of preference:
 *   1. something this person can do now       — the verb, yellow
 *   2. something they cannot do yet           — why not, red
 *   3. somebody else has it                   — who, and for how long, blue
 *   4. the statutory clock is running out     — how long is left, red
 *   5. nothing                                — grey
 *
 * Pure, so the chase board, Today and the case list cannot disagree about what
 * a row is waiting for.
 */

import type { CaseClock, LegAction, CaseLegRow, RequestSummary } from '../api/client'
import type { IconName } from '../ui/Icon'
import type { Tone } from '../ui/Row'
import { verbFor } from './journey/nextStep'
import { howLong } from './journey/time'

export interface OneThingChip {
  readonly text: string
  readonly tone: Tone
  readonly icon: IconName
  /** The full sentence, when `text` is a shortened one. */
  readonly title?: string | undefined
}

/**
 * A blocking sentence is written to be read in full beside a button. On a row
 * it has to fit, so take the first clause — the API writes the fact first and
 * the reason after a dash.
 */
export function shortReason(sentence: string, max = 60): string {
  const firstClause = sentence.split(' — ')[0] ?? sentence
  const firstSentence = firstClause.split('. ')[0] ?? firstClause
  const trimmed = firstSentence.replace(/\.$/, '')
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`
}


/** The last thing DIMS recorded on this movement, for "how long has it sat there". */
function lastStamp(leg: CaseLegRow): string | null {
  return (
    leg.grnRecordedAt ??
    leg.releasedAt ??
    leg.installedAt ??
    leg.deliveredAt ??
    leg.dispatchedAt ??
    leg.docketSentAt ??
    leg.challanDate ??
    null
  )
}

export function oneThingForLeg(input: {
  actions: readonly LegAction[]
  leg: CaseLegRow
  caseClock: CaseClock
  viewer: 'SALES_ADMIN' | 'HOLDER'
  /** Who is holding the instrument, for "with {person}". */
  holder?: string | undefined
  now?: Date | undefined
}): OneThingChip {
  const now = input.now ?? new Date()
  const mine = input.actions.filter((action) => action.actor === input.viewer && action.trigger !== 'CANCEL')

  const runnable = mine.find((action) => action.blockedReason === null)
  if (runnable) {
    return { text: verbFor(runnable), tone: 'yellow', icon: 'bang' }
  }

  const stopped = mine.find((action) => action.blockedReason !== null)
  if (stopped?.blockedReason) {
    return {
      text: shortReason(stopped.blockedReason),
      tone: 'red',
      icon: 'bang',
      title: stopped.blockedReason,
    }
  }

  const theirs = input.actions.find(
    (action) => action.actor !== input.viewer && action.blockedReason === null && action.trigger !== 'CANCEL',
  )
  if (theirs) {
    const who = input.viewer === 'SALES_ADMIN' ? (input.holder ?? 'the requestor') : 'Sales Admin'
    const since = howLong(lastStamp(input.leg), now)
    return { text: since ? `with ${who} · ${since}` : `with ${who}`, tone: 'blue', icon: 'clock' }
  }

  const clock = input.caseClock
  if (clock.started && !clock.stopped) {
    if (clock.breached) {
      return { text: `${Math.abs(clock.remainingDays)} days past the limit`, tone: 'red', icon: 'clock' }
    }
    if (clock.remainingDays <= 30) {
      return { text: `${clock.remainingDays} days of statutory life left`, tone: 'red', icon: 'clock' }
    }
  }

  return { text: 'Nothing to do', tone: 'grey', icon: 'tick' }
}

/**
 * A request has no transition table behind it — the lifecycle lives in
 * `RequestStatus` — so this is the one sanctioned place a request status is
 * turned into words, and every screen that shows a booking reads it.
 */
export function oneThingForRequest(
  request: RequestSummary & { missingDocuments?: readonly { label: string }[] | undefined },
  viewer: 'SALES_ADMIN' | 'REQUESTOR',
  now: Date = new Date(),
): OneThingChip {
  const missing = request.missingDocuments?.length ?? 0
  const since = howLong(request.submittedAt ?? request.createdAt, now)

  switch (request.status) {
    case 'DRAFT':
      if (missing > 0) {
        return { text: `${missing} ${missing === 1 ? 'paper' : 'papers'} to attach`, tone: 'red', icon: 'doc' }
      }
      return { text: viewer === 'REQUESTOR' ? 'Finish and send it' : 'Not sent', tone: 'yellow', icon: 'pen' }
    case 'SUBMITTED':
      return viewer === 'SALES_ADMIN'
        ? { text: since ? `Review it · ${since}` : 'Review it', tone: 'yellow', icon: 'bang' }
        : {
            text: `with ${request.heldBy ?? 'Sales Admin'}${since ? ` · ${since}` : ''}`,
            tone: 'blue',
            icon: 'clock',
          }
    case 'AWAITING_STOCK':
      return { text: 'Waiting for a free unit', tone: 'grey', icon: 'clock' }
    // With the FAS reviewer the approval matrix names, before the desk.
    case 'IN_REVIEW': {
      const who = `With ${request.currentStep?.names ?? 'the FAS reviewer'}`
      return { text: since ? `${who} · ${since}` : who, tone: 'blue', icon: 'clock' }
    }
    // Sent back to be changed: the requester's move, whoever is looking.
    case 'RETURNED':
      return viewer === 'REQUESTOR'
        ? { text: 'Change it and send it again', tone: 'yellow', icon: 'bang' }
        : { text: `Sent back · with ${request.requestor}`, tone: 'grey', icon: 'clock' }
    /*
     * Named, because the desk is who gets asked where somebody's instrument
     * has got to, and "with the approver" is the one answer that does not
     * help. The name was already on the row's own facts and simply was not
     * being said; the only list that had it was the approver's own queue,
     * which the desk cannot see.
     */
    case 'VALIDATED':
    case 'PENDING_APPROVAL': {
      const who = request.approver ? `With ${request.approver}` : 'With the approver'
      return { text: since ? `${who} · ${since}` : who, tone: 'blue', icon: 'clock' }
    }
    case 'APPROVED':
      return { text: 'Approved', tone: 'green', icon: 'tick' }
    case 'FULFILLED':
      return { text: 'Done', tone: 'grey', icon: 'tick' }
    case 'REJECTED':
      return { text: 'Declined', tone: 'red', icon: 'x' }
    case 'WITHDRAWN':
      return { text: 'Withdrawn', tone: 'grey', icon: 'x' }
    default:
      return { text: 'Nothing to do', tone: 'grey', icon: 'tick' }
  }
}
