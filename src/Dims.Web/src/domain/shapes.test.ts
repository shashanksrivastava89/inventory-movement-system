/**
 * What a field refuses to hold.
 *
 * "Stop the user from typing further — don't just show an error. Block them."
 * The cases below are the ones a person actually produces: an eleventh digit,
 * a letter in a number, a pasted phone number with a country code and spaces
 * in it, and a rate typed one key past the top slab.
 */

import { describe, expect, it } from 'vitest'
import { clamp, isComplete } from './shapes'

describe('a mobile number', () => {
  it('takes ten digits and not an eleventh', () => {
    expect(clamp('mobile', '9876543210')).toBe('9876543210')
    expect(clamp('mobile', '98765432109')).toBe('9876543210')
  })

  /** An Indian mobile starts 6, 7, 8 or 9, so a 5 never becomes the first one. */
  it('refuses a first digit that no mobile starts with', () => {
    expect(clamp('mobile', '5')).toBe('')
    expect(clamp('mobile', '12345')).toBe('')
    expect(clamp('mobile', '987')).toBe('987')
  })

  it('keeps the number out of what somebody pasted', () => {
    expect(clamp('mobile', '+91 98765 43210')).toBe('9876543210')
    expect(clamp('mobile', '98765-43210')).toBe('9876543210')
  })

  it('holds no letters at all', () => {
    expect(clamp('mobile', '9abc8')).toBe('98')
  })

  /** Nine digits is still nine digits: the sentence is the other half. */
  it('cannot say a number is unfinished', () => {
    expect(clamp('mobile', '999999999')).toBe('999999999')
    expect(isComplete('mobile', '999999999')).toBe(false)
    expect(isComplete('mobile', '9999999999')).toBe(true)
  })
})

describe('a pin code', () => {
  it('is six digits and never starts with a nought', () => {
    expect(clamp('pincode', '400012')).toBe('400012')
    expect(clamp('pincode', '4000123')).toBe('400012')
    expect(clamp('pincode', '012345')).toBe('12345')
  })
})

describe('a GSTIN', () => {
  it('is fifteen, upper case, and letters or digits only', () => {
    expect(clamp('gstin', '27aabcu9603r1zm')).toBe('27AABCU9603R1ZM')
    expect(clamp('gstin', '27AABCU9603R1ZMX')).toBe('27AABCU9603R1ZM')
    expect(clamp('gstin', '27-AABCU 9603R1ZM')).toBe('27AABCU9603R1ZM')
  })
})

describe('a GST rate', () => {
  it('stops at the top slab as it is typed', () => {
    expect(clamp('gstRate', '18')).toBe('18')
    expect(clamp('gstRate', '28')).toBe('28')
    // 2 then 9 is 29, which is not a slab, so the 9 does not arrive.
    expect(clamp('gstRate', '29')).toBe('2')
    expect(clamp('gstRate', '100')).toBe('10')
  })

  it('takes one decimal point, never leading', () => {
    expect(clamp('gstRate', '12.5')).toBe('12.5')
    expect(clamp('gstRate', '12.5.5')).toBe('12.55')
    expect(clamp('gstRate', '.5')).toBe('5')
  })
})

describe('an HSN code', () => {
  it('is up to eight digits, and four or six are also real', () => {
    expect(clamp('hsn', '90275090')).toBe('90275090')
    expect(clamp('hsn', '902750901')).toBe('90275090')
    expect(clamp('hsn', '9027-50')).toBe('902750')
    expect(isComplete('hsn', '9027')).toBe(true)
    expect(isComplete('hsn', '90275')).toBe(false)
    expect(isComplete('hsn', '902750')).toBe(true)
  })
})

describe('an e-way bill number', () => {
  it('is twelve digits and takes no thirteenth', () => {
    expect(clamp('eway', '123456789012')).toBe('123456789012')
    expect(clamp('eway', '1234567890123')).toBe('123456789012')
    expect(isComplete('eway', '12345678901')).toBe(false)
  })
})

describe('the boxes and the weight', () => {
  it('counts boxes in whole numbers', () => {
    expect(clamp('boxes', '2')).toBe('2')
    expect(clamp('boxes', '2.5')).toBe('25')
    expect(clamp('boxes', '99999')).toBe('9999')
  })

  it('weighs in decimals', () => {
    expect(clamp('weight', '18.5')).toBe('18.5')
    expect(clamp('weight', '18kg')).toBe('18')
  })
})

describe('a challan series start', () => {
  it('takes a running number from one, with no leading nought', () => {
    expect(clamp('sequence', '0103')).toBe('103')
    expect(clamp('sequence', '1234567')).toBe('123456')
    expect(clamp('sequence', '1o3')).toBe('13')
  })

  it('takes a prefix in capitals, with a slash only between two parts', () => {
    expect(clamp('prefix', 'demo/ret')).toBe('DEMO/RET')
    expect(clamp('prefix', '/DEMO')).toBe('DEMO')
    expect(clamp('prefix', 'DEMO//RET')).toBe('DEMO/RET')
    expect(clamp('prefix', 'DEMO RET')).toBe('DEMORET')
  })
})
