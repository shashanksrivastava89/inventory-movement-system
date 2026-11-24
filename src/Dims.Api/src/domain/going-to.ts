/**
 * Where a unit being packed is going: the destination of the booking that holds it.
 *
 * A unit claimed at Chennai has no movement of its own yet -- custody names one
 * only from the dispatch -- so the unit list's city was the shelf it stands on,
 * and Inventory drew that as a destination: "Being packed · to Chennai" for a
 * box bound for Jodhpur (29-Sep-2026). The booking knows where it is going; this
 * says which booking.
 *
 * Two holds are a booking's, and nothing else is:
 *
 *  - ACTIVE, the review's award (custody RESERVED). One per unit, by the
 *    partial unique index.
 *  - CONSUMED, what the approval makes of it (COMMITTED). A consumed hold
 *    outlives its trip -- the first booking of a journey that went on to a
 *    second customer stays APPROVED, holding its unit, for good -- so one
 *    counts only while its booking's forward movement is still open.
 *
 * A REQUESTED claim holds nothing: several bookings may ask for one unit, the
 * review panel reads them as the contention, and the award strikes all but the
 * one it keeps. Where no hold answers, nothing does, and the row says where the
 * unit stands.
 *
 * Pure (C-1).
 */

import { openLegOf } from './leg-state-machine'
import { standingOf } from './register'

/** A booking's claim on a unit, as the unit list reads it. */
export interface Claim {
  /** `Reservation.status`. */
  readonly status: string
  /** The booking's forward movements, in any order: none before its approval. */
  readonly legs: readonly { readonly status: string }[]
  /** Where the booking is going: its ship-to's city. */
  readonly city: string | null | undefined
}

/** The city the booking holding a unit is taking it to, for a unit being packed; null otherwise. */
export function goingToOf(custody: string | null | undefined, claims: readonly Claim[]): string | null {
  if (standingOf(custody) !== 'packing') return null
  const hold =
    claims.find((claim) => claim.status === 'ACTIVE') ??
    claims.find((claim) => claim.status === 'CONSUMED' && openLegOf(claim.legs) !== undefined)
  return hold?.city?.trim() || null
}
