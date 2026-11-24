/**
 * The file DIMS hands you and the file DIMS takes back are the same file.
 *
 * Read against the workbook the business actually sent, in the repository at
 * `master-data/asset-register/`, rather than against a fixture written from
 * the same understanding as the code. A fixture agrees with whatever it was
 * written from; this disagrees when the business sends something else.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  categoryFromWord,
  normaliseSerial,
  DEMO_INVENTORY_COLUMNS,
  DEMO_INVENTORY_HEADERS,
  DEMO_INVENTORY_SHEET,
  DIMS_UNIT_COLUMN,
  fieldsARowMaySet,
  readRow,
  splitDuplicateUnits,
  writeRow,
  type InventoryRow,
  type InventoryUnit,
} from '../src/domain/demo-inventory-sheet'
import { cellText } from '../src/imports/workbook'

/** A unit with nothing said about it, for asserting one column at a time. */
const BLANK_UNIT: InventoryUnit = {
  catalogueNumber: '56962516',
  description: 'GELIMAGER GO',
  serialNumber: null,
  category: 'INSTRUMENT',
  division: null,
  hsnCode: null,
  gstRate: null,
  netBookValue: null,
  movementValue: null,
}

const WORKBOOK = join(
  process.cwd(),
  '..',
  '..',
  'master-data',
  'asset-register',
  'Demo_Inventory_List_for_upload_v2_2026-09-18.xlsx',
)

let sheetName = ''
let headers: string[] = []
let rows: Record<string, string>[] = []

beforeAll(async () => {
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(readFileSync(WORKBOOK) as never)
  const sheet = book.worksheets[0]!
  sheetName = sheet.name

  const header = sheet.getRow(1)
  const byColumn: string[] = []
  header.eachCell({ includeEmpty: true }, (cell, column) => {
    byColumn[column] = String(cell.value ?? '')
  })
  headers = byColumn.filter((one) => one !== undefined && one !== '')

  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    if (number === 1) return
    const record: Record<string, string> = {}
    byColumn.forEach((name, column) => {
      if (!name) return
      /*
       * As the importer reads a cell, formulas included. This used to be
       * `String(value)`, which turned the formula cells under Value for
       * Movement into "[object Object]" -- and passed, because the reader did
       * not judge amounts then. It does now, and so does this.
       */
      record[name] = cellText(row.getCell(column).value)
    })
    rows.push(record)
  })
}, 60_000)

describe('the mould', () => {
  it('reads the workbook at all', () => {
    expect(rows.length).toBe(371)
  })

  /**
   * Verbatim, trailing spaces and misspelling included. A file that comes back
   * looking different from the file that went out gets queried by the person
   * who sent it.
   */
  it('writes the headers the business writes, in their order, and adds one of its own after them', () => {
    expect(DEMO_INVENTORY_HEADERS.slice(0, headers.length)).toEqual(headers)
    expect(DEMO_INVENTORY_HEADERS.slice(headers.length)).toEqual([DIMS_UNIT_COLUMN])
  })

  it('keeps the sheet name, space and all', () => {
    expect(DEMO_INVENTORY_SHEET).toBe(sheetName)
  })

  it('does not quietly tidy the spelling', () => {
    expect(DEMO_INVENTORY_HEADERS).toContain('Product Catalouge no')
    expect(DEMO_INVENTORY_HEADERS).toContain('Value for Movement ')
  })

  it('takes every row the business sent, without rejecting one', () => {
    const rejected = rows.map(readRow).filter((one) => 'reject' in one)
    expect(rejected).toEqual([])
  })

  /** Import, export, compare. The whole of "what goes in is what comes out". */
  it('gives back what it was given, column for column', () => {
    for (const source of rows) {
      const read = readRow(source)
      expect('reject' in read).toBe(false)
      const row = read as InventoryRow

      const written = writeRow({
        catalogueNumber: row.catalogueNumber,
        description: row.description,
        serialNumber: row.serialNumber || null,
        category: categoryFromWord(row.category) ?? 'INSTRUMENT',
        division: row.division || null,
        hsnCode: row.hsnCode || null,
        gstRate: row.gstRate || null,
        netBookValue: row.netBookValue || null,
        movementValue: row.movementValue || null,
      })

      for (const column of DEMO_INVENTORY_COLUMNS) {
        const before = (source[column.header] ?? '').trim()
        const after = written[column.header] ?? ''
        expect(`${row.catalogueNumber} ${column.header}: ${after}`).toBe(
          `${row.catalogueNumber} ${column.header}: ${before}`,
        )
      }
    }
  })

  /**
   * The row that used to prove the gap, now proving it is closed.
   *
   * `DemoAsset.isAccessory` was a boolean and the register has three
   * categories, so the register's one Software row came back out of DIMS
   * calling itself an accessory. It is a column now, and this is the row that
   * says so -- there is exactly one of it, and it survives the trip.
   */
  it('round-trips the one Software row it holds', () => {
    const software = rows.map(readRow).filter((one) => !('reject' in one) && one.category === 'Software')
    expect(software).toHaveLength(1)
    expect(writeRow({ ...BLANK_UNIT, category: 'SOFTWARE' })['Category']).toBe('Software')
  })
})

describe('what a row is allowed to say', () => {
  const read = (over: Partial<Record<string, string>> = {}) =>
    readRow({
      'Product Catalouge no': '56962516',
      'Product Description': 'GELIMAGER GO',
      'Machine Serial Number': '',
      Category: 'Instrument',
      Division: 'LSG',
      HSN: '90275090',
      'iGST Rate': '18',
      'Net Book Value': '0',
      'Currency Key': 'INR',
      'Value for Movement ': '10000',
      ...over,
    }) as InventoryRow

  it('refuses a row with no catalogue number, which is about nothing', () => {
    expect(readRow({ 'Product Catalouge no': '' })).toEqual({ reject: 'No catalogue number on this row.' })
  })

  /**
   * The register keeps leading zeros -- `274BR93688`, `00354` -- and DIMS used
   * to strip them, which made fifteen units unfindable by the number printed
   * on the file somebody was holding.
   */
  it('keeps a serial exactly as the register spells it', () => {
    expect(normaliseSerial('274BR93688')).toBe('274BR93688')
    expect(normaliseSerial('  00354 ')).toBe('00354')
    expect(normaliseSerial('   ')).toBeNull()
  })

  it('refuses a category nobody uses rather than guessing at it', () => {
    const out = readRow({ 'Product Catalouge no': '1', Category: 'Consumable' })
    expect('reject' in out && out.reject).toContain('Accessories, Instrument or Software')
  })

  /**
   * v3 writes `NA` in the HSN and rate columns of the eight rows nobody has
   * settled yet. It is the file's way of saying "no value", not a value, and
   * reading it as one would put the letters N and A on a challan.
   */
  it('reads NA as nothing said, in any column that has it', () => {
    const row = read({ HSN: 'NA', 'iGST Rate': 'NA', Division: 'na' })
    expect({ hsn: row.hsnCode, gst: row.gstRate, div: row.division }).toEqual({ hsn: '', gst: '', div: '' })
  })

  it('refuses a rate that is not a number', () => {
    const out = readRow({ 'Product Catalouge no': '1', 'iGST Rate': '18%' })
    expect('reject' in out && out.reject).toContain('number of per cent')
  })

  /**
   * 85 of 189 catalogue numbers appear on more than one row, and those rows
   * disagree about category and about what the thing moves at. So a row
   * without a serial may set what every row of its catalogue number agrees
   * about — the HSN and the rate — and nothing else.
   */
  it('lets a row with a serial set everything', () => {
    expect(fieldsARowMaySet(read({ 'Machine Serial Number': '624BR860787' }))).toEqual(['product', 'unit'])
  })

  it('lets a row without one set only what the product owns', () => {
    expect(fieldsARowMaySet(read())).toEqual(['product'])
  })

  it('reads the trailing-space column whether or not the space survived Excel', () => {
    expect(read({ 'Value for Movement ': '7500' }).movementValue).toBe('7500')
    const without = readRow({ 'Product Catalouge no': '1', 'Value for Movement': '7500' }) as InventoryRow
    expect(without.movementValue).toBe('7500')
  })
})

/**
 * A unit is its catalogue number and its serial, where it has a serial.
 *
 * The register's v3 carries 1961518 · 624BR860787 twice, on two real Finance
 * assets — 169000041, whose serial Finance spells ".861BR483065", and
 * 169000199. Which one is right is Finance's question; DIMS keeps the one
 * whose spelling matches and refuses the other, out loud, with the reason.
 */
describe("a unit's key", () => {
  type Row = { asset: string; cat: string; serial: string | null; finance: string | null }
  const facts = (row: Row) => ({
    catalogueNumber: row.cat,
    serial: row.serial,
    financeSerial: row.finance,
    label: `asset ${row.asset}`,
  })

  it('keeps the unit whose Finance spelling matches, and refuses the other with why', () => {
    const rows: Row[] = [
      { asset: '169000041', cat: '1961518', serial: '624BR860787', finance: '.861BR483065' },
      { asset: '169000199', cat: '1961518', serial: '624BR860787', finance: '624BR860787' },
      { asset: '165000900', cat: '6310008', serial: '738BR34598', finance: '738BR34598' },
    ]
    const { kept, refused } = splitDuplicateUnits(rows, facts)
    expect(kept.map((row) => row.asset)).toEqual(['169000199', '165000900'])
    expect(refused.map((one) => one.reason)).toEqual([
      '1961518 · 624BR860787 is already asset 169000199; asset 169000041 needs its own serial. ' +
        'Finance spells its serial ".861BR483065".',
    ])
  })

  it('lets one serial stand on two catalogue numbers, and never keys a unit with none', () => {
    const rows: Row[] = [
      { asset: 'A', cat: '1708890', serial: '4136', finance: null },
      { asset: 'B', cat: '1708891', serial: '4136', finance: null },
      { asset: 'C', cat: '1708891', serial: null, finance: null },
      { asset: 'D', cat: '1708891', serial: null, finance: null },
    ]
    const { kept, refused } = splitDuplicateUnits(rows, facts)
    expect(kept).toHaveLength(4)
    expect(refused).toEqual([])
  })
})

