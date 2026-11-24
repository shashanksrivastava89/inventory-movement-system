/**
 * Leg direction (blueprint C-11, R-LEG-2).
 *
 * The forward-versus-return decision selects a statutory number series, so it
 * has to be a domain rule tested against the origin-warehouse flag rather than
 * a user choice. A mislabelled leg draws from the wrong series and cannot be
 * corrected once the challan is issued.
 *
 * No API accepts a direction or a series code from a client. Every caller
 * routes through here.
 */

export type Direction = 'FORWARD' | 'RETURN'

export interface DestinationRef {
  /** The location the leg is going to, if it resolves to a Acme location. */
  readonly locationId?: string | null
  /** True when that location is the origin warehouse of this case. */
  readonly isOriginWarehouse?: boolean | null
}

/**
 * Any movement towards the case's origin warehouse is a Return. Everything
 * else is Forward, including a customer-to-customer hop.
 */
export function deriveDirection(destination: DestinationRef): Direction {
  return destination.isOriginWarehouse === true ? 'RETURN' : 'FORWARD'
}

/**
 * Whether a movement goes on from one customer to the next.
 *
 * Forward, and not out of one of our own locations. It was `legSequence > 1`
 * in nine places, which is also true of a return and of a first movement
 * drawn again after a rollback cancelled the one before it — a box that never
 * left Chennai read as leaving a customer. The leg view carries the answer as
 * `isOnward`, so the screens ask it rather than count.
 */
export function isOnwardLeg(leg: { readonly direction: string; readonly shipFromLocationId: string | null }): boolean {
  return leg.direction === 'FORWARD' && !leg.shipFromLocationId
}

/** Which statutory series a leg draws from, derived from the same fact. */
export function seriesCodeFor(direction: Direction): 'DEMO_FWD' | 'DEMO_RET' {
  return direction === 'RETURN' ? 'DEMO_RET' : 'DEMO_FWD'
}

/**
 * Resolves the destination against the case's origin location. Kept separate
 * from deriveDirection so the comparison rule has exactly one home.
 */
export function resolveDestination(
  shipToLocationId: string | null | undefined,
  originLocationId: string,
): DestinationRef {
  return {
    locationId: shipToLocationId ?? null,
    isOriginWarehouse: !!shipToLocationId && shipToLocationId === originLocationId,
  }
}

/**
 * Whether a ship-to address *is* one of our own locations.
 *
 * Three ways it can be, in order of trust:
 *
 *  - `BY_ID` — the address carries the location's id. Written only by the
 *    server, when a return is raised to the origin.
 *  - `BY_REGISTRATION` — same GSTIN and same pin code. A GSTIN belongs to one
 *    registrant, so this is our own site typed in as a customer — which is what
 *    the SAP master does with the Chennai warehouse, five spellings over.
 *  - `BY_NAME` — an exact name match on a row the server itself wrote
 *    (`partyType = 'ACME'`). The rule everything used to run on; kept for
 *    rows written before the id existed, and deliberately not extended to
 *    customer rows, where a name is not an identity.
 *
 * Nothing here is fuzzy. A wrong answer draws from the wrong statutory series.
 */
export interface ShipToIdentity {
  readonly locationId: string | null
  readonly partyType: string
  readonly name: string
  readonly gstin: string | null
  readonly pincode: string | null
}

export interface LocationIdentity {
  readonly id: string
  readonly name: string
  readonly gstin: string | null
  readonly pincode: string | null
}

export type LocationMatch = 'BY_ID' | 'BY_REGISTRATION' | 'BY_NAME'

const norm = (v: string | null | undefined): string => (v ?? '').replace(/\s+/g, '').toUpperCase()

export function shipToIsLocation(shipTo: ShipToIdentity, location: LocationIdentity): LocationMatch | null {
  if (shipTo.locationId && shipTo.locationId === location.id) return 'BY_ID'
  if (
    norm(shipTo.gstin) &&
    norm(shipTo.pincode) &&
    norm(shipTo.gstin) === norm(location.gstin) &&
    norm(shipTo.pincode) === norm(location.pincode)
  ) {
    return 'BY_REGISTRATION'
  }
  if (shipTo.partyType === 'ACME' && shipTo.name === location.name) return 'BY_NAME'
  return null
}
