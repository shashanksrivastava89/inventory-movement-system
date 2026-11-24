/**
 * Where a unit stands, and the register counted by it: the one rule every count
 * of the demo inventory reads (29-Sep-2026, Shashank: "numbers must match
 * across - no inconsistency please").
 *
 * Inventory said "28 out" over an Out list of 27 rows, because the list read a
 * unit with no serial as on the shelf whatever its custody, and the heading
 * did not. Where things are counted open cases by their movement's status, so
 * a booking being packed at Chennai was "on the road" and a movement carrying
 * two units was one. Master data's Standing filter had words of its own. Now
 * each of them classifies a unit by its custody through `standingOf`, and a
 * count of the register is `countRegister` over the units themselves -- every
 * active one, a unit with no custody row standing on the shelf.
 *
 * Pure (C-1). The SPA's copy (`src/Dims.Web/src/domain/register.ts`) says the
 * same, and a test there holds the two together.
 */

/** On the shelf; out (claimed at Chennai, on the road, at a customer); or out of action. */
export type Standing = 'shelf' | 'packing' | 'road' | 'customer' | 'blocked'

const STANDING: Readonly<Record<string, Standing>> = {
  AVAILABLE: 'shelf',
  RESERVED: 'packing',
  COMMITTED: 'packing',
  IN_TRANSIT_OUT: 'road',
  IN_TRANSIT_IN: 'road',
  AT_DESTINATION: 'customer',
  BLOCKED: 'blocked',
  WITH_SERVICE: 'blocked',
  INACTIVE: 'blocked',
}

/** A unit's standing from its custody. No custody row is the shelf, as every list has drawn it. */
export function standingOf(custody: string | null | undefined): Standing {
  return STANDING[custody ?? 'AVAILABLE'] ?? 'shelf'
}

/** The custody values a standing covers, for a filter the database applies. */
export function custodiesOf(standing: Standing): string[] {
  return Object.keys(STANDING).filter((custody) => STANDING[custody] === standing)
}

export interface RegisterCount {
  readonly total: number
  readonly shelf: number
  readonly packing: number
  readonly road: number
  readonly customer: number
  readonly blocked: number
}

/** The register counted by standing: the parts always add up to the whole. */
export function countRegister(custodies: readonly (string | null | undefined)[]): RegisterCount {
  const count = { total: custodies.length, shelf: 0, packing: 0, road: 0, customer: 0, blocked: 0 }
  for (const custody of custodies) count[standingOf(custody)] += 1
  return count
}

/** Out: claimed at Chennai, on the road either way, or at a customer. */
export function outOf(count: RegisterCount): number {
  return count.packing + count.road + count.customer
}
