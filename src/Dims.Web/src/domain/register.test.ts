/**
 * The register's one rule, on both sides (29-Sep-2026: Inventory said "28 out"
 * over an Out list of 27 rows, and the map counted cases where Inventory
 * counted units).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { groupOfUnit } from './instruments'
import { placeOfUnit } from './place'
import { countRegister, custodiesOf, outOf, outParts, standingOf, type Standing } from './register'

/** The API's copy, which counts the fleet, the map and Master data's filter. */
const api = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'register.ts'), 'utf8')
const mine = readFileSync(join(process.cwd(), 'src', 'domain', 'register.ts'), 'utf8')

/** A declaration as written, from its first line to the closing brace at the margin. */
function block(source: string, head: string): string {
  const start = source.indexOf(head)
  if (start < 0) return `no ${head}`
  return source.slice(start, source.indexOf('\n}\n', start) + 2).replace(/\r/g, '')
}

const CUSTODIES = ['AVAILABLE', 'RESERVED', 'COMMITTED', 'IN_TRANSIT_OUT', 'AT_DESTINATION', 'IN_TRANSIT_IN', 'BLOCKED', 'WITH_SERVICE', 'INACTIVE']

describe('the register’s one rule', () => {
  it('is written the same on both sides', () => {
    for (const head of [
      'const STANDING: Readonly<Record<string, Standing>> = {',
      'export function standingOf(',
      'export function custodiesOf(',
      'export function countRegister(',
      'export function outOf(',
    ]) {
      expect(block(mine, head)).toBe(block(api, head))
    }
  })

  it('agrees with the place a row draws and the lens it sits in', () => {
    for (const custody of [...CUSTODIES, null]) {
      const standing = standingOf(custody)
      const group = standing === 'shelf' ? 'shelf' : standing === 'blocked' ? 'blocked' : 'out'
      expect(groupOfUnit(custody), String(custody)).toBe(group)
      // The cue drawn on the row says the same: the shelf, out of action ('out'), or somewhere away.
      const place = placeOfUnit(custody)
      expect(place === 'shelf', String(custody)).toBe(standing === 'shelf')
      expect(place === 'out', String(custody)).toBe(standing === 'blocked')
    }
  })

  it('counts every unit once, and the parts add up to the whole', () => {
    const count = countRegister([...CUSTODIES, null])
    expect(count.total).toBe(10)
    expect(count.shelf + outOf(count) + count.blocked).toBe(count.total)
    const covered = (['shelf', 'packing', 'road', 'customer', 'blocked'] as Standing[]).flatMap(custodiesOf)
    expect([...covered].sort()).toEqual([...CUSTODIES].sort())
  })

  it('says what out is made of, the parts that are there', () => {
    expect(outParts({ total: 370, shelf: 342, packing: 17, road: 2, customer: 9, blocked: 0 })).toBe(
      '17 being packed · 2 on the road · 9 at customers',
    )
    expect(outParts({ total: 2, shelf: 1, packing: 0, road: 0, customer: 1, blocked: 0 })).toBe('1 at a customer')
  })
})
