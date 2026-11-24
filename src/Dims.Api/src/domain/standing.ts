/**
 * Whether a leg has actually moved anything yet.
 *
 * A raised return, an approved onward move, even a booked pickup: paperwork.
 * The instrument stands where the previous leg left it until a courier has
 * it, and every screen that says "where is this" has to agree on that moment.
 * The status guard covers legs from before the return challan stamped its
 * dispatch date — a leg whose status says it is moving has moved, whatever
 * its dates say.
 */
export function hasNotMovedYet(leg: {
  readonly direction: string
  readonly shipFromLocationId: string | null
  readonly status: string
  readonly dispatchedAt: Date | string | null
}): boolean {
  // A first movement out of one of our locations: there is no leg before it
  // to stand at. Asked of where it leaves from rather than of its sequence,
  // which a first movement drawn again after a rollback does not start at.
  if (leg.direction === 'FORWARD' && leg.shipFromLocationId) return false
  if (leg.dispatchedAt) return false
  return !['DISPATCHED', 'RETURN_IN_TRANSIT', 'DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE', 'GRN_RECORDED'].includes(
    leg.status,
  )
}
