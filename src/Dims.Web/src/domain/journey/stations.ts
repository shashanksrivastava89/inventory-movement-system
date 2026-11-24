/**
 * The stops of a movement, and what DIMS holds a stamp for.
 *
 * The business described the journey in one breath — "Available (origin) →
 * Requested (destination) → Approved (Feargal) → Pick-up scheduled → Picked → On
 * the way → Delivered → Released" — and that sentence is what these stations
 * are. The words are the parties' own: "On its way" is a stop, not a status,
 * because a person looking for their instrument thinks "it is on its way".
 *
 * ## Stamps, not statuses
 *
 * A stop is done because DIMS holds the date it happened, not because the leg
 * has reached a status that implies it. That is what lets one rail serve the
 * desk and the requestor: a stamp is a fact, and both of them are looking at
 * the same facts. The status table below is only a floor, for the two stops
 * DIMS keeps no stamp for and for a request that has no leg yet.
 *
 * A stop with no stamp shows a blank rather than an invented date.
 */

import type { LegSummary, RequestSummary } from '../../api/client'
import { formatDate } from '../../lib/format'
import { carrierName, shortPlaceName } from './names'
import { buildRail, type RailNode, type RailStop } from './rail'
import { isShut } from './status'

const on = (at: string | null | undefined): string | undefined => (at ? formatDate(at) : undefined)

const stop = (key: string, label: string, extra: Omit<RailStop, 'key' | 'label'> = {}): RailStop => ({
  key,
  label,
  ...extra,
})

/**
 * The trip out, as indices: available 0, requested 1, approved 2, pickup 3,
 * picked 4, transit 5, delivered 6, released 7.
 *
 * The number is the last stop the status says is behind you. It is a floor
 * under the stamps, not a replacement for them, which is why APPROVED and
 * SUBMITTED are no longer the same number: the old table gave both of them the
 * approval stop, because "now" could mean either being decided or just
 * decided. Under one semantic they are two different places on the line.
 */
const FORWARD_IMPLIES: Readonly<Record<string, number>> = {
  DRAFT: 0,
  SUBMITTED: 1,
  AWAITING_STOCK: 1,
  VALIDATED: 1,
  PENDING_APPROVAL: 1,
  REJECTED: 1,
  APPROVED: 2,
  CHALLAN_GENERATED: 2,
  SIGNED: 2,
  PICKUP_BOOKED: 3,
  DISPATCHED: 4,
  DELIVERED: 6,
  INSTALLED: 6,
  IN_USE: 6,
  DUE_SOON: 6,
  OVERDUE: 6,
  RELEASED: 7,
  RETURN_REQUESTED: 7,
  RETURN_LEG_RAISED: 7,
  RETURN_IN_TRANSIT: 7,
  ONWARD_LEG_RAISED: 7,
  GRN_RECORDED: 7,
}

/** The trip on or home: released 0, challan 1, pickup 2, picked 3, transit 4, last 5. */
const RETURN_IMPLIES: Readonly<Record<string, number>> = {
  RETURN_REQUESTED: 0,
  RETURN_LEG_RAISED: 0,
  APPROVED: 1,
  CHALLAN_GENERATED: 1,
  SIGNED: 1,
  PICKUP_BOOKED: 2,
  DISPATCHED: 3,
  RETURN_IN_TRANSIT: 3,
  DELIVERED: 4,
  GRN_RECORDED: 5,
  // An onward move past its arrival: everything up to the arrival happened.
  INSTALLED: 5,
  IN_USE: 5,
  DUE_SOON: 5,
  OVERDUE: 5,
  RELEASED: 5,
  ONWARD_LEG_RAISED: 5,
}

export interface RailContext {
  /** Where the movement starts, for a leg that does not say. */
  readonly origin?: string | undefined
  /** The approver, by name — "Approved (Feargal)" is the ask, verbatim. */
  readonly approver?: string | undefined
  /**
   * When the instrument was released, for a journey that begins with it.
   *
   * A return leg's own `releasedAt` is always empty — the release happened on
   * the leg before it — so the stamp has to be handed in. `releaseBehind`
   * finds it. Without it the stop is not done, which is the point: a return
   * can be raised without anybody having released anything, and the rail used
   * to tick it regardless.
   */
  readonly releasedAt?: string | null | undefined
  /**
   * Whether an engineer installs it. Where one does, the installation is a
   * stop of its own on the desk's rail — a stage a movement can be rolled back
   * to without losing its arrival.
   */
  readonly installs?: boolean | undefined
}

/**
 * The release this journey started from: the newest one stamped on a leg
 * before it. Null when nobody released anything, which is a real state and
 * not a missing value.
 */
export function releaseBehind(
  legs: readonly LegSummary[],
  leg: Pick<LegSummary, 'id' | 'legSequence'>,
): string | null {
  return (
    legs
      .filter((each) => each.id !== leg.id && each.legSequence <= leg.legSequence && each.releasedAt)
      .sort((a, b) => b.legSequence - a.legSequence)[0]?.releasedAt ?? null
  )
}

/**
 * When the pickup was booked, where it has been. A booking older than its
 * stamp still shows as booked — its carrier token says so — just without a date.
 */
function bookedWhen(leg: LegSummary): { when?: string; done?: true } {
  const when = on(leg.pickupBookedAt)
  if (when) return { when, done: true }
  return leg.carrierToken || leg.awbNumber ? { done: true } : {}
}

/** The forward stops of a leg, with every stamp the leg actually holds. */
function forwardStops(leg: LegSummary, context: RailContext): RailStop[] {
  const from = shortPlaceName(leg.from ?? context.origin ?? 'Chennai')
  const to = shortPlaceName(leg.toCity ?? leg.to)
  const carrier = carrierName(leg.carrierCode)

  return [
    stop('available', 'Available', { note: from, done: true }),
    stop('requested', 'Requested', { note: to, waiting: 'not sent yet' }),
    stop('approved', 'Approved', {
      ...(context.approver ? { note: context.approver } : {}),
      ...(leg.challanDate ? { when: on(leg.challanDate), done: true } : {}),
      waiting: context.approver ? `with ${context.approver}` : 'with the approver',
    }),
    /*
     * The booking, not the request. It read the pickup request's stamp, which
     * is written when the form is drawn — so a pickup somebody had only asked
     * for showed as booked, and going back past the booking left it ticked.
     */
    stop('pickup', 'Pick-up booked', {
      note: from,
      ...bookedWhen(leg),
      waiting: 'Sales Admin books the carrier',
    }),
    // One event, two stops: the box leaving is what DIMS records, and the
    // journey after it has no separate stamp until it arrives.
    stop('picked', 'Picked up', {
      ...(leg.dispatchedAt ? { when: on(leg.dispatchedAt), done: true } : {}),
      waiting: carrier ? `${carrier} collects` : 'the carrier collects',
    }),
    stop('transit', 'On its way', { waiting: carrier ? `with ${carrier}` : 'with the carrier' }),
    stop('delivered', 'Delivered', {
      note: to,
      ...(leg.deliveredAt ? { when: on(leg.deliveredAt), done: true } : {}),
      waiting: `on its way to ${to}`,
    }),
    ...(context.installs ? [installedStop(leg)] : []),
    /*
     * The one stop on this journey that nothing downstream proves.
     *
     * Every stop before it is a consequence of the next — a box that was
     * delivered was picked up. The release is a decision somebody makes, and
     * raising the return does not mean anybody made it, which is how a step
     * that had not happened came to show as done.
     */
    stop('released', 'Released', {
      implied: false,
      ...(leg.releasedAt ? { when: on(leg.releasedAt), done: true } : {}),
      waiting: 'with the customer',
    }),
  ]
}

/** The trip on, or home, which is the same shape with a different last stop. */
function returnStops(leg: LegSummary, context: RailContext): RailStop[] {
  const from = shortPlaceName(leg.from ?? 'the customer')
  const to = shortPlaceName(leg.to)
  const carrier = carrierName(leg.carrierCode)
  const home = leg.direction === 'RETURN'
  const released = context.releasedAt ?? leg.releasedAt ?? null

  return [
    // Not `done: true` because a return leg exists: that was the assertion
    // that made this journey start with something that may never have
    // happened. The stamp says, or the stop says it was skipped.
    stop('released', 'Released', {
      implied: false,
      note: from,
      ...(released ? { when: on(released), done: true } : {}),
    }),
    stop('challan', 'Challan drawn', {
      ...(leg.challanDate ? { when: on(leg.challanDate), done: true } : {}),
      waiting: 'Sales Admin draws it',
    }),
    stop('pickup', 'Pick-up booked', {
      ...bookedWhen(leg),
      waiting: 'Sales Admin books the carrier',
    }),
    stop('picked', 'Picked up', {
      ...(leg.dispatchedAt ? { when: on(leg.dispatchedAt), done: true } : {}),
      waiting: carrier ? `${carrier} collects` : 'the carrier collects',
    }),
    stop('transit', 'On its way', { waiting: carrier ? `with ${carrier}` : 'with the carrier' }),
    home
      ? stop('received', 'Received', {
          note: to,
          ...(leg.grnRecordedAt ? { when: on(leg.grnRecordedAt), done: true } : {}),
          waiting: 'Chennai checks it in',
        })
      : stop('delivered', 'Delivered', {
          note: to,
          ...(leg.deliveredAt ? { when: on(leg.deliveredAt), done: true } : {}),
          waiting: `on its way to ${to}`,
        }),
    /*
     * An onward move is a demo of its own at the next customer: its
     * installation and its own end are stages it can be rolled back to.
     */
    ...(!home && context.installs ? [installedStop(leg)] : []),
    ...(!home
      ? [
          stop('finished', 'Demo finished', {
            implied: false,
            ...(leg.releasedAt ? { when: on(leg.releasedAt), done: true } : {}),
            waiting: 'with the customer',
          }),
        ]
      : []),
  ]
}

/** The installation, stamped or waiting on the engineer. Never implied by the status. */
function installedStop(leg: LegSummary): RailStop {
  return stop('installed', 'Installed', {
    implied: false,
    ...(leg.installedAt ? { when: on(leg.installedAt), done: true } : {}),
    waiting: 'the engineer installs it',
  })
}

/**
 * One leg's journey. A forward leg is the trip out; a return or onward leg is
 * the trip on, which is the same shape with a different last stop.
 */
export function railForLeg(leg: LegSummary, context: RailContext = {}): RailNode[] {
  const onward = leg.direction === 'RETURN' || leg.isOnward
  const stops = onward ? returnStops(leg, context) : forwardStops(leg, context)
  const table = onward ? RETURN_IMPLIES : FORWARD_IMPLIES
  const stopped = isShut(leg.status)

  return buildRail(stops, {
    // A stopped leg is placed by its stamps alone: the status says nothing
    // about how far it got before somebody ended it.
    impliedDone: stopped ? -1 : table[leg.status] ?? -1,
    ...(stopped ? { bad: leg.status === 'REJECTED' ? 'declined' : 'cancelled' } : {}),
  })
}

/**
 * Before a leg exists there is still a journey, and it is the one the
 * requestor is watching. A request knows only that it was sent and who has it.
 */
export function railForRequest(request: RequestSummary, approver?: string | undefined): RailNode[] {
  const to = shortPlaceName(request.shipTo?.city ?? request.city ?? request.customer ?? 'the customer')
  const stops: RailStop[] = [
    stop('available', 'Available', { note: 'Chennai', done: true }),
    stop('requested', 'Requested', {
      note: to,
      ...(request.submittedAt ? { when: on(request.submittedAt), done: true } : {}),
      waiting: 'not sent yet',
    }),
    stop('approved', 'Approved', {
      ...(approver ? { note: approver } : {}),
      waiting: approver ? `with ${approver}` : 'with the approver',
    }),
    stop('pickup', 'Pick-up booked', { note: 'Chennai', waiting: 'Sales Admin books the carrier' }),
    stop('picked', 'Picked up', { waiting: 'the carrier collects' }),
    stop('transit', 'On its way', { waiting: 'with the carrier' }),
    stop('delivered', 'Delivered', { note: to, waiting: `on its way to ${to}` }),
    stop('released', 'Released', { waiting: 'with the customer' }),
  ]
  const stopped = request.status === 'REJECTED' || request.status === 'WITHDRAWN'
  return buildRail(stops, {
    impliedDone: FORWARD_IMPLIES[request.status] ?? -1,
    ...(stopped ? { bad: request.status === 'REJECTED' ? 'declined' : 'withdrawn' } : {}),
  })
}
