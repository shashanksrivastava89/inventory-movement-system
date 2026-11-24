import { describe, expect, it } from 'vitest'
import { addressLine, tripEnd } from './trip-end'

describe('one end of an itinerary', () => {
  it('leads with the city, then whose, then the rest of the address on one line', () => {
    expect(
      tripEnd({ name: 'ALL INDIA INST OF MED SCI', lines: 'Nielsen Nagar', city: 'New Delhi', state: 'Delhi', pincode: '110029' }),
    ).toEqual({ place: 'New Delhi', name: 'ALL INDIA INST OF MED SCI', detail: 'Nielsen Nagar · Delhi 110029' })
  })

  it('reads a ship-to as readily as the API’s block', () => {
    expect(addressLine({ addressLines: '12, Ring Road', state: 'Delhi', pincode: '110029' })).toBe('12, Ring Road · Delhi 110029')
  })

  it('falls back to the city and name it does have, and then to what to say instead', () => {
    expect(tripEnd(null, { city: 'Patna', name: 'AIIMS Patna' })).toEqual({ place: 'Patna', name: 'AIIMS Patna' })
    expect(tripEnd(null, { unknown: 'Not picked yet' })).toEqual({ place: 'Not picked yet' })
  })

  it('does not say a name twice when it is the city', () => {
    expect(tripEnd({ name: 'Chennai', city: 'Chennai' })).toEqual({ place: 'Chennai' })
  })
})
