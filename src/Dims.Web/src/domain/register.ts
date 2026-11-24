/**
 * Where a unit stands, and the register counted by it: the one rule every count
 * of the demo inventory reads (29-Sep-2026, Shashank: "numbers must match
 * across - no inconsistency please").
 *
 * The API's copy (`src/Dims.Api/src/domain/register.ts`) counts the fleet, the
 * map and Master data's filter; this one counts Inventory's heading and lenses
 * from the rows on the screen, and names the parts the way every screen says
 * them. `register.test.ts` holds the two copies of the rule to each other.
 *
 * Pure (C-1).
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

// ---- the words every screen says them in -----------------------------------------

/** A standing as Inventory's lens, the map and Master data's filter all say it. */
export const STANDING_WORDS: Readonly<Record<Standing, string>> = {
  shelf: 'on the shelf',
  packing: 'being packed',
  road: 'on the road',
  customer: 'at a customer',
  blocked: 'out of action',
}

/** What "out" is made of, the parts that are there: "17 being packed · 2 on the road · 9 at customers". */
export function outParts(count: RegisterCount): string {
  return [
    count.packing ? `${count.packing} being packed` : '',
    count.road ? `${count.road} on the road` : '',
    count.customer ? `${count.customer} at ${count.customer === 1 ? 'a customer' : 'customers'}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
