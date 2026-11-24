/**
 * Test 1 of the five blueprint section 18 calls non-negotiable:
 * gapless numbering under concurrency.
 *
 * A defect here is a statutory failure, not an inconvenience. Finance audits
 * these series and a gap is a finding.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { NumberingService } from '../src/numbering/numbering.service'
import { ensureCategoryA, makeSeries, prisma, resetTestData, TEST_PREFIX } from './fixtures'

const numbering = new NumberingService()
const SERIES = `${TEST_PREFIX}FWD`

describe('numbering under concurrency', () => {
  beforeEach(async () => {
    await resetTestData()
    await ensureCategoryA()
    await makeSeries('FWD', 'TSTFWD')
  })

  afterAll(async () => {
    await resetTestData()
    await prisma.$disconnect()
  })

  // The fixture series uses its own prefix: formattedNumber is unique across
  // every series, so reusing the live DEMO prefix here would collide with real
  // challans. The DEMO/nnn/YY format itself is asserted in the pure unit test.
  it('stamps the sequence and the financial-year period key', async () => {
    const allocation = await prisma.$transaction((tx) =>
      numbering.allocate(tx, { seriesCode: SERIES, at: new Date('2026-08-12T00:00:00Z') }),
    )
    expect(allocation.formattedNumber).toBe('TSTFWD/001/26')
    expect(allocation.periodKey).toBe('FY2627')
  })

  it('issues 40 numbers across 40 concurrent transactions with no gap and no duplicate', async () => {
    const CONCURRENT = 40
    const at = new Date('2026-08-12T00:00:00Z')

    const results = await Promise.all(
      Array.from({ length: CONCURRENT }, () =>
        prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at })),
      ),
    )

    const sequences = results.map((r) => r.sequenceValue).sort((a, b) => a - b)
    const numbers = results.map((r) => r.formattedNumber)

    // Every value from 1..N exactly once — no gap, no duplicate.
    expect(sequences).toEqual(Array.from({ length: CONCURRENT }, (_, i) => i + 1))
    expect(new Set(numbers).size).toBe(CONCURRENT)

    const report = await numbering.continuityReport(prisma, SERIES, 'FY2627')
    expect(report.gaps).toEqual([])
    expect(report.issued).toBe(CONCURRENT)
    expect(report.firstSequence).toBe(1)
    expect(report.lastSequence).toBe(CONCURRENT)
  })

  it('returns the number to the pool when the surrounding transaction rolls back', async () => {
    // This is precisely what a database SEQUENCE would not do, and why the
    // blueprint forbids one for a statutory series.
    const at = new Date('2026-08-12T00:00:00Z')

    await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at }))

    await expect(
      prisma.$transaction(async (tx) => {
        await numbering.allocate(tx, { seriesCode: SERIES, at })
        throw new Error('business rule failed after allocation')
      }),
    ).rejects.toThrow('business rule failed after allocation')

    // The rolled-back allocation left nothing behind, so the next number is 2.
    const next = await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at }))
    expect(next.formattedNumber).toBe('TSTFWD/002/26')

    const report = await numbering.continuityReport(prisma, SERIES, 'FY2627')
    expect(report.gaps).toEqual([])
    expect(report.issued).toBe(2)
  })

  it('keeps a cancelled number allocated and never reuses it', async () => {
    const at = new Date('2026-08-12T00:00:00Z')
    const first = await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at }))

    await prisma.$transaction((tx) =>
      numbering.cancel(tx, first.formattedNumber, 'CUSTOMER_CANCELLED', {
        ewayBillCancelled: true,
        ewayBillCancellationRef: 'PWC-9931',
      }),
    )

    const next = await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at }))
    expect(next.formattedNumber).toBe('TSTFWD/002/26')

    // The cancelled number is still on the register and still explainable.
    const report = await numbering.continuityReport(prisma, SERIES, 'FY2627')
    expect(report.gaps).toEqual([])
    expect(report.issued).toBe(2)
    expect(report.cancelled).toBe(1)

    const cancelled = await prisma.numberAllocation.findUnique({ where: { formattedNumber: first.formattedNumber } })
    expect(cancelled?.status).toBe('CANCELLED')
    expect(cancelled?.cancelledReasonCode).toBe('CUSTOMER_CANCELLED')
    expect(cancelled?.ewayBillCancelled).toBe(true)
  })

  it('starts a new period at 1 and keeps the old period intact', async () => {
    const fy2627 = new Date('2026-08-12T00:00:00Z')
    await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at: fy2627 }))
    await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at: fy2627 }))

    // 1 April 2027 opens the next Indian financial year.
    const fy2728 = new Date('2027-04-01T00:00:00Z')
    const first = await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at: fy2728 }))

    expect(first.sequenceValue).toBe(1)
    expect(first.formattedNumber).toBe('TSTFWD/001/27')
    expect(first.periodKey).toBe('FY2728')

    const previous = await numbering.continuityReport(prisma, SERIES, 'FY2627')
    expect(previous.issued).toBe(2)
    expect(previous.gaps).toEqual([])
  })

  it('refuses a duplicate formatted number loudly rather than issuing two challans with one number', async () => {
    const at = new Date('2026-08-12T00:00:00Z')
    await prisma.$transaction((tx) => numbering.allocate(tx, { seriesCode: SERIES, at }))

    await expect(
      prisma.numberAllocation.create({
        data: { seriesCode: SERIES, periodKey: 'FY2627', sequenceValue: 99, formattedNumber: 'TSTFWD/001/26' },
      }),
    ).rejects.toThrow()
  })
})
