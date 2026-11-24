/**
 * Where a movement has got to, said once.
 *
 * There were fourteen sets of leg statuses across four files, and three of
 * them disagreed. `today.ts` put GRN_RECORDED on the desk and `cases.ts` did
 * not; `requestor.ts` left it out of "coming back" while both of the others
 * kept it in. So a case that had arrived at Chennai and not been closed
 * appeared on one board, vanished from another, and the person reading them
 * could not tell which was lying.
 *
 * ## Phase, and point of view
 *
 * A status has exactly one **phase**, and that is a fact about the instrument:
 * where it is and what has happened to it. Phases are not opinions and nothing
 * overrides them.
 *
 * What a *screen* groups together is a point of view, and the two must not be
 * confused — which is the mistake the fourteen sets were making. GRN_RECORDED
 * is the case in question: the instrument is home and checked in, the case is
 * not closed. For the desk that is still work — somebody owes a closure — so
 * it belongs in "coming back". For the requestor it is finished: their part
 * ended weeks ago and nothing will be asked of them again.
 *
 * Both are true. They are different questions, so they are different
 * functions, each named for whose question it is.
 */

/**
 * Every status a movement can hold, copied from the API's own enum.
 *
 * Copied rather than imported because the SPA has no build-time link to the
 * Prisma schema; `one-status-vocabulary` in the guards is what keeps the copy
 * honest, by refusing a status literal anywhere but here.
 */
export const LEG_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'RETURNED',
  'SUBMITTED',
  'AWAITING_STOCK',
  'VALIDATED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'CHALLAN_GENERATED',
  'SIGNED',
  'PICKUP_BOOKED',
  'DISPATCHED',
  'DELIVERED',
  'INSTALLED',
  'IN_USE',
  'DUE_SOON',
  'OVERDUE',
  'RELEASED',
  'RETURN_LEG_RAISED',
  'RETURN_REQUESTED',
  'RETURN_IN_TRANSIT',
  'GRN_RECORDED',
  'ONWARD_LEG_RAISED',
  'CANCELLED',
] as const

export type LegStatus = (typeof LEG_STATUSES)[number]

/**
 * The phases of a movement, in the order they happen.
 *
 * `superseded` is out of that order on purpose: a leg reaches it when another
 * leg takes over — an onward move raised, a return raised against it — and it
 * is not a stage of a journey so much as the end of this leg's part in one.
 */
export const PHASES = [
  'booking',
  'desk',
  'outbound',
  'atCustomer',
  'released',
  'returnDesk',
  'inbound',
  'received',
  'superseded',
  'ended',
] as const

export type Phase = (typeof PHASES)[number]

/**
 * One status, one phase. Exhaustive by construction: a new status added to
 * `LEG_STATUSES` without a phase here is a type error, which is the only way
 * a table like this stays complete.
 */
const PHASE_OF: Readonly<Record<LegStatus, Phase>> = {
  DRAFT: 'booking',
  /** With the FAS reviewer the approval matrix names, before the desk. */
  IN_REVIEW: 'booking',
  /** Sent back to be changed; editable like a draft. */
  RETURNED: 'booking',
  SUBMITTED: 'booking',
  AWAITING_STOCK: 'booking',
  VALIDATED: 'booking',
  PENDING_APPROVAL: 'booking',
  APPROVED: 'desk',
  CHALLAN_GENERATED: 'desk',
  SIGNED: 'desk',
  PICKUP_BOOKED: 'desk',
  DISPATCHED: 'outbound',
  DELIVERED: 'atCustomer',
  INSTALLED: 'atCustomer',
  IN_USE: 'atCustomer',
  DUE_SOON: 'atCustomer',
  OVERDUE: 'atCustomer',
  /** Finished with, and nothing has moved. Where it goes next is the desk's. */
  RELEASED: 'released',
  /** Raised and waiting on papers, an engineer, or a challan. */
  RETURN_REQUESTED: 'returnDesk',
  RETURN_IN_TRANSIT: 'inbound',
  /** Home and checked in. The case is still open until somebody closes it. */
  GRN_RECORDED: 'received',
  RETURN_LEG_RAISED: 'superseded',
  ONWARD_LEG_RAISED: 'superseded',
  REJECTED: 'ended',
  CANCELLED: 'ended',
}

export function phaseOf(status: string): Phase {
  return PHASE_OF[status as LegStatus] ?? 'ended'
}

const inPhase =
  (...phases: readonly Phase[]) =>
  (status: string): boolean =>
    phases.includes(phaseOf(status))

/**
 * A movement whose next act belongs to Sales Admin.
 *
 * The papers exist and the box has not gone. `APPROVED` is here as well as
 * `CHALLAN_GENERATED` because the two are one moment from the desk's side —
 * approving draws the challan — and a leg that somehow rests at APPROVED is
 * still theirs to move.
 */
export const isOnTheDesk = inPhase('desk')

/** Somewhere between the two doors, with a carrier. */
export const isOnTheRoad = inPhase('outbound', 'inbound')

/** With the person who asked for it. */
export const isAtCustomer = inPhase('atCustomer')

/** Finished with, and on its way back or waiting to be. */
export const isHomeward = inPhase('released', 'returnDesk', 'inbound')

/** Another leg has taken over: an onward move, or the trip home. */
export const isSuperseded = inPhase('superseded')

/** Nothing more will happen to this movement. */
export const isShut = inPhase('ended')

/**
 * With somebody who is not the desk: a carrier, or the customer.
 *
 * Outbound only — the trip home is the desk's business, because the desk is
 * the one waiting for it.
 */
export const isWithOthers = inPhase('outbound', 'atCustomer')

/**
 * The desk's "coming back" pile.
 *
 * `isHomeward` plus `received`: the instrument is home and the case is not
 * closed, and a closure somebody owes is work. This is the half of the old
 * disagreement that `today.ts` and `cases.ts` had right.
 */
export const isComingBackForDesk = inPhase('released', 'returnDesk', 'inbound', 'received')

/**
 * Whether a row opens on the movement page rather than the case page.
 *
 * `released` is deliberately absent. A finished demo is a *decision* — home,
 * or on to somebody else — and that decision is made on the case, not on a
 * movement that has already done its job.
 */
export const opensAtTheDesk = inPhase('desk', 'returnDesk', 'inbound', 'received')

/**
 * Over, from the requestor's point of view.
 *
 * Includes `received` for the opposite reason: their part ended when the box
 * left, and the closure is not theirs. This is the half `requestor.ts` had
 * right. Both files were right about their own reader and wrong to think they
 * were answering the same question.
 */
export const isDoneForRequestor = inPhase('received', 'ended', 'superseded')

// ---- requests -------------------------------------------------------------

export const REQUEST_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'RETURNED',
  'SUBMITTED',
  'AWAITING_STOCK',
  'VALIDATED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
  'FULFILLED',
] as const

export type RequestStatus = (typeof REQUEST_STATUSES)[number]

/** Somebody other than the requestor is deciding. */
export const REQUEST_DECIDING: readonly RequestStatus[] = ['IN_REVIEW', 'VALIDATED', 'PENDING_APPROVAL']

/** Raised and not yet a movement: the desk or an approver has it. */
export const REQUEST_WITH_OTHERS: readonly RequestStatus[] = [
  'IN_REVIEW',
  'SUBMITTED',
  'AWAITING_STOCK',
  'VALIDATED',
  'PENDING_APPROVAL',
]

/**
 * A booking that has not become a movement yet and may still: a draft, one
 * sent back, one somebody is deciding. What an onward booking waits in while
 * the case shows it (`domain/onward.ts`) — the server's `OPEN_ONWARD_STATUSES`.
 */
export const REQUEST_NOT_YET_MOVING: readonly RequestStatus[] = ['DRAFT', 'RETURNED', ...REQUEST_WITH_OTHERS]

/**
 * A request the person who raised it can still take back.
 *
 * Includes APPROVED, because withdrawing then is a real thing people do — the
 * customer changes their mind between the approval and the pickup — and it
 * burns the challan number rather than pretending the number was never drawn.
 */
export const REQUEST_WITHDRAWABLE: readonly RequestStatus[] = [
  'IN_REVIEW',
  'RETURNED',
  'SUBMITTED',
  'AWAITING_STOCK',
  'VALIDATED',
  'PENDING_APPROVAL',
  'APPROVED',
]

// ---- cases ----------------------------------------------------------------

export const CASE_STATUSES = ['OPEN', 'AT_RISK', 'CLOSED', 'CONVERTED_TO_SALE'] as const
export type CaseStatus = (typeof CASE_STATUSES)[number]

/** A case nothing more will be done to. */
export const isCaseShut = (status: string): boolean => status === 'CLOSED' || status === 'CONVERTED_TO_SALE'
