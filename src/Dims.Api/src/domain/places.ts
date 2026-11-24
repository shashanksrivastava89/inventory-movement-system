/**
 * Places, as the master already knows them.
 *
 * A pin code decides how near stock is, and the state decides the GST split, so
 * both have to be right and neither is worth retyping. DIMS holds thousands of
 * real addresses across the customer master, the ship-to addresses it has
 * already written and its own locations — so the honest thing is to suggest from
 * those rather than ask somebody to remember six digits.
 *
 * This is a search layer, never master data. Nothing here writes, nothing here
 * is authoritative, and typing something the master has never seen is always
 * allowed: a new site with a new pin code is a normal Tuesday, and refusing it
 * would be refusing the work. What the suggestions buy is that the *common*
 * case is one keystroke and spelled the way the master spells it.
 */

/**
 * One address, as the master holds it.
 *
 * City and state are nullable because the customer master's are: plenty of rows
 * arrived from SAP with one or both blank, and a place with no state cannot be
 * suggested at all — the state is what decides the tax split. Filtered out here
 * rather than pretended away at the query.
 */
export interface PlaceRow {
  readonly city: string | null
  readonly stateCode: string | null
  readonly pincode: string | null
}

export interface PlaceSuggestion {
  readonly city: string
  readonly stateCode: string
  readonly pincode: string | null
  /** How many addresses in the master say exactly this. */
  readonly seen: number
}

/** Digits only, so "462 024" and "462024" are the same search. */
function digits(value: string): string {
  return value.replace(/\D/g, '')
}

function normalise(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * How well one place answers what somebody typed. Lower is better.
 *
 * A pin code typed in full is an exact answer and outranks everything; a partial
 * pin is a prefix match; a city is matched from its start before its middle,
 * because "pune" should not first offer "Kanpur Nagar". Ties break on how many
 * addresses in the master agree, so the spelling in common use wins over the
 * one somebody typed once in 2019.
 */
function rank(place: { city: string; stateCode: string; pincode: string | null }, term: string): number | null {
  const asDigits = digits(term)
  const pin = place.pincode ?? ''

  if (asDigits.length >= 3) {
    if (pin === asDigits) return 0
    if (pin.startsWith(asDigits)) return 1
    // A numeric search is about pin codes. Falling through to the city match
    // would answer a pin query with a town whose name contains a digit.
    return null
  }

  const needle = normalise(term)
  if (!needle) return 4
  const city = normalise(place.city)
  if (city === needle) return 2
  if (city.startsWith(needle)) return 3
  if (city.includes(needle)) return 5
  return null
}

/**
 * The places worth offering for what somebody typed, best first.
 *
 * Rows arrive from several tables and repeat heavily — one busy customer
 * accounts for dozens of identical city/state/pin triples — so they are gathered
 * before they are ranked, and the count that survives is what makes the
 * commonest spelling come first.
 */
export function rankPlaces(rows: readonly PlaceRow[], term: string, limit = 10): readonly PlaceSuggestion[] {
  type Gathered = { city: string; stateCode: string; pincode: string | null }
  const byKey = new Map<string, { place: Gathered; seen: number }>()
  for (const row of rows) {
    if (!row.city?.trim() || !row.stateCode?.trim()) continue
    const pincode = row.pincode?.trim() ? digits(row.pincode) : null
    const place = { city: row.city.trim(), stateCode: row.stateCode.trim(), pincode }
    const key = `${normalise(place.city)}|${place.stateCode}|${place.pincode ?? ''}`
    const existing = byKey.get(key)
    if (existing) existing.seen += 1
    else byKey.set(key, { place, seen: 1 })
  }

  return [...byKey.values()]
    .map((entry) => ({ entry, score: rank(entry.place, term) }))
    .filter((scored): scored is { entry: { place: Gathered; seen: number }; score: number } => scored.score !== null)
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score
      if (a.entry.seen !== b.entry.seen) return b.entry.seen - a.entry.seen
      // An address with a pin code is more use than one without, and after that
      // alphabetical, so the same query always answers in the same order.
      const aPin = a.entry.place.pincode ? 0 : 1
      const bPin = b.entry.place.pincode ? 0 : 1
      if (aPin !== bPin) return aPin - bPin
      return a.entry.place.city.localeCompare(b.entry.place.city)
    })
    .slice(0, limit)
    .map(({ entry }) => ({
      city: entry.place.city,
      stateCode: entry.place.stateCode,
      pincode: entry.place.pincode,
      seen: entry.seen,
    }))
}
