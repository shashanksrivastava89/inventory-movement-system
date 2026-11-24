/**
 * What a catalogue row says, and what it refuses to say.
 *
 * The row this covers carried two counts that disagreed with each other, a
 * facts line the grid truncated to "56962516 · all 3 free · i…", and three
 * rows in ten that could be pressed and did nothing at all. Each of those is
 * a case below, written against real values out of the development
 * catalogue.
 */

import { describe, expect, it } from 'vitest'
import type { PickupPoint, ProductRow } from '../api/client'
import { availabilityOf, catalogueFacts, pickupFor, pickupOf, sharedPickups, switchPickup, type Line } from './wizard'
import { pickupName } from './journey/names'

const CHENNAI = 'Acme Life Sciences India Pvt Ltd — Chennai demo room, Chennai'
const AHMEDABAD = 'ALL INDIA INST OF DIABETES &RES-AHM DR INA PATEL, Ahmedabad'

function point(over: Partial<PickupPoint> & Pick<PickupPoint, 'key' | 'label' | 'city' | 'free'>): PickupPoint {
  return {
    pincode: null,
    addressLines: null,
    tier: 'HUB',
    earliestReturnBy: null,
    slots: [],
    joinsCaseRef: null,
    joinsCaseOf: null,
    ...over,
  }
}

const HUB = point({ key: 'hub', label: CHENNAI, city: 'Chennai', free: 3 })
const FIELD = point({
  key: 'ahm',
  label: AHMEDABAD,
  city: 'Ahmedabad',
  free: 1,
  tier: 'ELSEWHERE',
  // Standing at a customer, which is to say on somebody's open case.
  joinsCaseRef: 'CASE-2026-0223',
  joinsCaseOf: 'Constance Condron',
})

describe('how many, and where', () => {
  it('counts the nearest place, not the fleet', () => {
    const free = availabilityOf({ pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' }, null)
    expect(free.count).toBe('3 free')
  })

  /**
   * The disagreement itself: the row said "all 4 free" on its identity line
   * and "3 free" in the aside, and nothing said which was which. A unit free
   * in Ahmedabad is not one this booking can have, so the near count leads
   * and the rest is a footnote.
   */
  it('makes the far ones a footnote rather than a second headline', () => {
    const free = availabilityOf({ pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' }, null)
    expect(free.where).toBe('Chennai demo room · 1 elsewhere')
  })

  it('says nothing about elsewhere when there is no elsewhere', () => {
    expect(availabilityOf({ pickups: [HUB], availabilityLabel: 'all 3 free' }, null).where).toBe('Chennai demo room')
  })

  it('counts the locked place once a request is bound to one', () => {
    const free = availabilityOf(
      { pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' },
      { key: 'ahm', label: AHMEDABAD },
    )
    expect(free.count).toBe('1 free')
    expect(free.where).toBe('ALL INDIA INST OF DIABETES &RES-AHM DR INA PATEL, Ahmedabad · 3 elsewhere')
  })
})

/**
 * The largest thing the product does without being asked.
 *
 * A unit released in the field is bookable from where it stands, and the
 * movement belongs to the case it is already on, because the statutory clock
 * does not restart when an instrument changes hands out there. Right, and
 * silent: the first the requestor heard of it was being refused their own
 * delivery with "this instrument is out on another requestor's case".
 */
describe('what a press does besides adding a line', () => {
  it('says which case a booking from the field would join, and whose', () => {
    const free = availabilityOf({ pickups: [FIELD], availabilityLabel: '1 free' }, null)
    expect(free.joins).toBe("Joins CASE-2026-0223 — Constance Condron's case")
  })

  it('says nothing at all about a unit on the shelf', () => {
    expect(availabilityOf({ pickups: [HUB], availabilityLabel: 'all 3 free' }, null).joins).toBeNull()
  })

  /** It follows the place a booking is bound to, not the nearest one. */
  it('follows the pickup point the request is locked to', () => {
    const locked = availabilityOf(
      { pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' },
      { key: 'ahm', label: AHMEDABAD },
    )
    expect(locked.joins).toContain('CASE-2026-0223')
    expect(availabilityOf({ pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' }, null).joins).toBeNull()
  })
})

describe('a row that cannot be chosen says so', () => {
  /**
   * The worst of the dead clicks: `add()` returned early when there was no
   * pickup point, so pressing CELSEE GENESIS did nothing, silently, and the
   * row went on inviting the press.
   */
  it('refuses when the fleet is out, in the words the fleet uses', () => {
    const free = availabilityOf({ pickups: [], availabilityLabel: 'All of them are out on demo' }, null)
    expect(free.refuse).toBe('All of them are out on demo')
  })

  /** One request, one pickup point. Free in the wrong place is not free. */
  it('refuses a unit standing somewhere this request cannot collect from', () => {
    const free = availabilityOf({ pickups: [FIELD], availabilityLabel: '1 free' }, { key: 'hub', label: CHENNAI })
    expect(free.refuse).toBe('Free elsewhere, not at Chennai demo room')
  })

  it('does not refuse when there is one to be had', () => {
    expect(availabilityOf({ pickups: [HUB], availabilityLabel: 'all 3 free' }, null).refuse).toBeNull()
  })
})

describe('the place, said once', () => {
  it('does not say Chennai twice', () => {
    expect(pickupName(CHENNAI, 'Chennai')).toBe('Chennai demo room')
  })

  it('works the same out of the label alone', () => {
    expect(pickupName(CHENNAI)).toBe('Chennai demo room')
  })

  /** For everywhere else the tail is the half that says where in the country. */
  it('keeps the city on a customer site that does not carry it', () => {
    expect(pickupName(AHMEDABAD, 'Ahmedabad')).toBe(AHMEDABAD)
  })

  it('has nothing to say about nothing', () => {
    expect(pickupName(null)).toBe('')
    expect(pickupName('')).toBe('')
  })
})

describe('the facts the grid used to eat', () => {
  const product: Pick<ProductRow, 'catalogueNumber' | 'category' | 'division' | 'movesAt' | 'hsnCode' | 'gstRate'> = {
    catalogueNumber: '56962516',
    category: 'Instrument',
    division: 'LSG',
    movesAt: { low: '201787', varies: false },
    hsnCode: '90275090',
    gstRate: '18',
  }

  it('reads as a sentence of facts', () => {
    expect(catalogueFacts(product)).toBe('56962516 · Instrument · LSG · moves at ₹2,01,787 · HSN 90275090 · 18% IGST')
  })

  /** The count moved to the stat column; leaving it here was the duplication. */
  it('no longer carries a count', () => {
    expect(catalogueFacts(product)).not.toMatch(/free/)
  })

  /**
   * The range the free units span, not a floor: GENE PULSER said "₹10,000 and
   * up" while its only free unit moved at ₹2,81,854 and the 10,000 one was out.
   */
  it('says the range when the free units move at different values', () => {
    const product2 = { ...product, movesAt: { low: '10000', high: '281854.23', varies: true } }
    expect(catalogueFacts(product2)).toContain('moves at ₹10,000–₹2,81,854')
    expect(catalogueFacts({ ...product, movesAt: { low: '281854.23', high: '281854.23', varies: false } })).toContain(
      'moves at ₹2,81,854',
    )
  })

  it('leaves out what the master does not hold', () => {
    const bare = catalogueFacts({ ...product, division: null, movesAt: null, hsnCode: null, gstRate: null })
    expect(bare).toBe('56962516 · Instrument')
  })
})

/**
 * The property that keeps the dead click dead.
 *
 * A row offers itself exactly when adding it would work. Two separate
 * derivations of "which point" is how the old screen came to have rows that
 * could be pressed and did nothing, so the invariant is asserted rather than
 * left to whoever edits the screen next.
 */
describe('a row offers itself exactly when adding it would work', () => {
  const cases: { readonly name: string; readonly product: Parameters<typeof availabilityOf>[0]; readonly locked: Parameters<typeof availabilityOf>[1] }[] = [
    { name: 'free at the hub', product: { pickups: [HUB], availabilityLabel: 'all 3 free' }, locked: null },
    { name: 'free in two places', product: { pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' }, locked: null },
    { name: 'nothing free anywhere', product: { pickups: [], availabilityLabel: 'All of them are out' }, locked: null },
    {
      name: 'free only where this request cannot collect',
      product: { pickups: [FIELD], availabilityLabel: '1 free' },
      locked: { key: 'hub', label: CHENNAI },
    },
    {
      name: 'free at the place this request is bound to',
      product: { pickups: [HUB, FIELD], availabilityLabel: 'all 4 free' },
      locked: { key: 'hub', label: CHENNAI },
    },
  ]

  for (const one of cases) {
    it(one.name, () => {
      const offered = availabilityOf(one.product, one.locked).refuse === null
      const addable = pickupFor(one.product, one.locked) !== null
      expect(`${one.name}: offered ${offered}`).toBe(`${one.name}: offered ${addable}`)
    })
  }
})

/**
 * Where else it could come from.
 *
 * "Allow the option to switch the From location (while preselecting the
 * nearest one first) if the possibility exists." One booking is one collection
 * point — one waybill, one docket, one person standing next to one box — so a
 * second place may only be offered where *every* instrument on the booking has
 * a free unit standing there. With three lines that is usually nowhere, and
 * the absence of the control says the constraint as plainly as a sentence.
 */
describe('switching where it is collected from', () => {
  const option = (key: string, city: string, free = 1, slotIds: string[] = [`${key}-1`]) => ({
    key,
    label: `${city} site, ${city}`,
    city,
    addressLines: `${city} street`,
    pincode: null,
    free,
    slotIds,
  })

  const line = (productId: string, options: ReturnType<typeof option>[]): Line => ({
    productId,
    catalogueNumber: productId,
    description: productId,
    slotId: options[0]?.slotIds[0] ?? null,
    pickupKey: options[0]?.key ?? '',
    pickupLabel: options[0]?.label ?? '',
    options,
  })

  it('offers only places every line can be collected from', () => {
    const lines = [
      line('a', [option('hub', 'Chennai'), option('ahm', 'Ahmedabad')]),
      line('b', [option('hub', 'Chennai'), option('del', 'New Delhi')]),
    ]
    expect(sharedPickups(lines).map((one) => one.key)).toEqual(['hub'])
  })

  it('offers nothing where a place has run out', () => {
    const lines = [
      line('a', [option('hub', 'Chennai'), option('ahm', 'Ahmedabad', 1)]),
      line('b', [option('hub', 'Chennai'), option('ahm', 'Ahmedabad', 0)]),
    ]
    expect(sharedPickups(lines).map((one) => one.key)).toEqual(['hub'])
  })

  it('moves every line together, each to a slot of its own', () => {
    const lines = [
      line('a', [option('hub', 'Chennai'), option('ahm', 'Ahmedabad', 1, ['a-ahm'])]),
      line('b', [option('hub', 'Chennai'), option('ahm', 'Ahmedabad', 1, ['b-ahm'])]),
    ]
    const moved = switchPickup(lines, 'ahm')
    expect(moved.map((one) => one.pickupKey)).toEqual(['ahm', 'ahm'])
    expect(moved.map((one) => one.slotId)).toEqual(['a-ahm', 'b-ahm'])
    expect(pickupOf(moved)?.city).toBe('Ahmedabad')
  })

  /** A line added before this existed carries no options and breaks nothing. */
  it('says nothing about a line that never recorded its places', () => {
    const bare: Line = {
      productId: 'a',
      catalogueNumber: 'a',
      description: 'a',
      slotId: null,
      pickupKey: 'hub',
      pickupLabel: 'Chennai demo room, Chennai',
    }
    expect(sharedPickups([bare])).toEqual([])
    expect(pickupOf([bare])).toBeNull()
    expect(switchPickup([bare], 'ahm')).toEqual([bare])
  })
})
