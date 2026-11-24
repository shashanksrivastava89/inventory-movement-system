/**
 * Where a thing is, as one of eight answers.
 *
 * Every screen used to render a status word — `IN_USE`, `RETURN_LEG_RAISED`,
 * `CHALLAN_GENERATED` — and leave the reader to work out what it meant and
 * whether it was their problem. Twenty-three leg statuses is a vocabulary
 * nobody holds in their head, so the reader ends up reading every row of a
 * table at the same weight, which is the same as reading none of them.
 *
 * There are only eight places an instrument can be, and a person can learn
 * eight shapes without being taught them. The statuses collapse onto those.
 * This is the collapse, and it is pure so the mapping is testable and cannot
 * drift between screens (blueprint C-1, section 17).
 *
 * The word is deliberately what somebody would say out loud. "On its way to
 * Delhi", not "IN_TRANSIT_OUT".
 */

/** The eight. Ordered the way an instrument travels. */
export type Place =
  /** On the shelf at Chennai, free. */
  | 'shelf'
  /** Claimed for a case but not yet gone. */
  | 'packing'
  /** With the courier, heading out. */
  | 'outbound'
  /** At the customer. */
  | 'there'
  /** Demo finished — the holder has let go of it. */
  | 'free'
  /** With the courier, heading home. */
  | 'inbound'
  /** Back at Chennai and checked in. */
  | 'home'
  /** Out of action: repair, blocked, written off, cancelled. */
  | 'out'

export interface PlaceLook {
  readonly place: Place
  /** What a person would say. Two or three words, no jargon. */
  readonly word: string
  /** Single-path SVG glyph, 24×24. */
  readonly glyph: string
  /** Token colour, and the wash behind it. */
  readonly fg: string
  readonly bg: string
}

const LOOKS: Record<Place, Omit<PlaceLook, 'place'>> = {
  shelf: {
    word: 'On the shelf',
    glyph: 'M3 9.5l9-5 9 5V19H3zM9 19v-5h6v5',
    fg: 'var(--ink-soft)',
    bg: 'var(--neutral-200)',
  },
  packing: {
    word: 'Being packed',
    glyph: 'M4 7.5l8-4 8 4v9l-8 4-8-4zM4 7.5l8 4 8-4M12 11.5v8.5',
    fg: 'var(--hue-order)',
    bg: 'var(--hue-order-surface)',
  },
  outbound: {
    word: 'On its way',
    glyph: 'M3 16.5V7h11v9.5M14 11h4l3 3v2.5h-7M7 19.5a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2M17.5 19.5a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2',
    fg: 'var(--hue-track)',
    bg: 'var(--hue-track-surface)',
  },
  there: {
    word: 'With the customer',
    glyph: 'M12 21s7-6.3 7-11a7 7 0 10-14 0c0 4.7 7 11 7 11zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5',
    fg: 'var(--page-hue)',
    bg: 'var(--page-hue-surface)',
  },
  free: {
    word: 'Free to move',
    glyph: 'M12 21a9 9 0 100-18 9 9 0 000 18M12 16V8M8.5 11.5L12 8l3.5 3.5',
    fg: 'var(--hue-create)',
    bg: 'var(--hue-create-surface)',
  },
  inbound: {
    word: 'Coming back',
    glyph: 'M21 16.5V7H10v9.5M10 11H6l-3 3v2.5h7M7 19.5a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2M17.5 19.5a1.6 1.6 0 100-3.2 1.6 1.6 0 000 3.2',
    fg: 'var(--hue-track)',
    bg: 'var(--hue-track-surface)',
  },
  home: {
    word: 'Back home',
    glyph: 'M4 12.5l5 5L20 6.5',
    fg: 'var(--hue-create)',
    bg: 'var(--hue-create-surface)',
  },
  out: {
    word: 'Out of action',
    glyph: 'M12 21a9 9 0 100-18 9 9 0 000 18M9.5 9.5v5M14.5 9.5v5',
    fg: 'var(--warn)',
    bg: 'var(--warn-surface)',
  },
}

/** Leg status → place. The twenty-three onto the eight. */
const FROM_LEG: Record<string, Place> = {
  DRAFT: 'shelf',
  SUBMITTED: 'shelf',
  AWAITING_STOCK: 'shelf',
  VALIDATED: 'packing',
  PENDING_APPROVAL: 'packing',
  APPROVED: 'packing',
  CHALLAN_GENERATED: 'packing',
  SIGNED: 'packing',
  PICKUP_BOOKED: 'packing',
  DISPATCHED: 'outbound',
  DELIVERED: 'there',
  INSTALLED: 'there',
  IN_USE: 'there',
  DUE_SOON: 'there',
  OVERDUE: 'there',
  RELEASED: 'free',
  ONWARD_LEG_RAISED: 'free',
  RETURN_REQUESTED: 'free',
  RETURN_LEG_RAISED: 'free',
  RETURN_IN_TRANSIT: 'inbound',
  GRN_RECORDED: 'home',
  REJECTED: 'out',
  CANCELLED: 'out',
}

/** Custody status → place, for a unit being looked at on its own. */
const FROM_CUSTODY: Record<string, Place> = {
  AVAILABLE: 'shelf',
  RESERVED: 'packing',
  COMMITTED: 'packing',
  IN_TRANSIT_OUT: 'outbound',
  AT_DESTINATION: 'there',
  IN_TRANSIT_IN: 'inbound',
  BLOCKED: 'out',
  WITH_SERVICE: 'out',
  INACTIVE: 'out',
}

/** What a movement has to say about itself for its place to be read right. */
export interface LegShape {
  /** On from one customer to the next, as the server says it: never counted from a sequence. */
  readonly isOnward?: boolean | null | undefined
}

/**
 * An onward leg on a case whose instrument is already out is not "being
 * packed" — the unit is standing at a customer waiting to go somewhere else.
 *
 * The leg sequence alone said that, and it was wrong for every trip home: once
 * the return challan is drawn, the return leg wears the same statuses the trip
 * out does, and a second leg with papers in hand read as "Free to move, at New
 * Delhi" when it was being packed for Chennai. It also lost its destination,
 * because a place somebody is standing at has no other end to draw. Both ends
 * of a journey home are known, and the desk queue is exactly where they are
 * wanted.
 *
 * So the server decides it (`isOnward`: forward, and not out of one of our
 * locations). A leg going home is never free, and neither is a first
 * movement drawn again after a rollback — it is being packed at Chennai.
 */
export function placeOfLeg(legStatus: string | null | undefined, leg?: LegShape): Place {
  const place = FROM_LEG[legStatus ?? ''] ?? 'shelf'
  if (place === 'packing' && leg?.isOnward) return 'free'
  return place
}

export function placeOfUnit(custodyStatus: string | null | undefined): Place {
  return FROM_CUSTODY[custodyStatus ?? ''] ?? 'shelf'
}

export function look(place: Place): PlaceLook {
  return { place, ...LOOKS[place] }
}

/**
 * Where it is, as the sentence a person would say.
 *
 * "At Chennai demo room" for an instrument that is on a truck heading there is
 * a lie with a timestamp. The phrase follows the place, so a screen can never
 * claim arrival before it happens.
 */
export function wherePhrase(place: Place, placeName: string): string {
  switch (place) {
    case 'outbound':
    case 'inbound':
      return `on its way to ${placeName}`
    case 'packing':
      return `being packed for ${placeName}`
    case 'free':
      return `free to move, at ${placeName}`
    case 'home':
      return `back at ${placeName}`
    default:
      return `at ${placeName}`
  }
}

/**
 * Which of the three things a city on the screen means.
 *
 * "Wherever we show location, it is still confusing — there can be 3
 * possibilities: the material is AT the location, it is GOING TO the location,
 * or it is COMING FROM a location." Exactly so, and the app was drawing all
 * three as the same pin: "Being packed · Jodhpur" is a destination, "Free to
 * move · Hyderabad" is where it stands, and a reader has to know the status
 * vocabulary to tell them apart — which is what the pin was supposed to spare
 * them.
 *
 * A place that has not been reached yet is a destination. Everything else is
 * where the thing actually is. `from` is never derived: it is only ever one
 * end of a journey somebody is drawing on purpose.
 */
export type Facing = 'at' | 'to' | 'from'

/**
 * Which city the pin on a row names.
 *
 * A place the instrument has not reached is the *leg's* destination. Anywhere
 * else is where the case says it stands. Both rows used the case's own city
 * for both, and got away with it on the trip out, where a movement that has
 * not moved yet reports the place it is going to. A trip home reports where
 * it is standing - so a return leg with its challan drawn read "to New Delhi"
 * for a box bound for Chennai, and the far end was simply not on the row.
 */
export function cityOnTheRow(
  facing: Facing,
  leg: { readonly toCity?: string | null | undefined } | null | undefined,
  standing: string | null,
): string | null {
  return facing === 'to' ? (leg?.toCity ?? standing) : standing
}

/**
 * Where a movement starts, when saying so tells the reader something.
 *
 * Every first movement leaves our own warehouse, so "Chennai ->" at the head of those rows
 * was the same word down the whole list -- one of the things that made a row "very
 * congested" (24-Sep-2026). A return and an onward movement start at a customer, and there
 * the start is half the trip, so they keep it.
 */
export function startWorthSaying(
  leg: { readonly direction: string; readonly isOnward?: boolean | undefined; readonly fromCity?: string | null | undefined } | null | undefined,
): string | null {
  if (!leg) return null
  return leg.direction === 'RETURN' || leg.isOnward ? (leg.fromCity ?? null) : null
}

export function placeRole(place: Place): Facing {
  switch (place) {
    case 'packing':
    case 'outbound':
    case 'inbound':
      return 'to'
    default:
      return 'at'
  }
}

/** Whether this place means somebody has to do something. */
export function needsSomebody(place: Place): boolean {
  return place === 'packing' || place === 'free' || place === 'out'
}
