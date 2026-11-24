import { describe, expect, it } from 'vitest'
import type { AssetRow } from '../api/client'
import {
  blockWords,
  groupOfUnit,
  hasClocks,
  inLens,
  lensCount,
  readLens,
  registerHeading,
  registerOfRows,
  registerSub,
  unitIdentity,
  unitsInLens,
  whereOfUnit,
} from './instruments'

function unit(over: Partial<AssetRow> = {}): AssetRow {
  return {
    id: 'asset-1',
    assetNumber: 'A-00412',
    unitNumber: 412,
    catalogueNumber: '1845096',
    description: 'GEL DOCUMENTATION UNIT E395',
    serialNumber: '728BR77990',
    isSerialised: true,
    category: 'Instrument',
    division: 'LSG',
    netBookValue: '0.00',
    valueForMovement: '10000.00',
    hsnCode: '90278090',
    gstRate: '18',
    status: 'AVAILABLE',
    location: 'Chennai demo room',
    city: 'Chennai',
    goingTo: null,
    blockReasonCode: null,
    blockNote: null,
    caseRef: null,
    caseId: null,
    caseDays: null,
    caseLimitDays: null,
    legDays: null,
    legMaxDurationDays: null,
    ...over,
  }
}

const REASONS = [
  { code: 'UNDER_REPAIR', label: 'Under repair' },
  { code: 'UNDER_QC', label: 'Under QC check' },
]

describe('the three answers', () => {
  it('puts every custody status into one of them', () => {
    expect(groupOfUnit('AVAILABLE')).toBe('shelf')
    expect(groupOfUnit('RESERVED')).toBe('out')
    expect(groupOfUnit('COMMITTED')).toBe('out')
    expect(groupOfUnit('IN_TRANSIT_OUT')).toBe('out')
    expect(groupOfUnit('AT_DESTINATION')).toBe('out')
    expect(groupOfUnit('IN_TRANSIT_IN')).toBe('out')
    expect(groupOfUnit('BLOCKED')).toBe('blocked')
    expect(groupOfUnit('WITH_SERVICE')).toBe('blocked')
    expect(groupOfUnit('INACTIVE')).toBe('blocked')
  })

  it('lands a status it has never heard of on the shelf rather than nowhere', () => {
    expect(groupOfUnit('SOMETHING_NEW')).toBe('shelf')
    expect(groupOfUnit(null)).toBe('shelf')
  })
})

describe('the filter', () => {
  /*
   * The units that are out have a clock running and somebody holding them; the
   * 360 on the shelf are inventory, and answer a question nobody arrives with.
   */
  it('opens on the units that are out, which is what the screen is for', () => {
    expect(readLens(null)).toBe('out')
    expect(readLens('nonsense')).toBe('out')
    expect(readLens('blocked')).toBe('blocked')
    expect(readLens('all')).toBe('all')
  })

  it('keeps only what the lens asks for', () => {
    const rows = [
      unit(),
      unit({ id: 'a2', status: 'AT_DESTINATION' }),
      unit({ id: 'a3', status: 'BLOCKED' }),
    ]
    expect(unitsInLens(rows, 'all')).toHaveLength(3)
    expect(unitsInLens(rows, 'shelf').map((row) => row.id)).toEqual(['asset-1'])
    expect(unitsInLens(rows, 'out').map((row) => row.id)).toEqual(['a2'])
    expect(inLens(rows[2] as AssetRow, 'blocked')).toBe(true)
  })
})

describe('the clocks', () => {
  it('shows them only for a unit that is out on a case', () => {
    expect(hasClocks(unit())).toBe(false)
    expect(hasClocks(unit({ status: 'AT_DESTINATION', caseId: 'case-1' }))).toBe(true)
  })

  it('keeps them off a unit that is out of action, case or no case', () => {
    expect(hasClocks(unit({ status: 'BLOCKED', caseId: 'case-1' }))).toBe(false)
    expect(hasClocks(unit({ status: 'AT_DESTINATION' }))).toBe(false)
  })
})

describe('the words above the list', () => {
  const count = { total: 13, shelf: 7, packing: 1, road: 2, customer: 3, blocked: 0 }

  it('counts the shelf and everything that is out, and says what out is made of', () => {
    expect(registerHeading(count)).toBe('7 on the shelf. 6 out.')
    expect(registerSub(count, false)).toBe('13 in the register. Out: 1 being packed · 2 on the road · 3 at customers.')
  })

  it('adds the out-of-action count only when there is one', () => {
    expect(registerHeading({ ...count, blocked: 2 })).toBe('7 on the shelf. 6 out. 2 out of action.')
  })

  it('says none rather than a bare zero', () => {
    expect(registerHeading({ ...count, shelf: 0 })).toBe('None on the shelf. 6 out.')
    expect(registerHeading({ ...count, packing: 0, road: 0, customer: 0 })).toBe('7 on the shelf. None out.')
  })

  it('holds its tongue until the numbers arrive', () => {
    expect(registerHeading(null)).toBe('The register.')
    expect(registerSub(null, true)).toBe('Counting the register.')
    expect(registerSub(null, false)).toBe('')
  })

  /* 29-Sep-2026: "28 out" over an Out list of 27 rows -- a unit with no serial read as on the shelf. */
  it('counts a unit with no serial by its custody, and every lens holds what its chip says', () => {
    const rows = [
      unit(),
      unit({ id: 'a2', status: 'COMMITTED', serialNumber: null, isSerialised: false }),
      unit({ id: 'a3', status: 'AT_DESTINATION' }),
      unit({ id: 'a4', status: 'WITH_SERVICE' }),
    ]
    const counted = registerOfRows(rows)
    expect(registerHeading(counted)).toBe('1 on the shelf. 2 out. 1 out of action.')
    for (const lens of ['out', 'shelf', 'blocked', 'all'] as const) {
      expect(unitsInLens(rows, lens), lens).toHaveLength(lensCount(counted, lens))
    }
  })
})

describe('where a unit is, on its row', () => {
  it('sends a unit being packed where the booking holding it is going', () => {
    expect(whereOfUnit(unit({ status: 'RESERVED', goingTo: 'Jodhpur' }))).toEqual({ city: 'Jodhpur', role: 'to' })
    expect(whereOfUnit(unit({ status: 'COMMITTED', goingTo: 'Jodhpur' }))).toEqual({ city: 'Jodhpur', role: 'to' })
  })

  /* 29-Sep-2026: "Being packed · to Chennai" -- the shelf it stands on, drawn as a destination. */
  it('says where it stands, never "to" its own shelf, when no booking is found', () => {
    expect(whereOfUnit(unit({ status: 'COMMITTED', goingTo: null }))).toEqual({ city: 'Chennai', role: 'at' })
    expect(whereOfUnit(unit({ status: 'RESERVED', goingTo: null, city: null }))).toEqual({ city: null, role: 'at' })
  })

  it('leaves every other unit to its own city: where it stands, or where its movement goes', () => {
    expect(whereOfUnit(unit())).toEqual({ city: 'Chennai', role: 'at' })
    expect(whereOfUnit(unit({ status: 'IN_TRANSIT_OUT', city: 'Jodhpur' }))).toEqual({ city: 'Jodhpur', role: 'to' })
    expect(whereOfUnit(unit({ status: 'AT_DESTINATION', city: 'Jodhpur' }))).toEqual({ city: 'Jodhpur', role: 'at' })
    expect(whereOfUnit(unit({ status: 'IN_TRANSIT_IN', city: 'Chennai' }))).toEqual({ city: 'Chennai', role: 'to' })
    expect(whereOfUnit(unit({ status: 'BLOCKED' }))).toEqual({ city: 'Chennai', role: 'at' })
    // A booking's city is only ever a packed unit's to say.
    expect(whereOfUnit(unit({ status: 'IN_TRANSIT_OUT', city: 'Jodhpur', goingTo: 'Pune' }))).toEqual({ city: 'Jodhpur', role: 'to' })
  })
})

describe('what makes a unit that unit', () => {
  it('leads with the serial and falls back to the asset number', () => {
    expect(unitIdentity(unit())).toBe('728BR77990 · 1845096 · LSG')
    expect(unitIdentity(unit({ serialNumber: null }))).toBe('A-00412 · 1845096 · LSG')
    expect(unitIdentity(unit({ catalogueNumber: null, division: null }))).toBe('728BR77990')
  })
})

describe('why a unit is out of action', () => {
  it('says the reason and the note somebody typed', () => {
    const row = unit({ status: 'BLOCKED', blockReasonCode: 'UNDER_REPAIR', blockNote: 'Lid latch broken' })
    expect(blockWords(row, REASONS)).toBe('Under repair — Lid latch broken')
  })

  it('falls back to the code, then to something rather than an empty chip', () => {
    expect(blockWords(unit({ status: 'BLOCKED', blockReasonCode: 'ODD' }), REASONS)).toBe('ODD')
    expect(blockWords(unit({ status: 'WITH_SERVICE' }), REASONS)).toBe('Out of action')
  })

  it('says nothing at all about a unit that is fine', () => {
    expect(blockWords(unit(), REASONS)).toBeNull()
    expect(blockWords(unit({ status: 'AT_DESTINATION' }), REASONS)).toBeNull()
  })
})
