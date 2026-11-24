/**
 * The register's one rule (29-Sep-2026: Inventory said "28 out" over 27 rows).
 */

import { AssetCustodyStatus } from '@prisma/client'
import { describe, expect, it } from 'vitest'
import { countRegister, custodiesOf, outOf, standingOf, type Standing } from './register'

describe('where a unit stands', () => {
  it('reads every custody the database can hold, and no row as the shelf', () => {
    const standings = Object.values(AssetCustodyStatus).map((custody) => standingOf(custody))
    expect(standings.every((one) => ['shelf', 'packing', 'road', 'customer', 'blocked'].includes(one))).toBe(true)
    expect(standingOf(null)).toBe('shelf')
    expect(standingOf(undefined)).toBe('shelf')
    expect(standingOf('COMMITTED')).toBe('packing')
    expect(standingOf('IN_TRANSIT_IN')).toBe('road')
    expect(standingOf('WITH_SERVICE')).toBe('blocked')
  })

  it('names the custodies of each standing, and each custody once', () => {
    const all = (['shelf', 'packing', 'road', 'customer', 'blocked'] as Standing[]).flatMap(custodiesOf)
    expect([...all].sort()).toEqual(Object.values(AssetCustodyStatus).sort())
  })
})

describe('the register, counted', () => {
  it('adds up to the whole, whatever the units hold', () => {
    const count = countRegister(['AVAILABLE', null, 'COMMITTED', 'RESERVED', 'AT_DESTINATION', 'IN_TRANSIT_OUT', 'IN_TRANSIT_IN', 'BLOCKED'])
    expect(count).toEqual({ total: 8, shelf: 2, packing: 2, road: 2, customer: 1, blocked: 1 })
    expect(count.shelf + outOf(count) + count.blocked).toBe(count.total)
    expect(outOf(count)).toBe(5)
  })
})
