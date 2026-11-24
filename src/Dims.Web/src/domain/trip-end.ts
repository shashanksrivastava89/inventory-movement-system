/**
 * One end of an itinerary, from an address (note 15).
 *
 * The itineraries drew two cities and two names -- the half of an address
 * nobody needs when they are standing at a door with a box. The API sends the
 * whole of both ends now, and every screen that draws a journey (the movement,
 * the case, the request card, the onward move, the wizard) turns an address
 * into an end here, so they cannot come out different.
 *
 * Pure.
 */

import { shortPlaceName } from './journey/names'

/**
 * An address as any of the screens hold one: the API's block (`lines`), a
 * ship-to or a location (`addressLines`), or a typed consignee.
 */
export interface AddressLike {
  readonly name?: string | null | undefined
  readonly lines?: string | null | undefined
  readonly addressLines?: string | null | undefined
  readonly city?: string | null | undefined
  readonly state?: string | null | undefined
  readonly pincode?: string | null | undefined
}

export interface TripEndShape {
  readonly place: string
  readonly name?: string | undefined
  readonly detail?: string | undefined
}

/**
 * The city leads -- it is the word somebody looks for -- then whose it is, then
 * the street, the state and the pin code on one line. Where the screen has no
 * address for this end, the city and name it does have stand in, and failing
 * those, what to say instead ("Not picked yet").
 */
export function tripEnd(
  address: AddressLike | null | undefined,
  fallback: { city?: string | null | undefined; name?: string | null | undefined; unknown?: string | undefined } = {},
): TripEndShape {
  const city = address?.city || fallback.city || ''
  const name = shortPlaceName(address?.name || fallback.name || null)
  const place = city || name || fallback.unknown || 'Not said'
  const detail = addressLine(address)
  return {
    place,
    ...(name && name !== place ? { name } : {}),
    ...(detail ? { detail } : {}),
  }
}

/** The street, the state and the pin code, on one line: "12, Ring Road · Delhi 110029". */
export function addressLine(address: AddressLike | null | undefined): string | null {
  if (!address) return null
  const street = address.lines ?? address.addressLines ?? null
  const tail = [address.state, address.pincode].filter(Boolean).join(' ')
  const line = [street, tail].filter(Boolean).join(' · ')
  return line || null
}
