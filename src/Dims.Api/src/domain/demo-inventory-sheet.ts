/**
 * The demo inventory list, as one definition.
 *
 * "What goes in is what comes out": the file DIMS hands you and the file DIMS
 * takes back are the same shape, because both are built from the columns
 * below rather than from two lists that agree until somebody edits one.
 *
 * The shape is the business's own, from
 * `master-data/asset-register/Demo_Inventory_List_for_upload_v2_2026-09-18.xlsx`
 * — sheet `Demo Asset ` and its trailing space, `Product Catalouge no` and its
 * misspelling, `Value for Movement ` and its trailing space. None of those are
 * tidied. A file that comes back looking different from the file that went out
 * gets queried by the person who sent it.
 *
 * ## What a row can and cannot say
 *
 * A row is a *unit*, and DIMS keeps the demo inventory now, so a unit is known
 * by its catalogue number and its serial -- or, where it has no serial, by
 * DIMS's own number, which the downloaded file carries in one column added
 * after the business's ten (`DIMS Unit No`). A file that has been through
 * DIMS and back names every unit it holds; the business's own file, which
 * has no such column, names the ones with serials.
 *
 * The file itself decides how far a row without either may go. Of the 189
 * catalogue numbers in the register, 85 appear on more than one row, and those
 * rows disagree:
 *
 *   HSN            no catalogue number disagrees with itself   → product-level
 *   iGST Rate      no catalogue number disagrees with itself   → product-level
 *   Category       4 catalogue numbers carry both Accessories and Instrument
 *   Value for Mov. 13 disagree — 5,000 against 10,000 against a book value
 *   Net Book Value 11 disagree
 *
 * So: a row carrying a serial or a DIMS number identifies one unit and may set
 * everything -- or add the unit, where DIMS has not got it. A row with neither
 * -- 125 of v3's 371 -- speaks only for the product, which is HSN and the rate.
 *
 * Pure (C-1): rows in, rows out. The importer does the I/O.
 */

import { readUnitNumber, unitNumberWord } from './unit-label'

/** Exactly as the workbook writes it, trailing spaces and all. */
export const DEMO_INVENTORY_SHEET = 'Demo Asset '

/** The one column DIMS adds to the business's file: its own number for the unit. */
export const DIMS_UNIT_COLUMN = 'DIMS Unit No'

/**
 * The three words the register uses, and what DIMS stores for each.
 *
 * Both directions live here because they are one fact. A boolean used to stand
 * where this does, which could hold two of the three -- so Software came back
 * out of DIMS as an accessory, and that is the sort of thing a file's author
 * notices before anybody else does.
 */
export const CATEGORY_WORDS = {
  Instrument: 'INSTRUMENT',
  Accessories: 'ACCESSORY',
  Software: 'SOFTWARE',
} as const

export type CategoryWord = keyof typeof CATEGORY_WORDS
export type AssetCategoryValue = (typeof CATEGORY_WORDS)[CategoryWord]

/** The register's word for a stored value. Unknown reads as Instrument. */
export function wordForCategory(value: string): CategoryWord {
  for (const [word, stored] of Object.entries(CATEGORY_WORDS)) {
    if (stored === value) return word as CategoryWord
  }
  return 'Instrument'
}

/** The stored value for a register word, or null when it is not one of the three. */
export function categoryFromWord(word: string): AssetCategoryValue | null {
  return CATEGORY_WORDS[word as CategoryWord] ?? null
}

/**
 * A serial as DIMS holds it: whatever the register says, trimmed.
 *
 * This used to strip leading zeros, on the reasoning that Finance's extract
 * and the register disagreed about them. They do -- but the register is the
 * file this system takes in and gives back, and it keeps them: `274BR93688`,
 * `00354`. Stripping them made fifteen units unfindable by the number printed
 * on the file somebody is holding, which is worse than the inconsistency it
 * was tidying. Finance's own spelling is kept beside it as `serialNumberRaw`.
 *
 * Blank is null: a thing with no serial is not a thing with an empty serial.
 */
export function normaliseSerial(raw: string): string | null {
  return raw.trim() || null
}

/**
 * Units that name the same catalogue number and serial twice.
 *
 * A serial identifies a unit within its catalogue number: that is the key the
 * business asked for, and DIMS keeps the demo inventory now. v3 carries one
 * pair — 1961518 · 624BR860787 on two of Finance's assets — and only one of
 * them can be the unit that serial names. The one whose Finance spelling
 * matches the register's is kept, otherwise the first; every other is refused,
 * naming the unit it collides with, for somebody who can correct the serial.
 * A row without a serial is never a duplicate: it is known by its unit number.
 */
export interface KeyFacts {
  readonly catalogueNumber: string
  readonly serial: string | null
  /** How Finance spells the serial, where it differs from the register. */
  readonly financeSerial?: string | null
  /** How the row is named in a refusal: an asset number, a sheet row. */
  readonly label: string
}

export function splitDuplicateUnits<T>(
  rows: readonly T[],
  factsOf: (row: T) => KeyFacts,
): { kept: T[]; refused: { row: T; reason: string }[] } {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const facts = factsOf(row)
    if (!facts.serial) continue
    const key = JSON.stringify([facts.catalogueNumber.trim(), facts.serial])
    groups.set(key, [...(groups.get(key) ?? []), row])
  }

  const refusedRows = new Map<T, string>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const exact = group.find((row) => {
      const facts = factsOf(row)
      return (facts.financeSerial ?? facts.serial) === facts.serial
    })
    const keep = exact ?? group[0]!
    const kept = factsOf(keep)
    for (const row of group) {
      if (row === keep) continue
      const facts = factsOf(row)
      const spelled =
        facts.financeSerial && facts.financeSerial !== facts.serial
          ? ` Finance spells its serial "${facts.financeSerial}".`
          : ''
      refusedRows.set(
        row,
        `${facts.catalogueNumber} · ${facts.serial} is already ${kept.label}; ${facts.label} needs its own serial.${spelled}`,
      )
    }
  }

  return {
    kept: rows.filter((row) => !refusedRows.has(row)),
    refused: rows.filter((row) => refusedRows.has(row)).map((row) => ({ row, reason: refusedRows.get(row)! })),
  }
}

/**
 * One word for a catalogue number's units.
 *
 * Four catalogue numbers in the register carry both Accessories and
 * Instrument, so a product row has to pick. It picks the more consequential
 * word: an instrument needs installing and carries the longer clock, and a
 * picker told "accessory" about a thing that is sometimes an instrument has
 * been told the cheaper half of the truth.
 */
export function categoryOfUnits(stored: readonly string[]): CategoryWord {
  const words = new Set(stored.map(wordForCategory))
  if (words.has('Instrument') || words.size === 0) return 'Instrument'
  return words.has('Accessories') ? 'Accessories' : 'Software'
}

/** What the export needs to know about one unit. */
export interface InventoryUnit {
  /** DIMS's own number, so a unit with no serial is found again on the way back. */
  readonly unitNumber?: number | null | undefined
  readonly catalogueNumber: string | null
  readonly description: string
  readonly serialNumber: string | null
  /** As DIMS stores it: INSTRUMENT, ACCESSORY or SOFTWARE. */
  readonly category: string
  readonly division: string | null
  readonly hsnCode: string | null
  readonly gstRate: string | null
  readonly netBookValue: string | null
  readonly movementValue: string | null
}

/**
 * Which columns a row may speak for, and which it may only speak for when it
 * carries a serial.
 */
export type ColumnLevel = 'product' | 'unit' | 'identity'

export interface InventoryColumn {
  /** The header text, verbatim. Matching is looser; writing is not. */
  readonly header: string
  readonly level: ColumnLevel
  /** This unit's value for the column, as the file would hold it. */
  readonly write: (unit: InventoryUnit) => string
}

const money = (value: string | null): string => {
  if (value === null || value === '') return ''
  const asNumber = Number(value)
  return Number.isFinite(asNumber) ? String(asNumber) : value
}

export const DEMO_INVENTORY_COLUMNS: readonly InventoryColumn[] = [
  { header: 'Product Catalouge no', level: 'identity', write: (u) => u.catalogueNumber ?? '' },
  { header: 'Product Description', level: 'product', write: (u) => u.description },
  { header: 'Machine Serial Number', level: 'identity', write: (u) => u.serialNumber ?? '' },
  { header: 'Category', level: 'unit', write: (u) => wordForCategory(u.category) },
  { header: 'Division', level: 'unit', write: (u) => u.division ?? '' },
  { header: 'HSN', level: 'product', write: (u) => u.hsnCode ?? '' },
  { header: 'iGST Rate', level: 'product', write: (u) => money(u.gstRate) },
  { header: 'Net Book Value', level: 'unit', write: (u) => money(u.netBookValue) },
  // One value in 371 rows, and it has never been anything else.
  { header: 'Currency Key', level: 'unit', write: () => 'INR' },
  { header: 'Value for Movement ', level: 'unit', write: (u) => money(u.movementValue) },
  /*
   * DIMS's own, after the business's ten so their file still reads as theirs.
   * Blank on a row means a unit DIMS has not got yet.
   */
  { header: DIMS_UNIT_COLUMN, level: 'identity', write: (u) => (u.unitNumber ? unitNumberWord(u.unitNumber) : '') },
]

/** The header row, in order. What the export writes and the import expects. */
export const DEMO_INVENTORY_HEADERS: readonly string[] = DEMO_INVENTORY_COLUMNS.map((c) => c.header)

/** Without a catalogue number a row is not about anything. Nothing else is required. */
export const DEMO_INVENTORY_REQUIRED: readonly string[] = ['Product Catalouge no']

/** One unit as a file row. The other half of `readRow`. */
export function writeRow(unit: InventoryUnit): Record<string, string> {
  const row: Record<string, string> = {}
  for (const column of DEMO_INVENTORY_COLUMNS) row[column.header] = column.write(unit)
  return row
}

/**
 * The value under a header, forgiving of how the header was typed.
 *
 * Trimmed and case-folded, because `Value for Movement ` carries a trailing
 * space in the original and a file that has been through Excel and back may
 * not. The export still writes the original spelling: this reads what came in,
 * it does not decide what goes out.
 */
function cell(row: Record<string, string>, header: string): string {
  const direct = row[header]
  if (direct !== undefined) return said(direct)
  const wanted = header.trim().toLowerCase()
  for (const [key, value] of Object.entries(row)) {
    if (key.trim().toLowerCase() === wanted) return said(value ?? '')
  }
  return ''
}

/**
 * A cell, or nothing.
 *
 * v3 of the register writes `NA` in the HSN and rate columns of the eight rows
 * nobody has settled yet -- eight instruments and one piece of software whose
 * classification is still open. It is the file's way of saying "no value", not
 * a value, and reading it as one would put the letters N and A on a challan.
 */
function said(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.toUpperCase() === 'NA' ? '' : trimmed
}

export interface InventoryRow {
  /** DIMS's number for the unit, where the row carries one. */
  readonly unitNumber: number | null
  readonly catalogueNumber: string
  readonly description: string
  readonly serialNumber: string
  readonly category: string
  readonly division: string
  readonly hsnCode: string
  readonly gstRate: string
  readonly netBookValue: string
  readonly movementValue: string
  /**
   * Whether this row identifies a unit.
   *
   * A serial does, and so does DIMS's number. A catalogue number does not —
   * 85 of them appear on more than one row, and those rows disagree about
   * category and about what the thing moves at.
   */
  readonly identifiesAUnit: boolean
}

/** An amount, as a cell may hold one: digits, a point, no grouping. */
const AMOUNT = /^\d+(\.\d+)?$/

/** An HSN code is 4, 6 or 8 digits. */
const HSN = /^\d{4}(\d{2})?(\d{2})?$/


/**
 * One file row, read. `reject` carries the sentence the exception report
 * shows, and every cell is judged here -- types, formats, the closed lists --
 * so a refused row says which cell and why before anything is compared.
 */
export function readRow(row: Record<string, string>): InventoryRow | { reject: string } {
  const catalogueNumber = cell(row, 'Product Catalouge no')
  if (!catalogueNumber) return { reject: 'No catalogue number on this row.' }

  const unitNumber = readUnitNumber(cell(row, DIMS_UNIT_COLUMN))
  if (unitNumber === 'unreadable') {
    return {
      reject: `"${cell(row, DIMS_UNIT_COLUMN)}" is not a DIMS unit number. Leave it blank for a unit DIMS has not got yet.`,
    }
  }

  const category = cell(row, 'Category')
  if (category && !categoryFromWord(category)) {
    return { reject: `"${category}" is not a category DIMS knows. It is Accessories, Instrument or Software.` }
  }

  const division = cell(row, 'Division').toUpperCase()
  if (division && division !== 'LSG' && division !== 'CDG') {
    return { reject: `"${cell(row, 'Division')}" is not a division. It is LSG or CDG, or nothing.` }
  }

  const hsnCode = cell(row, 'HSN')
  if (hsnCode && !HSN.test(hsnCode)) {
    return { reject: `"${hsnCode}" is not an HSN code. An HSN code is 4, 6 or 8 digits.` }
  }

  const gstRate = cell(row, 'iGST Rate')
  if (gstRate && (!AMOUNT.test(gstRate) || Number(gstRate) > 28)) {
    return { reject: `"${gstRate}" is not a rate. The iGST column holds a number of per cent up to 28, or nothing.` }
  }

  for (const header of ['Net Book Value', 'Value for Movement '] as const) {
    const amount = cell(row, header)
    if (amount && !AMOUNT.test(amount)) {
      return { reject: `"${amount}" under ${header.trim()} is not an amount. Write the rupees as digits, with no commas.` }
    }
  }

  const serialNumber = cell(row, 'Machine Serial Number')
  return {
    unitNumber,
    catalogueNumber,
    description: cell(row, 'Product Description'),
    serialNumber,
    category,
    division,
    hsnCode,
    gstRate,
    netBookValue: cell(row, 'Net Book Value'),
    movementValue: cell(row, 'Value for Movement '),
    identifiesAUnit: serialNumber !== '' || unitNumber !== null,
  }
}

/**
 * What a row is called in the import's report, and the handle the importer
 * refuses to see twice: DIMS's number where the row carries it, else the
 * catalogue number and serial, else the catalogue number and the row -- the
 * only thing that tells two identical serial-less rows apart.
 */
export function rowKey(row: InventoryRow, rowNumber: number): string {
  if (row.unitNumber) return unitNumberWord(row.unitNumber)
  if (row.serialNumber) return `${row.catalogueNumber} · ${row.serialNumber}`
  return `${row.catalogueNumber}, row ${rowNumber}`
}

/**
 * What a row is allowed to change, given what it identifies.
 *
 * Kept next to the reading so the rule and the reason are in one place: this
 * is the whole of "a row without a serial speaks only for the product".
 */
export function fieldsARowMaySet(row: InventoryRow): readonly ColumnLevel[] {
  return row.identifiesAUnit ? ['product', 'unit'] : ['product']
}
