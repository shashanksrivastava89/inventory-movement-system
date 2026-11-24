/**
 * Back to an earlier stage of a movement, with everything it loses said first.
 *
 * It was one step, once, by IT alone (`rewind.ts`), and the notes from UAT
 * asked for more: every stage should have a way back except the GRN, from the
 * stage itself, and the person should be shown what will be lost before they
 * say yes. So: Sales Admin or IT may take a movement back to any earlier stop
 * on its rail, with a reason, as often as it takes — each time audited.
 *
 * Stage-based, not a replay of events. LegEvents tie on their timestamp inside
 * one transaction and several facts write none, so "undo the last three
 * events" is not a question the log can answer; "put this movement back to
 * where it stood after the pickup was booked" is, because each stage names the
 * columns that belong after it.
 *
 * The walls, and each is a refusal somebody will meet:
 *
 *   **Never past the first dispatch.** The 180 days start when the instrument
 *   leaves Chennai and never restart (C-12); the database refuses to move the
 *   stamp. A second movement's dispatch did not start that clock, so an onward
 *   or a return dispatch can be taken back.
 *
 *   **Never on a movement that has come home.** A GRN is where a movement
 *   ends, and a closed case is closed.
 *
 *   **Never around a movement that has moved.** A forward leg handed on to a
 *   return or an onward move cannot go back while that movement is on the
 *   road: roll that one back first.
 *
 *   **A challan number is never released.** Going back past the approval
 *   cancels the challan — its number is burnt — and the booking returns to its
 *   approver; approving it again draws a new one. Going back past a return's
 *   challan cancels the return the same way.
 *
 * What it keeps: every attached paper, which is evidence, and the record of a
 * sent docket — mail cannot be unsent — so the next docket goes as a resend.
 *
 * Pure (C-1): the facts go in, the plan comes out, and the service writes it.
 */

import type { LegStatus } from './leg-state-machine'
import { carrierName } from './carriers'
import { dayLabel } from './dates'
import { isOnwardLeg } from './direction'

/** Where an instrument stands afterwards. */
export type Custody = 'RESERVED' | 'COMMITTED' | 'IN_TRANSIT_OUT' | 'AT_DESTINATION'

export interface RollbackLeg {
  readonly id: string
  readonly legSequence: number
  readonly direction: 'FORWARD' | 'RETURN'
  /** Set when it leaves one of our locations — a first movement out. */
  readonly shipFromLocationId?: string | null | undefined
  /** When the pickup request was drawn. */
  readonly pickupRequestedAt?: Date | null | undefined
  readonly status: LegStatus
  readonly challanNumber: string | null
  readonly demoRequestId: string | null
  readonly carrierCode: string | null
  readonly carrierToken: string | null
  readonly awbNumber: string | null
  readonly ewayBillNumber: string | null
  readonly docketSentAt: Date | null
  readonly dispatchedAt: Date | null
  readonly deliveredAt: Date | null
  readonly installedAt: Date | null
  readonly workOrderNumber: string | null
  readonly legDueDate: Date | null
  readonly releasedAt: Date | null
  readonly deInstalledAt: Date | null
  readonly createdAt: Date
}

export interface RollbackFacts {
  readonly leg: RollbackLeg
  readonly caseRef: string
  readonly caseOpen: boolean
  /** Whether the unit is installed by an engineer. Silence reads as yes, as everywhere. */
  readonly installs: boolean
  /** This leg's dispatch is the one the 180-day clock started from. */
  readonly startedTheStatutoryClock: boolean
  /** The movement that took over from this one — a return or an onward move — if any. */
  readonly superseding: {
    readonly id: string
    readonly direction: 'FORWARD' | 'RETURN'
    readonly challanNumber: string | null
    readonly createdAt: Date
    /** It has left: a return in transit or home, an onward move dispatched or further. */
    readonly moved: boolean
  } | null
  /** The booking behind this movement, for going back past its approval. */
  readonly request: { readonly status: string; readonly approver: string | null } | null
  /** More time asked for on this demo and not yet decided. */
  readonly waitingExtension: boolean
}

export interface RollbackTarget {
  /** The rail stop it is offered on. */
  readonly key: string
  readonly label: string
  readonly may: boolean
  /** Why not, as the person pressing it should read it. */
  readonly why?: string | undefined
  /** Everything it takes away, one sentence each, shown before anybody says yes. */
  readonly loses: readonly string[]
  /** How it is applied. */
  readonly apply: RollbackApply
}

export interface RollbackApply {
  /** The status this leg takes, where it stays standing. Null when the leg is cancelled. */
  readonly status: LegStatus | null
  /** Leg columns that go back to null. */
  readonly clears: readonly string[]
  readonly custody: Custody | null
  /**
   * The units go back onto the movement this one took over from.
   *
   * Set where the stage is before this leg's own dispatch, which only an
   * onward move or a return can go back past: the box is with its holder
   * again, so its custody names the holder's movement, as it did before the
   * box left. It kept naming this one, and Where things are drew a unit at a
   * customer under this movement's other end -- Chennai, or the next customer.
   */
  readonly handsBack: boolean
  /** The start of the demo allowance goes, so both of its promises go with it. */
  readonly stopsTheDemoClock: boolean
  /** Cancel the movement that took over from this one first. */
  readonly cancelsSuperseding: boolean
  /** This leg is cancelled, its challan number burnt. */
  readonly cancelsThisLeg: boolean
  /** Its booking goes back to its approver, with the unit held for it again. */
  readonly reopensTheRequest: boolean
}

export interface RollbackPlan {
  /** Every earlier stop, in rail order, whether it may be gone back to or not. */
  readonly targets: readonly RollbackTarget[]
  /** Why nothing here can be taken back at all, where that is the answer. */
  readonly why?: string | undefined
}

// ---- the columns each stage wrote ---------------------------------------------------

/**
 * Asked, booked, papered and sent: the pickup request's stamp, the booking,
 * its waybill, the e-way bill, the docket. The request's stamp goes with the
 * booking because the rail read it as the booking: going back past a booking
 * left "Pick-up booked" ticked on the rail.
 */
const BOOKED = [
  'pickupRequestedAt',
  'pickupBookedAt',
  'carrierCode',
  'carrierToken',
  'awbNumber',
  'ewayBillNumber',
  'ewayBillRequestedAt',
  'docketSentAt',
]
const DISPATCHED = ['dispatchedAt', 'dispatchConfirmationRef']
const DELIVERED = ['deliveredAt']
const INSTALLED = ['installedAt', 'workOrderNumber']
const RELEASED = ['releasedAt', 'releaseNote', 'deInstallRequestedAt', 'deInstalledAt']

interface Stage {
  readonly key: string
  readonly label: string
  readonly rank: number
  /** What going back to it sets the status to; null for the stages that cancel. */
  readonly status: LegStatus | null
  /** The columns this stage's successors wrote — cleared by going back to it. */
  readonly after: readonly string[]
}

const dated = (at: Date | null): string => (at ? dayLabel(at) : 'a date not recorded')

// ---- where a leg stands ----------------------------------------------------------------

function forwardRank(leg: RollbackLeg, installs: boolean): number {
  switch (leg.status) {
    case 'APPROVED':
    case 'CHALLAN_GENERATED':
    case 'SIGNED':
      return 2
    case 'PICKUP_BOOKED':
      return 3
    case 'DISPATCHED':
      return 4
    case 'DELIVERED':
      return 6
    case 'INSTALLED':
    case 'IN_USE':
    case 'DUE_SOON':
    case 'OVERDUE':
      return installs && leg.installedAt ? 7 : 6
    case 'RELEASED':
      return 8
    case 'RETURN_LEG_RAISED':
    case 'ONWARD_LEG_RAISED':
      return 9
    default:
      return -1
  }
}

function returnRank(status: LegStatus): number {
  switch (status) {
    case 'RETURN_REQUESTED':
      return 0.5
    case 'CHALLAN_GENERATED':
    case 'SIGNED':
      return 1
    case 'PICKUP_BOOKED':
      return 2
    case 'RETURN_IN_TRANSIT':
      return 3
    default:
      return -1
  }
}

/** The stops a first movement out of Chennai goes back to. */
function firstLegStages(installs: boolean, challan: boolean): Stage[] {
  return [
    { key: 'requested', label: 'Requested', rank: 1, status: null, after: [] },
    {
      key: 'approved',
      label: 'Approved',
      rank: 2,
      status: challan ? 'CHALLAN_GENERATED' : 'APPROVED',
      after: [...BOOKED, ...DISPATCHED, ...DELIVERED, ...INSTALLED, ...RELEASED],
    },
    { key: 'pickup', label: 'Pick-up booked', rank: 3, status: 'PICKUP_BOOKED', after: [...DISPATCHED, ...DELIVERED, ...INSTALLED, ...RELEASED] },
    { key: 'picked', label: 'Picked up', rank: 4, status: 'DISPATCHED', after: [...DELIVERED, ...INSTALLED, ...RELEASED] },
    { key: 'delivered', label: 'Delivered', rank: 6, status: 'DELIVERED', after: [...INSTALLED, ...RELEASED] },
    ...(installs ? [{ key: 'installed', label: 'Installed', rank: 7, status: 'INSTALLED' as LegStatus, after: RELEASED }] : []),
    { key: 'released', label: 'Released', rank: 8, status: 'RELEASED', after: [] },
  ]
}

/**
 * The stops an onward move goes back to: the same shape, one customer to the
 * next. Its first stop is the previous customer's release — before this
 * booking was approved — and its own release is `finished`.
 */
function onwardStages(installs: boolean, challan: boolean): Stage[] {
  return [
    { key: 'released', label: 'Released', rank: 1, status: null, after: [] },
    {
      key: 'challan',
      label: 'Challan drawn',
      rank: 2,
      status: challan ? 'CHALLAN_GENERATED' : 'APPROVED',
      after: [...BOOKED, ...DISPATCHED, ...DELIVERED, ...INSTALLED, ...RELEASED],
    },
    { key: 'pickup', label: 'Pick-up booked', rank: 3, status: 'PICKUP_BOOKED', after: [...DISPATCHED, ...DELIVERED, ...INSTALLED, ...RELEASED] },
    { key: 'picked', label: 'Picked up', rank: 4, status: 'DISPATCHED', after: [...DELIVERED, ...INSTALLED, ...RELEASED] },
    { key: 'delivered', label: 'Delivered', rank: 6, status: 'DELIVERED', after: [...INSTALLED, ...RELEASED] },
    ...(installs ? [{ key: 'installed', label: 'Installed', rank: 7, status: 'INSTALLED' as LegStatus, after: RELEASED }] : []),
    { key: 'finished', label: 'Demo finished', rank: 8, status: 'RELEASED', after: [] },
  ]
}

/** The stops a return goes back to. Before its challan is the release it followed. */
function returnStages(): Stage[] {
  return [
    { key: 'released', label: 'Released', rank: 0, status: null, after: [] },
    { key: 'challan', label: 'Challan drawn', rank: 1, status: 'CHALLAN_GENERATED', after: [...BOOKED, ...DISPATCHED] },
    { key: 'pickup', label: 'Pick-up booked', rank: 2, status: 'PICKUP_BOOKED', after: DISPATCHED },
  ]
}

// ---- the plan ------------------------------------------------------------------------------

export function rollbackPlan(facts: RollbackFacts): RollbackPlan {
  const { leg } = facts

  if (!facts.caseOpen) return { targets: [], why: `${facts.caseRef} is closed. A closed case is not reopened a stage at a time.` }
  if (leg.status === 'CANCELLED' || leg.status === 'REJECTED') {
    return { targets: [], why: 'A cancelled movement stays cancelled: its challan number is burnt for good.' }
  }
  if (leg.status === 'GRN_RECORDED') {
    return { targets: [], why: 'It is home and its GRN is recorded. That is where a movement ends.' }
  }

  return leg.direction === 'RETURN' ? returnPlan(facts) : forwardPlan(facts)
}

function forwardPlan(facts: RollbackFacts): RollbackPlan {
  const { leg } = facts
  // Where the leg left from, not how many came before it: a first movement
  // drawn again after a rollback is still a first movement.
  const onward = isOnwardLeg({ direction: leg.direction, shipFromLocationId: leg.shipFromLocationId ?? null })
  const rank = forwardRank(leg, facts.installs)
  if (rank < 0) return { targets: [], why: 'This movement has not been approved yet, so there is no stage to go back to.' }

  const stages = (onward ? onwardStages : firstLegStages)(facts.installs, Boolean(leg.challanNumber)).filter(
    (stage) => stage.rank < rank,
  )
  const dispatched = Boolean(leg.dispatchedAt)

  return {
    targets: stages.map((stage) => {
      const crossesApproval = stage.status === null
      const apply: RollbackApply = {
        status: stage.status,
        clears: crossesApproval ? [...BOOKED, ...DISPATCHED, ...DELIVERED, ...INSTALLED, ...RELEASED] : stage.after,
        custody: custodyForward(stage, onward, dispatched),
        // Back before an onward move left: with the last customer, on their movement.
        handsBack: onward && dispatched && stage.rank < 4,
        stopsTheDemoClock: stopsTheClock(facts, stage.rank),
        cancelsSuperseding: rank === 9,
        cancelsThisLeg: crossesApproval,
        reopensTheRequest: crossesApproval,
      }
      const why = refusalForward(facts, stage, rank)
      return {
        key: stage.key,
        label: stage.label,
        may: why === null,
        ...(why ? { why } : {}),
        loses: losses(facts, apply),
        apply,
      }
    }),
  }
}

function returnPlan(facts: RollbackFacts): RollbackPlan {
  const { leg } = facts
  const rank = returnRank(leg.status)
  if (rank < 0) return { targets: [], why: 'Nothing on this movement can be taken back from where it stands.' }

  const stages = returnStages().filter((stage) => stage.rank < rank)
  return {
    targets: stages.map((stage) => {
      const cancels = stage.status === null
      const apply: RollbackApply = {
        status: stage.status,
        clears: cancels ? [...BOOKED, ...DISPATCHED] : stage.after,
        // The box is at the customer again, whatever it was doing, on the movement that took it there.
        custody: leg.dispatchedAt ? 'AT_DESTINATION' : null,
        handsBack: Boolean(leg.dispatchedAt),
        stopsTheDemoClock: false,
        cancelsSuperseding: false,
        cancelsThisLeg: cancels,
        reopensTheRequest: false,
      }
      return { key: stage.key, label: stage.label, may: true, loses: losses(facts, apply), apply }
    }),
  }
}

function custodyForward(stage: Stage, onward: boolean, dispatched: boolean): Custody | null {
  /*
   * Past its own approval: a first movement's unit is held for the booking
   * again at Chennai. An onward move's stands with the last customer, which
   * needs writing only where the move had taken it away -- left unwritten, a
   * box that had gone stayed on the road for good.
   */
  if (stage.status === null) return onward ? (dispatched ? 'AT_DESTINATION' : null) : 'RESERVED'
  switch (stage.status) {
    case 'APPROVED':
    case 'CHALLAN_GENERATED':
    case 'PICKUP_BOOKED':
      // Still at Chennai, committed to this case — or still with the last customer.
      return onward ? 'AT_DESTINATION' : 'COMMITTED'
    case 'DISPATCHED':
      return 'IN_TRANSIT_OUT'
    default:
      return 'AT_DESTINATION'
  }
}

/** Whether going back to a stage takes away what started the demo allowance. */
function stopsTheClock(facts: RollbackFacts, targetRank: number): boolean {
  if (!facts.leg.legDueDate) return false
  // Installed units start at the installation; a plug-and-play unit at the arrival.
  return facts.installs ? targetRank < 7 : targetRank < 6
}

function refusalForward(facts: RollbackFacts, stage: Stage, rank: number): string | null {
  const { leg } = facts
  if (rank === 9 && facts.superseding?.moved) {
    const which = facts.superseding.direction === 'RETURN' ? 'The trip home' : 'The move to the next customer'
    return `${which} has already left. Roll that movement back first.`
  }
  if (facts.startedTheStatutoryClock && leg.dispatchedAt && stage.rank < 4) {
    return 'The 180-day clock started when this left Chennai, and it never restarts.'
  }
  if (stage.status === null) {
    if (!leg.demoRequestId) return 'This movement was not raised from a booking, so there is no approval to go back to.'
    if (facts.request && facts.request.status !== 'APPROVED') {
      return 'The booking has moved on since it was approved, so it cannot go back to its approver.'
    }
  }
  return null
}

// ---- what it loses, in words ------------------------------------------------------------

function losses(facts: RollbackFacts, apply: RollbackApply): string[] {
  const { leg } = facts
  const out: string[] = []
  const clears = new Set(apply.clears)

  if (apply.cancelsSuperseding && facts.superseding) {
    const other = facts.superseding
    const what = other.direction === 'RETURN' ? 'The return' : 'The move to the next customer'
    out.push(
      other.challanNumber
        ? `${what}, challan ${other.challanNumber}, is cancelled; its number is never used again.`
        : `${what}, raised ${dayLabel(other.createdAt)}, is cancelled.`,
    )
  }

  if (apply.cancelsThisLeg) {
    const what = leg.direction === 'RETURN' ? 'This return' : 'This movement'
    out.push(
      leg.challanNumber
        ? `${what}'s challan, ${leg.challanNumber}, is cancelled; its number is never used again.`
        : `${what} is cancelled.`,
    )
  }
  if (apply.reopensTheRequest) {
    out.push(`The booking goes back to ${facts.request?.approver ?? 'its approver'}, and approving it again draws a new challan.`)
  }

  const carrier = carrierName(leg.carrierCode)
  if (clears.has('pickupRequestedAt') && leg.pickupRequestedAt) {
    out.push(`The pickup request drawn ${dayLabel(leg.pickupRequestedAt)} stays on record; the next is drawn again.`)
  }
  if (clears.has('carrierToken') && leg.carrierToken) out.push(`The ${carrier} booking, token ${leg.carrierToken}.`)
  if (clears.has('awbNumber') && leg.awbNumber) out.push(`Waybill ${leg.awbNumber}.`)
  if (clears.has('ewayBillNumber') && leg.ewayBillNumber) {
    out.push(`E-way bill ${leg.ewayBillNumber}, which is recorded again with its paper.`)
  }
  if (clears.has('docketSentAt') && leg.docketSentAt) {
    out.push(`The docket sent ${dayLabel(leg.docketSentAt)} stays on record; the next one goes as a resend.`)
  }
  if (clears.has('dispatchedAt') && leg.dispatchedAt) out.push(`The dispatch on ${dated(leg.dispatchedAt)}.`)
  if (clears.has('deliveredAt') && leg.deliveredAt) out.push(`The arrival on ${dated(leg.deliveredAt)}.`)
  if (clears.has('installedAt') && leg.installedAt) {
    out.push(`The installation on ${dated(leg.installedAt)}${leg.workOrderNumber ? `, work order ${leg.workOrderNumber}` : ''}.`)
  }
  if (apply.stopsTheDemoClock && leg.legDueDate) {
    out.push(
      `The demo window, back by ${dayLabel(leg.legDueDate)}; it starts again at the next ${facts.installs ? 'installation' : 'arrival'}.`,
    )
  }
  if (clears.has('releasedAt') && leg.releasedAt) {
    out.push(`The end of the demo on ${dated(leg.releasedAt)}${leg.deInstalledAt ? ', and the de-installation with it' : ''}.`)
  }
  if (facts.waitingExtension && (apply.stopsTheDemoClock || apply.cancelsThisLeg)) {
    out.push('The request for more time, still waiting on a decision, is withdrawn.')
  }
  if (!out.length) out.push('Nothing recorded after this stage is lost.')
  return out
}
