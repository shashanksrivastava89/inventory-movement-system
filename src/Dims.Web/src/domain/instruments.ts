/**
 * The register, in three answers.
 *
 * The filter row this replaces offered every custody value the enum has, and
 * eight equally weighted options is eight decisions to make before making the
 * one you came for. Nobody ever wanted IN_TRANSIT_IN specifically — they
 * wanted to know what is out.
 *
 * The grouping is not a second table of statuses: it reads `placeOfUnit`,
 * which is the one place custody collapses onto somewhere a person can point
 * at. A status this file has never heard of still lands somewhere sensible.
 */

import type { AssetRow } from '../api/client'
import { placeOfUnit, placeRole, type Facing } from './place'
import { countRegister, outOf, outParts, standingOf, type RegisterCount } from './register'
import { unitLabel } from './unit-label'

/** On the shelf, out with somebody, or out of action. */
export type UnitGroup = 'shelf' | 'out' | 'blocked'

export type UnitLens = 'all' | UnitGroup

/** The lens a unit sits in, by the register's one rule (`domain/register.ts`). */
export function groupOfUnit(custodyStatus: string | null | undefined): UnitGroup {
  const standing = standingOf(custodyStatus)
  if (standing === 'shelf') return 'shelf'
  if (standing === 'blocked') return 'blocked'
  return 'out'
}

/**
 * What the screen opens on.
 *
 * The units that are out are the ones with a clock running and somebody
 * holding them; the 360 on the shelf are inventory and answer a question
 * nobody arrives with. So "out" is the default and the order runs from the
 * ones that need watching to the ones that do not.
 */
export function readLens(value: string | null): UnitLens {
  return value === 'shelf' || value === 'out' || value === 'blocked' || value === 'all' ? value : 'out'
}

export function inLens(row: AssetRow, lens: UnitLens): boolean {
  return lens === 'all' || groupOfUnit(row.status) === lens
}

export function unitsInLens(rows: readonly AssetRow[], lens: UnitLens): AssetRow[] {
  return rows.filter((row) => inLens(row, lens))
}

/** A unit that is out carries clocks; one on the shelf has nothing to show. */
export function hasClocks(row: AssetRow): boolean {
  return Boolean(row.caseId) && groupOfUnit(row.status) === 'out'
}

// ---- the words above the list ----------------------------------------------

/*
 * Counted from the rows on the screen, by the rule that files each row under
 * its lens, so the heading, every lens and the list cannot disagree (29-Sep-2026:
 * the heading came from a second request that read custody while the list read
 * a unit with no serial as on the shelf -- "28 out" over 27 rows).
 */
export function registerOfRows(rows: readonly AssetRow[]): RegisterCount {
  return countRegister(rows.map((row) => row.status))
}

/** "None" rather than "No", because it stands on its own as a sentence. */
function tally(n: number): string {
  return n === 0 ? 'None' : String(n)
}

export function registerHeading(count: RegisterCount | null): string {
  if (!count) return 'The register.'
  const head = `${tally(count.shelf)} on the shelf. ${tally(outOf(count))} out.`
  return count.blocked > 0 ? `${head} ${count.blocked} out of action.` : head
}

/** "370 in the register. Out: 17 being packed · 2 on the road · 9 at customers." */
export function registerSub(count: RegisterCount | null, loading: boolean): string {
  if (!count) return loading ? 'Counting the register.' : ''
  const parts = outParts(count)
  return parts ? `${count.total} in the register. Out: ${parts}.` : `${count.total} in the register.`
}

/** How many a lens holds, from the same count: what its chip says and its list shows. */
export function lensCount(count: RegisterCount, lens: UnitLens): number {
  if (lens === 'all') return count.total
  if (lens === 'shelf') return count.shelf
  if (lens === 'blocked') return count.blocked
  return outOf(count)
}

/**
 * The city a unit's row names, and which of the three it is.
 *
 * Custody names a movement only from the dispatch, so a unit being packed has
 * the Chennai shelf for its `city`, and drawn as a destination that read "Being
 * packed · to Chennai" for a box bound for Jodhpur (29-Sep-2026). It is going
 * where the booking holding it is going; where the server found no booking,
 * the row says where it stands rather than send it to its own shelf.
 */
export function whereOfUnit(row: Pick<AssetRow, 'status' | 'city' | 'goingTo'>): {
  readonly city: string | null
  readonly role: Facing
} {
  const place = placeOfUnit(row.status)
  if (place !== 'packing') return { city: row.city, role: placeRole(place) }
  return row.goingTo ? { city: row.goingTo, role: 'to' } : { city: row.city, role: 'at' }
}

/** "728BR77990 · 1845000 · LSG" — what makes this unit that unit. */
export function unitIdentity(row: AssetRow): string {
  return [unitLabel(row), row.catalogueNumber, row.division].filter(Boolean).join(' · ')
}

/**
 * Why a unit is out of action, in the words somebody typed. The note says
 * more than the code does — "With service for repair, per the daily list"
 * tells Sales Admin something "With service" does not — so it leads when it
 * is there.
 */
export function blockWords(row: AssetRow, reasons: readonly { code: string; label: string }[]): string | null {
  if (groupOfUnit(row.status) !== 'blocked') return null
  const label = reasons.find((reason) => reason.code === row.blockReasonCode)?.label ?? row.blockReasonCode
  const parts = [label, row.blockNote].filter(Boolean)
  return parts.length ? parts.join(' — ') : 'Out of action'
}
