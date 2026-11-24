/**
 * Indian formatting. These figures are printed on a statutory document that
 * gets signed, so the grouping and the wording have to be exactly what the
 * business already writes by hand.
 */

import { describe, expect, it } from 'vitest'
import { amountInWords, ddMmmYyyy, inr, pct } from './format'

describe('rupees use lakh grouping, not thousands', () => {
  it('formats the figures that appear on the seeded challans', () => {
    expect(inr(189871)).toBe('₹1,89,871')
    expect(inr(394312)).toBe('₹3,94,312')
    expect(inr(471188)).toBe('₹4,71,188')
    expect(inr(892400)).toBe('₹8,92,400')
  })

  it('groups in pairs above a lakh and in threes below it', () => {
    expect(inr(1)).toBe('₹1')
    expect(inr(999)).toBe('₹999')
    expect(inr(1000)).toBe('₹1,000')
    expect(inr(99999)).toBe('₹99,999')
    expect(inr(100000)).toBe('₹1,00,000')
    expect(inr(10000000)).toBe('₹1,00,00,000')
  })

  it('handles zero, negatives and nothing at all', () => {
    expect(inr(0)).toBe('₹0')
    expect(inr(-5000)).toBe('-₹5,000')
    expect(inr(null)).toBe('—')
    expect(inr(undefined)).toBe('—')
    expect(inr(Number.NaN)).toBe('—')
  })

  it('rounds rather than truncating, because money is never shown in paise here', () => {
    expect(inr(1899.6)).toBe('₹1,900')
  })
})

describe('amount in words, Indian numbering', () => {
  it('writes the challan totals the way the form does', () => {
    expect(amountInWords(189871)).toBe('Rupees one lakh eighty-nine thousand eight hundred seventy-one only')
    expect(amountInWords(471188)).toBe('Rupees four lakh seventy-one thousand one hundred eighty-eight only')
  })

  it('uses crore and lakh rather than million', () => {
    expect(amountInWords(10000000)).toBe('Rupees one crore only')
    expect(amountInWords(12500000)).toBe('Rupees one crore twenty-five lakh only')
  })

  it('handles the small and empty cases', () => {
    expect(amountInWords(0)).toBe('Rupees zero only')
    expect(amountInWords(1)).toBe('Rupees one only')
    expect(amountInWords(19)).toBe('Rupees nineteen only')
    expect(amountInWords(20)).toBe('Rupees twenty only')
    expect(amountInWords(100)).toBe('Rupees one hundred only')
    expect(amountInWords(101)).toBe('Rupees one hundred one only')
  })
})

describe('clock percentages', () => {
  it('reports how far through a limit something is', () => {
    expect(pct(96, 180)).toBe('53%')
    expect(pct(23, 90)).toBe('26%')
  })

  it('clamps rather than overflowing the bar when a leg runs over', () => {
    expect(pct(171, 90)).toBe('100%')
    expect(pct(-5, 90)).toBe('0%')
  })

  it('does not divide by zero on a category with no leg deadline', () => {
    expect(pct(40, 0)).toBe('0%')
  })
})

describe('dates', () => {
  it('renders as 03-Aug-2026', () => {
    expect(ddMmmYyyy(new Date(2026, 7, 3))).toBe('03-Aug-2026')
    expect(ddMmmYyyy(new Date(2026, 10, 4))).toBe('04-Nov-2026')
  })
})
