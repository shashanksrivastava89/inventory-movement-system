/**
 * Where a unit being packed is going (29-Sep-2026: Inventory drew the Chennai
 * shelf as its destination -- "Being packed · to Chennai").
 */

import { describe, expect, it } from 'vitest'
import { goingToOf, type Claim } from './going-to'

const claim = (status: string, city: string | null, ...legs: string[]): Claim => ({
  status,
  city,
  legs: legs.map((one) => ({ status: one })),
})

describe('a unit being packed', () => {
  it('is going where the booking the review awarded it to is going', () => {
    expect(goingToOf('RESERVED', [claim('ACTIVE', 'Jodhpur')])).toBe('Jodhpur')
  })

  it('is going where the approved booking is going, once the approval has consumed the hold', () => {
    expect(goingToOf('COMMITTED', [claim('CONSUMED', 'Jodhpur', 'CHALLAN_GENERATED')])).toBe('Jodhpur')
    expect(goingToOf('COMMITTED', [claim('CONSUMED', 'Jodhpur', 'PICKUP_BOOKED')])).toBe('Jodhpur')
  })

  /*
   * The first booking of a journey that went on to a second customer stays
   * APPROVED, its hold consumed, for good: a unit booked again after that trip
   * carries two consumed holds, and only one of them is still going anywhere.
   */
  it('is not going where a finished trip went', () => {
    const history = [
      claim('CONSUMED', 'New Delhi', 'ONWARD_LEG_RAISED'),
      claim('CONSUMED', 'Bengaluru', 'RETURN_LEG_RAISED'),
      claim('CONSUMED', 'Pune', 'GRN_RECORDED'),
      claim('CONSUMED', 'Patna', 'CANCELLED'),
    ]
    expect(goingToOf('COMMITTED', history)).toBeNull()
    expect(goingToOf('COMMITTED', [...history, claim('CONSUMED', 'Jodhpur', 'APPROVED')])).toBe('Jodhpur')
  })

  it('counts a booking drawn again after a rollback by its movement that is still open', () => {
    expect(goingToOf('COMMITTED', [claim('CONSUMED', 'Jodhpur', 'CANCELLED', 'CHALLAN_GENERATED')])).toBe('Jodhpur')
  })

  it('reads the hold before a consumed claim, whatever order they come in', () => {
    const claims = [claim('CONSUMED', 'New Delhi', 'CHALLAN_GENERATED'), claim('ACTIVE', 'Jodhpur')]
    expect(goingToOf('RESERVED', claims)).toBe('Jodhpur')
  })

  /* The review panel's contention: bookings asking for the unit, which the award strikes. */
  it('is never going where a booking that only asked for it is going', () => {
    expect(goingToOf('RESERVED', [claim('REQUESTED', 'Mumbai')])).toBeNull()
    expect(goingToOf('RESERVED', [claim('REQUESTED', 'Mumbai'), claim('ACTIVE', 'Jodhpur')])).toBe('Jodhpur')
    expect(goingToOf('COMMITTED', [claim('RELEASED', 'Mumbai', 'CHALLAN_GENERATED')])).toBeNull()
  })

  it('says nothing where no booking holds it, or the booking has no city', () => {
    expect(goingToOf('RESERVED', [])).toBeNull()
    expect(goingToOf('RESERVED', [claim('ACTIVE', null)])).toBeNull()
    expect(goingToOf('RESERVED', [claim('ACTIVE', '  ')])).toBeNull()
    expect(goingToOf('COMMITTED', [claim('CONSUMED', 'Jodhpur')])).toBeNull()
  })
})

describe('a unit that is not being packed', () => {
  it('says nothing, whatever holds it: its city is where it stands or where it is travelling', () => {
    const held = [claim('ACTIVE', 'Jodhpur'), claim('CONSUMED', 'Jodhpur', 'DISPATCHED')]
    for (const custody of ['AVAILABLE', 'IN_TRANSIT_OUT', 'AT_DESTINATION', 'IN_TRANSIT_IN', 'BLOCKED', 'WITH_SERVICE', null]) {
      expect(goingToOf(custody, held), String(custody)).toBeNull()
    }
  })
})
