/**
 * What a unit is called, and how its DIMS number is read back.
 *
 * The label used to be written out by hand as `serial ?? assetNumber`, which
 * comes out blank for exactly the units DIMS adds itself: no serial, and no
 * asset number because Finance has never heard of them.
 */

import { describe, expect, it } from 'vitest'
import { readUnitNumber, unitLabel, unitNumberWord } from './unit-label'

describe('what a unit is called', () => {
  it('is its serial, where it has one', () => {
    expect(unitLabel({ serialNumber: '728BR77990', assetNumber: '169000199', unitNumber: 42 })).toBe('728BR77990')
  })

  it('is Finance’s asset number, where it has no serial', () => {
    expect(unitLabel({ serialNumber: null, assetNumber: '169000199', unitNumber: 42 })).toBe('169000199')
  })

  it('is DIMS’s own number, for a unit nobody else has heard of', () => {
    expect(unitLabel({ serialNumber: null, assetNumber: null, unitNumber: 42 })).toBe('DIMS-00042')
    expect(unitLabel({ serialNumber: '', assetNumber: '', unitNumber: 7 })).toBe('DIMS-00007')
  })

  it('writes the number five wide, and wider when it has to', () => {
    expect(unitNumberWord(1)).toBe('DIMS-00001')
    expect(unitNumberWord(123456)).toBe('DIMS-123456')
  })
})

describe('a DIMS number written back', () => {
  it('reads it however somebody typed it', () => {
    expect(readUnitNumber('DIMS-00042')).toBe(42)
    expect(readUnitNumber('dims 42')).toBe(42)
    expect(readUnitNumber(' 42 ')).toBe(42)
  })

  it('says blank is none, and anything else is not one', () => {
    expect(readUnitNumber('')).toBeNull()
    expect(readUnitNumber('   ')).toBeNull()
    expect(readUnitNumber('forty-two')).toBe('unreadable')
    expect(readUnitNumber('DIMS-0')).toBe('unreadable')
    expect(readUnitNumber('4.2')).toBe('unreadable')
  })
})
