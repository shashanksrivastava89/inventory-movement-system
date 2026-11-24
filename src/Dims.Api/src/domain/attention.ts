/**
 * What needs a person, and why, in words a person would use.
 *
 * The business already has visibility. They keep a spreadsheet and it tells
 * them where everything is, so a system whose whole offer is a nicer version
 * of that spreadsheet is a system with a worse offer than the spreadsheet —
 * because the spreadsheet is one file and this is a login.
 *
 * What the spreadsheet cannot do is tell them which of four hundred rows is
 * their problem this morning, say what to do about it, and remember that they
 * already asked twice. This file is the first of those three. It turns a row
 * of dates into a short list of reasons somebody has to act, each with the
 * action attached, so a red cell stops being a colour and becomes a job.
 *
 * Pure (C-1). Every fact is supplied; nothing is fetched. The consequence is
 * that the rules below are testable without a database, and there is exactly
 * one place to change what counts as urgent.
 */

import type { LegStatus } from './leg-state-machine'
import { dayLabel } from './dates'
import { promiseWords, type ReturnPromise } from './promise'

/**
 * Two levels, not three. A green row does not appear on this board at all —
 * a board that lists everything is the spreadsheet again.
 */
export type Severity = 'RED' | 'AMBER'

/** What a chase about this would be about. Feeds the follow-up kind. */
export type ChaseKind =
  | 'RETURN_PICKUP'
  | 'DOCUMENTS'
  | 'DELIVERY_CONFIRMATION'
  | 'DEMO_STATUS'
  | 'STATUTORY_LIMIT'
  | 'GENERAL'

export interface AttentionFlag {
  readonly code: string
  readonly severity: Severity
  /** One line, on the row. */
  readonly headline: string
  /** The consequence or the next step, on the expanded view. */
  readonly detail: string
  /** The chase this flag would raise, when chasing is the answer. */
  readonly chase: ChaseKind | null
}

export interface AttentionFacts {
  readonly legStatus: LegStatus
  readonly direction: 'FORWARD' | 'RETURN'
  readonly caseStatus: string
  readonly caseClosed: boolean
  /** Days since each moment, or null when the moment has not happened. */
  readonly daysSinceRelease: number | null
  readonly daysSinceLegCreated: number | null
  readonly daysSinceDispatch: number | null
  readonly daysSinceDelivery: number | null
  readonly daysSinceGrn: number | null
  readonly legElapsedDays: number | null
  readonly legAllowanceDays: number | null
  /**
   * The promise the case is measured against, from `domain/promise.ts`: the
   * earlier of the date the requestor gave at booking and the category's
   * allowance from installation. Null where neither binds yet.
   */
  readonly promise: ReturnPromise | null
  readonly caseRemainingDays: number | null
  readonly caseLimitDays: number
  readonly caseBreached: boolean
  readonly caseClockStarted: boolean
  /** Labels of the return papers the category demands and does not have. */
  readonly missingReturnDocuments: readonly string[]
  readonly challanNumber: string | null
  readonly lastFollowUpDaysAgo: number | null
  /**
   * An onward booking already raised for it and not yet approved. The desk
   * has decided where it goes; it waits on the approver, not on a decision.
   */
  readonly onwardPending?: { readonly requestRef: string; readonly toCity: string | null } | null | undefined
}

/**
 * How long a released instrument may sit before it is somebody's fault.
 *
 * Two days is a working guess, not a policy — it is here as a named constant
 * precisely so the number can be argued about and moved, and so nobody has to
 * read the arithmetic to find out what it currently is. If it survives UAT it
 * belongs in settings alongside the reservation hold.
 */
/** A week's warning on a date a customer was given. */
const PROMISE_WARNING_DAYS = 7
const RELEASED_GRACE_DAYS = 2
const DELIVERY_SILENCE_DAYS = 4
const AWAITING_DISPATCH_DAYS = 3
const RETURN_IN_TRANSIT_DAYS = 7
const STATUTORY_WARNING_DAYS = 30

export function attentionFlags(f: AttentionFacts): readonly AttentionFlag[] {
  const flags: AttentionFlag[] = []
  const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
  /** 03-Aug-2026, the way every date in this product reads (blueprint C-5). */
  const onDate = dayLabel

  /**
   * The instrument is free and nobody has said where it goes.
   *
   * This is the flag the release model exists to produce. Before it, an
   * instrument whose demo had finished looked exactly like one mid-demo, so
   * the only way to find it was to ring the requestor.
   */
  if (f.legStatus === 'RELEASED' && !f.onwardPending) {
    const waiting = f.daysSinceRelease ?? 0
    flags.push({
      code: 'AWAITING_ROUTING',
      severity: waiting >= RELEASED_GRACE_DAYS ? 'RED' : 'AMBER',
      headline:
        waiting >= 1
          ? `Free to move for ${days(waiting)} — no destination decided`
          : 'Demo finished — decide where it goes',
      detail:
        'The holder has finished with it and it is sitting at their site. Send it back to Chennai, or on to the next customer.',
      chase: null,
    })
  }

  /**
   * The papers a return cannot go without. Reported whenever the instrument is
   * out, not only once somebody tries to move it, because the whole cost of
   * this document is the week it takes to arrive after you ask.
   */
  if (
    f.missingReturnDocuments.length &&
    (f.legStatus === 'RELEASED' || f.legStatus === 'OVERDUE' || f.legStatus === 'DUE_SOON')
  ) {
    /*
     * Red once a released instrument has waited past the release's own grace,
     * as the routing flag is: a demo finished this morning is not running
     * late, and this made the desk's Running late count it from the first
     * minute.
     */
    flags.push({
      code: 'RETURN_DOCUMENTS_MISSING',
      severity: f.legStatus === 'RELEASED' && (f.daysSinceRelease ?? 0) >= RELEASED_GRACE_DAYS ? 'RED' : 'AMBER',
      headline: `Waiting on ${f.missingReturnDocuments.join(' and ')}`,
      detail:
        'The return cannot be raised until these are attached, so asking for them now is what stops the instrument waiting twice.',
      chase: 'DOCUMENTS',
    })
  }

  /**
   * The return date, broken — whichever of the two it was.
   *
   * This read only the category allowance, which does not exist until the
   * engineer has been. A unit dispatched in September against a plan of "back
   * by 20 November" and never installed had `legAllowanceDays` set but
   * `legElapsedDays` null, so nothing fired at all: the first anybody heard
   * was the statutory clock, up to a hundred and fifty days later. And where
   * both dates existed, the allowance silently replaced the plan, so a
   * customer told November heard nothing until December had gone.
   *
   * `domain/promise.ts` picks the earlier of the two and says which it was,
   * because "you said November" and "the category allows ninety days" are
   * different conversations with different people.
   */
  if (f.promise?.overdue && f.legStatus !== 'RELEASED') {
    const over = Math.abs(f.promise.daysLeft)
    const said = promiseWords(f.promise)
    flags.push({
      code: 'LEG_OVERDUE',
      severity: 'RED',
      headline: `${days(over)} past ${said.what}`,
      detail:
        f.promise.kind === 'planned'
          ? `The requestor booked it back by ${onDate(f.promise.dueDate)}, which is what the customer was told. Ask the holder whether the demo is finished.`
          : 'Ask the holder whether the demo is finished. If it is, they can release it and you can route it.',
      chase: 'DEMO_STATUS',
    })
  }

  /**
   * Coming due, before it is broken. A week's warning on the date a customer
   * was given is the difference between a call and an apology.
   */
  if (
    f.promise &&
    !f.promise.overdue &&
    f.promise.daysLeft <= PROMISE_WARNING_DAYS &&
    f.legStatus !== 'RELEASED'
  ) {
    flags.push({
      code: 'LEG_DUE_SOON',
      severity: 'AMBER',
      headline:
        f.promise.daysLeft === 0
          ? `Due back today — ${promiseWords(f.promise).what}`
          : `Due back in ${days(f.promise.daysLeft)} — ${promiseWords(f.promise).what}`,
      detail: `Ask the holder now whether the demo is finished. Raising the return takes a week of papers and a carrier.`,
      chase: 'DEMO_STATUS',
    })
  }

  /**
   * The clock nobody can reset. Deliberately separate from the leg clock and
   * deliberately worded as the consequence rather than the number, because
   * "38 days left" and "Finance raises a tax invoice" land differently.
   */
  if (f.caseClockStarted && !f.caseClosed) {
    if (f.caseBreached) {
      flags.push({
        code: 'STATUTORY_BREACHED',
        severity: 'RED',
        headline: `Past the ${f.caseLimitDays}-day statutory limit`,
        detail: 'Finance has to raise a tax invoice against this case. Getting it back does not undo that.',
        chase: 'STATUTORY_LIMIT',
      })
    } else if (f.caseRemainingDays !== null && f.caseRemainingDays <= STATUTORY_WARNING_DAYS) {
      flags.push({
        code: 'STATUTORY_NEAR',
        severity: f.caseRemainingDays <= 10 ? 'RED' : 'AMBER',
        headline: `${days(f.caseRemainingDays)} of statutory life left`,
        detail:
          'It has to be back at Chennai and received before then, and a return takes a challan, a pickup and a transit. Start now.',
        chase: 'STATUTORY_LIMIT',
      })
    }
  }

  /** Went out, and nobody has said it landed. */
  if (
    f.legStatus === 'DISPATCHED' &&
    f.daysSinceDispatch !== null &&
    f.daysSinceDispatch >= DELIVERY_SILENCE_DAYS
  ) {
    flags.push({
      code: 'DELIVERY_UNCONFIRMED',
      severity: f.daysSinceDispatch >= DELIVERY_SILENCE_DAYS * 2 ? 'RED' : 'AMBER',
      headline: `Dispatched ${days(f.daysSinceDispatch)} ago, arrival unconfirmed`,
      detail:
        'Until somebody confirms it arrived the system does not know whether it is at the customer or lost, and the leg clock has not started.',
      chase: 'DELIVERY_CONFIRMATION',
    })
  }

  /** Cleared to go, and still sitting in Chennai. */
  if (
    ['APPROVED', 'CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED'].includes(f.legStatus) &&
    f.daysSinceLegCreated !== null &&
    f.daysSinceLegCreated >= AWAITING_DISPATCH_DAYS
  ) {
    flags.push({
      code: 'AWAITING_DISPATCH',
      severity: 'AMBER',
      headline: `Approved ${days(f.daysSinceLegCreated)} ago and not gone out`,
      detail:
        f.challanNumber
          ? 'The challan is drawn. What is missing is the pickup or the dispatch confirmation.'
          : 'No challan has been drawn yet, so nothing can be collected.',
      chase: 'GENERAL',
    })
  }

  /** A return raised and then left. */
  if (f.legStatus === 'RETURN_REQUESTED') {
    flags.push({
      code: 'RETURN_NOT_BOOKED',
      severity: 'AMBER',
      headline: 'Return raised, no challan drawn',
      detail: 'The instrument cannot be collected until the return challan exists and a carrier token is recorded.',
      chase: null,
    })
  }

  if (
    f.legStatus === 'RETURN_IN_TRANSIT' &&
    f.daysSinceDispatch !== null &&
    f.daysSinceDispatch >= RETURN_IN_TRANSIT_DAYS
  ) {
    flags.push({
      code: 'RETURN_STUCK',
      severity: 'RED',
      headline: `On its way back for ${days(f.daysSinceDispatch)} with no GRN`,
      detail:
        'The statutory clock is still running: it stops on the GRN, not on the pickup. Chase the demo room for the receipt.',
      chase: 'RETURN_PICKUP',
    })
  }

  /** Back on the shelf, and the case still open. */
  if (f.legStatus === 'GRN_RECORDED' && !f.caseClosed) {
    flags.push({
      code: 'AWAITING_CLOSURE',
      severity: 'AMBER',
      headline:
        f.daysSinceGrn === null
          ? 'Received back, case still open'
          : `Received ${days(f.daysSinceGrn)} ago, case still open`,
      detail: 'The clock has stopped. Closing it is what releases the case from every open-case count on every screen.',
      chase: null,
    })
  }

  return flags
}

/** The worst thing on the row, which is what it should be sorted by. */
export function worstSeverity(flags: readonly AttentionFlag[]): Severity | null {
  if (flags.some((flag) => flag.severity === 'RED')) return 'RED'
  if (flags.length) return 'AMBER'
  return null
}
