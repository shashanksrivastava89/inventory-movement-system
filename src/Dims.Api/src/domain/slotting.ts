/**
 * Slots: how a booking picks a unit without ever seeing one.
 *
 * A requestor asks for a product going to a city; the system holds units
 * standing in cities. What the requestor is offered is the meeting of the two —
 * a slot: a city and a return-by date, ranked so the nearest unit comes first.
 * The serial is bound internally and never shown; which physical box goes is
 * the system's business and, at review, Sales Admin's.
 *
 * Pure (C-1). Ranking, the return-by arithmetic and the auto-return trigger
 * all live here so they are testable without a database, and so the review
 * screen, the booking form and the hourly job cannot disagree.
 */

import { LEG_TRANSITIONS, type LegStatus } from './leg-state-machine'

const DAY_MS = 86_400_000

// ---------------------------------------------------------------------------
// Return-by: the only date a requestor is promised against.
// ---------------------------------------------------------------------------

export interface ReturnByInput {
  readonly today: Date
  /** The category's allowance. Null for category D, which has no leg TAT. */
  readonly categoryDays: number | null
  /**
   * The statutory due date of the case the unit is already out on. Null for a
   * unit with no live case (on the shelf), or one whose clock has not started.
   */
  readonly caseDueDate: Date | null
  /** Days the promise stops short of the statutory wall, so transit has margin. */
  readonly bufferDays: number
}

/**
 * The lower of the category's term and the case's wall minus the buffer.
 *
 * A fresh unit is promised the category term alone. A unit already out on a
 * case cannot be promised past the day it must start home — however generous
 * the category is. Null means no fixed date (category D on a fresh unit), and
 * a date already in the past is returned as it stands: the truth, not a
 * clamp.
 */
export function returnByDate(input: ReturnByInput): Date | null {
  const categoryTerm =
    input.categoryDays === null ? null : new Date(input.today.getTime() + input.categoryDays * DAY_MS)
  const caseTerm =
    input.caseDueDate === null ? null : new Date(input.caseDueDate.getTime() - input.bufferDays * DAY_MS)

  if (!categoryTerm) return caseTerm
  if (!caseTerm) return categoryTerm
  return categoryTerm.getTime() <= caseTerm.getTime() ? categoryTerm : caseTerm
}

// ---------------------------------------------------------------------------
// Ranking: nearest first.
// ---------------------------------------------------------------------------

export type SlotTier = 'SAME_PIN' | 'SAME_CITY' | 'SAME_STATE' | 'HUB' | 'ELSEWHERE'

const TIER_ORDER: readonly SlotTier[] = ['SAME_PIN', 'SAME_CITY', 'SAME_STATE', 'HUB', 'ELSEWHERE']

export interface SlotPlace {
  readonly city: string
  readonly stateCode: string | null
  /**
   * The postal code, where the address carries one.
   *
   * Finer than a city, and it matters most in the cities that matter most:
   * Mumbai and Delhi are single "cities" spanning tens of kilometres of
   * traffic, and an instrument twenty minutes away is a materially different
   * proposition from one across town. Nullable throughout — plenty of addresses
   * in the customer master have no pin at all.
   */
  readonly pincode?: string | null
}

export interface SlotCandidate extends SlotPlace {
  /** Standing at the origin warehouse rather than out in the field. */
  readonly atHub: boolean
  readonly returnBy: Date | null
}

function sameCity(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase() && a.trim() !== ''
}

/**
 * Two pin codes that are genuinely the same place.
 *
 * Both have to be present. An absent pin is not a match with another absent
 * pin, which would otherwise gather every address the master has no postal code
 * for into one imaginary neighbourhood and rank them all above the right answer.
 */
function samePin(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = (a ?? '').trim()
  const right = (b ?? '').trim()
  return left !== '' && left === right
}

/** Where a candidate stands relative to where the booking is going. */
export function slotTier(candidate: SlotCandidate, destination: SlotPlace): SlotTier {
  if (samePin(candidate.pincode, destination.pincode)) return 'SAME_PIN'
  if (sameCity(candidate.city, destination.city)) return 'SAME_CITY'
  if (candidate.stateCode && destination.stateCode && candidate.stateCode === destination.stateCode) {
    return 'SAME_STATE'
  }
  return candidate.atHub ? 'HUB' : 'ELSEWHERE'
}

/**
 * Nearest first; within a tier, the tightest return-by first.
 *
 * The tight window going first is deliberate inventory sense: a unit already
 * out on a case has fewer days left to give, and spending it on the demo at
 * hand keeps the fresh, unconstrained stock free for the booking that will
 * actually need the full term. No fixed date sorts last.
 */
export function rankCandidateSlots<T extends SlotCandidate>(
  candidates: readonly T[],
  destination: SlotPlace,
): readonly T[] {
  return [...candidates].sort((a, b) => {
    const tier = TIER_ORDER.indexOf(slotTier(a, destination)) - TIER_ORDER.indexOf(slotTier(b, destination))
    if (tier !== 0) return tier
    if (a.returnBy === null && b.returnBy === null) return 0
    if (a.returnBy === null) return 1
    if (b.returnBy === null) return -1
    return a.returnBy.getTime() - b.returnBy.getTime()
  })
}

/**
 * A candidate that also knows where a person would go to collect it.
 *
 * The key is what the one-pickup-point rule compares; the label is what
 * somebody is shown when it refuses.
 */
export interface PickupCandidate extends SlotCandidate {
  readonly pickupKey: string
  readonly pickupLabel: string
  /** The street, so a form can print the collection address rather than a name. */
  readonly addressLines?: string | null
}

/** One place a booking would collect from, and everything free standing there. */
export interface PickupPointOf<T> {
  readonly key: string
  readonly label: string
  readonly city: string
  readonly stateCode: string | null
  readonly pincode: string | null
  readonly addressLines: string | null
  readonly tier: SlotTier
  readonly earliestReturnBy: Date | null
  readonly slots: readonly T[]
}

/**
 * The candidates gathered by where they would be collected from.
 *
 * A requestor is never asked which serial goes — that is the system's business.
 * What they can usefully answer is which *place* it comes from, and only when
 * there is more than one: two units on the same shelf are not a choice, they
 * are the same answer twice.
 *
 * Candidates are expected ranked (rankCandidateSlots), which makes the groups
 * come out nearest-first and gives each group the tier of its nearest unit —
 * a group is as near as the nearest thing in it, since any of them could be the
 * one that ships.
 */
export function pickupPointsOf<T extends PickupCandidate>(
  candidates: readonly T[],
  destination: SlotPlace,
): readonly PickupPointOf<T>[] {
  type Building = {
    key: string
    label: string
    city: string
    stateCode: string | null
    pincode: string | null
    addressLines: string | null
    tier: SlotTier
    earliestReturnBy: Date | null
    slots: T[]
  }
  const byKey = new Map<string, Building>()

  for (const candidate of candidates) {
    const existing = byKey.get(candidate.pickupKey)
    if (existing) {
      existing.slots.push(candidate)
      if (candidate.returnBy && (!existing.earliestReturnBy || candidate.returnBy < existing.earliestReturnBy)) {
        existing.earliestReturnBy = candidate.returnBy
      }
      continue
    }
    byKey.set(candidate.pickupKey, {
      key: candidate.pickupKey,
      label: candidate.pickupLabel,
      city: candidate.city,
      stateCode: candidate.stateCode,
      pincode: candidate.pincode ?? null,
      addressLines: candidate.addressLines ?? null,
      tier: slotTier(candidate, destination),
      earliestReturnBy: candidate.returnBy,
      slots: [candidate],
    })
  }

  return [...byKey.values()]
}

// ---------------------------------------------------------------------------
// The auto-return trigger.
// ---------------------------------------------------------------------------

/** The statuses a return can be raised from — read off the table, not copied. */
const RETURNABLE: readonly LegStatus[] = LEG_TRANSITIONS.find((t) => t.trigger === 'REQUEST_RETURN')!.from

export interface AutoReturnFacts {
  readonly caseStatus: string
  readonly firstDispatchedAt: Date | null
  readonly grnAt: Date | null
  readonly statutoryDueDate: Date | null
  /** Any RETURN-direction leg on the case outside CANCELLED / REJECTED. */
  readonly hasLiveReturnLeg: boolean
  readonly liveLegStatus: string | null
}

/**
 * Whether the system should raise the return itself, right now.
 *
 * True when the statutory wall is closer than the lead time and nobody —
 * human or job — has raised a return yet. A human raising it early simply
 * makes this false thereafter, which is the whole idempotency story: the fact
 * that stops a second raise is the return leg itself, not a marker that could
 * drift from it.
 */
export function shouldRaiseAutoReturn(facts: AutoReturnFacts, leadDays: number, now: Date): boolean {
  if (!['OPEN', 'AT_RISK'].includes(facts.caseStatus)) return false
  if (!facts.firstDispatchedAt || facts.grnAt) return false
  if (!facts.statutoryDueDate) return false
  if (facts.hasLiveReturnLeg) return false
  if (!facts.liveLegStatus || !RETURNABLE.includes(facts.liveLegStatus as LegStatus)) return false
  return facts.statutoryDueDate.getTime() - now.getTime() < leadDays * DAY_MS
}
