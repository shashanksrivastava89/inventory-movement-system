/**
 * Typing a catalogue number finds that thing.
 *
 * Jorja searched by `Product Catalouge no`, the first column of the workbook
 * he was given, and got a list without the row in it. The clause had matched
 * it all along; twenty-five rows sorted by description had thrown it away.
 */

import { describe, expect, it } from 'vitest'
import { catalogueRank, rankByCatalogueNumber } from './catalogue-search'

const row = (catalogueNumber: string, description: string) => ({ catalogueNumber, description })

describe('what a catalogue number means', () => {
  it('puts the exact number first, whatever it sorts like', () => {
    const rows = [
      row('12003153', 'A: GELIMAGER 56962516 ADAPTER'),
      row('56962516', 'Z: ELECTROPHORESIS KIT N363'),
    ]
    expect(rankByCatalogueNumber(rows, '56962516')[0]?.catalogueNumber).toBe('56962516')
  })

  it('ranks a prefix above a number that merely contains it', () => {
    const rows = [row('90056962516', 'contains it'), row('56962516X', 'starts with it')]
    expect(rankByCatalogueNumber(rows, '56962516').map((one) => one.catalogueNumber)).toEqual([
      '56962516X',
      '90056962516',
    ])
  })

  it('ranks any number match above a word match', () => {
    const rows = [row('99999999', 'the 56962516 accessory'), row('56962516', 'zzz')]
    expect(rankByCatalogueNumber(rows, '56962516')[0]?.catalogueNumber).toBe('56962516')
  })

  /** Nobody typed a number, so the order the database gave stands. */
  it('leaves an empty search exactly as it found it', () => {
    const rows = [row('B', 'second'), row('A', 'first')]
    expect(rankByCatalogueNumber(rows, '  ').map((one) => one.catalogueNumber)).toEqual(['B', 'A'])
  })

  it('keeps the database order inside a band, which is alphabetical by description', () => {
    const rows = [row('X1', 'a gelimager thing'), row('X2', 'b gelimager thing'), row('X3', 'c gelimager thing')]
    expect(rankByCatalogueNumber(rows, 'gelimager').map((one) => one.catalogueNumber)).toEqual(['X1', 'X2', 'X3'])
  })

  it('does not care about case, because nobody types a catalogue number twice the same way', () => {
    expect(catalogueRank(row('12003153abc', 'x'), '12003153ABC')).toBe(0)
    expect(catalogueRank(row('12003153ABC', 'x'), '12003153abc')).toBe(0)
  })

  it('reads a bare word as a word, not as a number that failed', () => {
    expect(catalogueRank(row('56962516', 'GELIMAGER GO'), 'gelimager')).toBe(3)
  })
})
