/**
 * What a query string may ask a master table to order by.
 *
 * The tables page on the server, so the sort has to be there too — and the
 * value reaches `orderBy`, so it is an allow-list rather than a field name off
 * the wire.
 */

import { AssetCustodyStatus } from '@prisma/client'
import { describe, expect, it } from 'vitest'
import { CUSTODY, custodyOf, masterOrderBy, sortableColumnsOf } from './master-sort'

describe('ordering a master table', () => {
  it('keeps the order each table had before sorting existed', () => {
    expect(masterOrderBy('assets', undefined, undefined)).toEqual([{ description1: 'asc' }, { unitNumber: 'asc' }])
    expect(masterOrderBy('customers', undefined, undefined)).toEqual([{ name: 'asc' }])
    expect(masterOrderBy('products', undefined, undefined)).toEqual([{ description: 'asc' }])
    expect(masterOrderBy('people', undefined, undefined)).toEqual([{ displayName: 'asc' }])
  })

  it('orders by a column the table offers', () => {
    expect(masterOrderBy('assets', 'serialNumber', 'asc')).toEqual([{ serialNumber: 'asc' }, { unitNumber: 'asc' }])
    expect(masterOrderBy('assets', 'serialNumber', 'desc')).toEqual([{ serialNumber: 'desc' }, { unitNumber: 'asc' }])
  })

  it('maps the screen’s name to the column the database has', () => {
    // The register calls it Value for Movement; the column is older than that.
    expect(masterOrderBy('assets', 'movementValue', 'asc')).toEqual([
      { valueForMovement: 'asc' },
      { unitNumber: 'asc' },
    ])
    expect(masterOrderBy('assets', 'catalogueNumber', 'asc')).toEqual([
      { inventoryNumber: 'asc' },
      { unitNumber: 'asc' },
    ])
  })

  /**
   * Two units called "LABEL PRINTER D697" have no order of their own, and without
   * one the database may return them differently on each query — which shows
   * as a row appearing on page two having already been read on page one.
   */
  it('breaks a tie with something stable, so paging does not shuffle rows', () => {
    const tieBreaker: Record<string, string> = {
      assets: 'unitNumber',
      customers: 'id',
      products: 'catalogueNumber',
      people: 'email',
    }
    for (const [dataset, stable] of Object.entries(tieBreaker)) {
      for (const column of sortableColumnsOf(dataset)) {
        const named = masterOrderBy(dataset, column, 'asc').flatMap((one) => Object.keys(one))
        expect(`${dataset} by ${column} ends on: ${named.at(-1)}`).toBe(`${dataset} by ${column} ends on: ${stable}`)
      }
    }
    // Sorting on the tie-breaker itself does not name it twice.
    expect(masterOrderBy('products', 'catalogueNumber', 'asc')).toEqual([{ catalogueNumber: 'asc' }])
  })

  /**
   * A name the table does not offer is a stale link or a typo, and showing the
   * table is a better answer than an error. It must never reach `orderBy`.
   */
  it('ignores a column nobody offered rather than passing it through', () => {
    expect(masterOrderBy('assets', 'password', 'asc')).toEqual([{ description1: 'asc' }, { unitNumber: 'asc' }])
    expect(masterOrderBy('assets', 'product.hsnCode', 'asc')).toEqual([
      { description1: 'asc' },
      { unitNumber: 'asc' },
    ])
    expect(masterOrderBy('nonesuch', 'name', 'asc')).toEqual([])
  })

  it('reads anything but "desc" as ascending', () => {
    expect(masterOrderBy('people', 'email', 'DESC')).toEqual([{ email: 'asc' }])
    expect(masterOrderBy('people', 'email', 'sideways')).toEqual([{ email: 'asc' }])
    expect(masterOrderBy('people', 'email', 'desc')).toEqual([{ email: 'desc' }])
  })

  it('offers something on every table a screen shows', () => {
    for (const dataset of ['assets', 'customers', 'products', 'people']) {
      expect(`${dataset}: ${sortableColumnsOf(dataset).length > 0}`).toBe(`${dataset}: true`)
    }
  })
})

describe('the Standing filter', () => {
  it('names custody as the database spells it, and nothing else', () => {
    expect([...CUSTODY].sort()).toEqual(Object.values(AssetCustodyStatus).sort())
  })

  it('reads one value or several, and drops what it does not know', () => {
    expect(custodyOf('AVAILABLE')).toEqual(['AVAILABLE'])
    expect(custodyOf('RESERVED, COMMITTED')).toEqual(['RESERVED', 'COMMITTED'])
    expect(custodyOf('AT_CUSTOMER,AT_DESTINATION')).toEqual(['AT_DESTINATION'])
    expect(custodyOf('')).toEqual([])
    expect(custodyOf(undefined)).toEqual([])
  })
})
