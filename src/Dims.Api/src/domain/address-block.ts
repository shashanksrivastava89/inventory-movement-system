/**
 * One end of an itinerary, as a person reads it off a label: whose it is, the
 * street, the city, the state and the pin code.
 *
 * The screens drew a journey as two cities and two names (note 15), which is
 * the half of an address nobody needs when they are standing at a door with a
 * box. The leg already knows the whole of it at both ends -- its ship-to, and
 * where it starts: our own location for a first movement, and the ship-to of
 * the movement before it for an onward one or a return, because the consigner
 * address a leg stores has only the street and the city.
 *
 * Pure (C-1).
 */

export interface AddressBlock {
  readonly name: string
  readonly lines: string | null
  readonly city: string | null
  readonly state: string | null
  readonly pincode: string | null
}

export interface AddressSource {
  readonly name: string
  readonly addressLines?: string | null | undefined
  readonly city?: string | null | undefined
  readonly state?: string | null | undefined
  readonly pincode?: string | null | undefined
}

/** A stored address as one end of an itinerary. Blank is null: "no street" is not an empty street. */
export function addressBlock(source: AddressSource): AddressBlock {
  const clean = (value: string | null | undefined) => (value && value.trim() ? value.trim() : null)
  return {
    name: source.name,
    lines: clean(source.addressLines),
    city: clean(source.city),
    state: clean(source.state),
    pincode: clean(source.pincode),
  }
}
