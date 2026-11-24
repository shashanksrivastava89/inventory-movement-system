/**
 * How a landing list is ordered and narrowed.
 *
 * The lists came in urgency order, so the request somebody had just acted on
 * went wherever its clock put it and had to be found again — Jorja's note
 * from UAT. The landings are grids now (`ui/Grid.tsx`): each screen's own
 * order puts the viewer's work first and then whatever moved last, a header
 * sorts by its column, and every choice is kept in the address.
 */

/** The later of two stamps, either of which may be missing. */
export function latestOf(...stamps: readonly (string | null | undefined)[]): string | null {
  return stamps.filter((at): at is string => Boolean(at)).sort().at(-1) ?? null
}

/**
 * A filter's options with how many rows each would leave: "Being packed (3)".
 * For a status filter under tiles, where the count is the reason to pick one.
 */
export function countedChoices(values: readonly (string | null | undefined)[]): { value: string; label: string }[] {
  const counted = new Map<string, number>()
  for (const value of values) if (value) counted.set(value, (counted.get(value) ?? 0) + 1)
  return [...counted.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: `${value} (${counted.get(value) ?? 0})` }))
}

/** A filter's options out of the rows themselves: each distinct value once, in order. */
export function choicesOf(values: readonly (string | null | undefined)[]): { value: string; label: string }[] {
  return [...new Set(values.filter((value): value is string => !!value))]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }))
}
