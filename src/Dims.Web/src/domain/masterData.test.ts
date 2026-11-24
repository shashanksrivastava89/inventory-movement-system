/**
 * What a master edit actually sends.
 *
 * The form holds strings and the API takes numbers, nulls and absences, and
 * the difference between "left alone" and "cleared" is the whole of it. Every
 * case below is a way that difference can be got wrong.
 */

import { describe, expect, it } from 'vitest'
import type { StagedImport } from '../api/client'
import {
  applyConsequence,
  applyLabel,
  batchWord,
  changedWord,
  countsOf,
  EMPTY_NEW_UNIT,
  importStep,
  inLens,
  inventoryValues,
  newUnitBody,
  newUnitProblem,
  productDiff,
  productValues,
  ratesFrom,
  removalOf,
  say,
  unitDiff,
  unitValues,
} from './masterData'

const UNIT = {
  id: 'a1',
  assetNumber: '40000123',
  catalogueNumber: '56962516',
  description: 'GELIMAGER GO',
  serialNumber: '4136',
  category: 'Accessories',
  division: 'LSG',
  netBookValue: '0',
  movementValue: '10000',
}

describe('reading a unit off the wire', () => {
  it('takes the row as it stands', () => {
    expect(unitValues(UNIT)).toEqual({
      category: 'Accessories',
      division: 'LSG',
      serialNumber: '4136',
      description: 'GELIMAGER GO',
      netBookValue: '0',
      movementValue: '10000',
    })
  })

  /**
   * A row loaded before the register carried a Category column has nothing in
   * it. The form has to open on something, and Instrument is what the column
   * defaults to, so the form agrees with the database rather than showing an
   * empty toggle that saves a change nobody made.
   */
  it('opens a category-less row on the value the column defaults to', () => {
    expect(unitValues({ ...UNIT, category: null }).category).toBe('Instrument')
  })

  it('shows a blank where the register said nothing', () => {
    expect(unitValues({ ...UNIT, division: null, movementValue: null })).toMatchObject({
      division: '',
      movementValue: '',
    })
  })
})

describe('what a unit edit sends', () => {
  it('sends nothing when nothing was touched', () => {
    const before = unitValues(UNIT)
    expect(unitDiff(before, before)).toEqual({})
  })

  it('sends only the field that moved', () => {
    const before = unitValues(UNIT)
    expect(unitDiff(before, { ...before, category: 'Software' })).toEqual({ category: 'Software' })
  })

  /**
   * Blank clears it. A unit with no published movement value is a real state
   * -- it is the one the register leaves empty -- so an empty box has to mean
   * null rather than nought, which would put a zero on a challan.
   */
  it('reads an emptied movement value as cleared, not as nought', () => {
    const before = unitValues(UNIT)
    expect(unitDiff(before, { ...before, movementValue: '' })).toEqual({ movementValue: null })
  })

  it('reads an emptied division as cleared', () => {
    const before = unitValues(UNIT)
    expect(unitDiff(before, { ...before, division: '' })).toEqual({ division: '' })
  })

  /**
   * "10000" and "10000.00" are one number. A form that reports the second as
   * a change writes an audit row saying a value moved when it did not.
   */
  it('does not call a re-typed number a change', () => {
    const before = unitValues(UNIT)
    expect(unitDiff(before, { ...before, movementValue: '10000.00', netBookValue: '0.0' })).toEqual({})
  })

  it('trims a description rather than saving the spaces', () => {
    const before = unitValues(UNIT)
    expect(unitDiff(before, { ...before, description: '  GELIMAGER XRS  ' })).toEqual({ description: 'GELIMAGER XRS' })
  })
})

const PRODUCT = {
  id: 'p1',
  catalogueNumber: '56962516',
  description: 'GELIMAGER GO',
  hsnCode: '90275090',
  gstRate: '18',
  cessRate: null,
  requiresInstallation: null,
  units: 4,
}

describe('what a product edit sends', () => {
  /**
   * Three states, and the third is the point: null means nobody has said,
   * which DIMS reads as "it needs installing". A form that collapsed that to
   * false would start every demo clock at delivery.
   */
  it('keeps "nobody has said" apart from "plug and play"', () => {
    const before = productValues(PRODUCT)
    expect(before.requiresInstallation).toBe('')
    expect(productDiff(before, { ...before, requiresInstallation: 'false' })).toEqual({ requiresInstallation: false })
    expect(productDiff(before, { ...before, requiresInstallation: 'true' })).toEqual({ requiresInstallation: true })
    const said = productValues({ ...PRODUCT, requiresInstallation: true })
    expect(productDiff(said, { ...said, requiresInstallation: '' })).toEqual({ requiresInstallation: null })
  })

  it('sends a cess that was typed onto a product that had none', () => {
    const before = productValues(PRODUCT)
    expect(productDiff(before, { ...before, cessRate: '12' })).toEqual({ cessRate: 12 })
  })

  it('sends nothing when nothing was touched', () => {
    const before = productValues(PRODUCT)
    expect(productDiff(before, before)).toEqual({})
  })

  it('reads an emptied HSN as cleared', () => {
    const before = productValues(PRODUCT)
    expect(productDiff(before, { ...before, hsnCode: '' })).toEqual({ hsnCode: '' })
  })
})

describe('one row, two records', () => {
  const ROW = { ...UNIT, ...PRODUCT, id: 'a1', description: 'GELIMAGER GO', hsnSource: 'Demo inventory list, 22-Sep-2026' }

  /**
   * One grid, one sheet, two PATCHes. The halves have to come apart again
   * cleanly or a rate edit would write to the unit and a serial to the product.
   */
  it('splits back into the two the API takes', () => {
    const before = inventoryValues(ROW)
    const after = { ...before, serialNumber: '9999', gstRate: '5' }
    expect(unitDiff(before, after)).toEqual({ serialNumber: '9999' })
    expect(productDiff(before, after)).toEqual({ gstRate: 5 })
  })

  /**
   * The description is one box over both records, because two boxes with the
   * same label on one sheet is a worse answer than writing both.
   */
  it('sends a changed description to both halves', () => {
    const before = inventoryValues(ROW)
    const after = { ...before, description: 'GELIMAGER XRS' }
    expect(unitDiff(before, after)).toEqual({ description: 'GELIMAGER XRS' })
    expect(productDiff(before, after)).toEqual({ description: 'GELIMAGER XRS' })
  })

  it('sends neither half when nothing was touched', () => {
    const before = inventoryValues(ROW)
    expect(unitDiff(before, before)).toEqual({})
    expect(productDiff(before, before)).toEqual({})
  })

  it('says where the rates came from, and says when nobody has', () => {
    expect(ratesFrom(ROW)).toBe('Catalogue number 56962516. Rates from Demo inventory list, 22-Sep-2026.')
    expect(ratesFrom({ ...ROW, hsnSource: null })).toBe(
      'Catalogue number 56962516. Nobody has said where its rates came from.',
    )
  })
})

describe('saying what happened', () => {
  it('counts in words a person would use', () => {
    expect(changedWord(0)).toBe('Nothing changed.')
    expect(changedWord(1)).toBe('One field saved.')
    expect(changedWord(3)).toBe('3 fields saved.')
  })

  it('renders a missing cell as an empty string, never as "null"', () => {
    expect(say(null)).toBe('')
    expect(say(undefined)).toBe('')
    expect(say(0)).toBe('0')
  })
})

describe('a catalogue number respelled', () => {
  it('sends the new spelling, and nothing when it is blank or the same', () => {
    const before = productValues(UNIT)
    expect(productDiff(before, { ...before, catalogueNumber: ' 056962516 ' })).toEqual({ catalogueNumber: '056962516' })
    expect(productDiff(before, { ...before, catalogueNumber: '' })).toEqual({})
    expect(productDiff(before, before)).toEqual({})
  })
})

describe('bringing a file in', () => {
  const staged = (over: Partial<StagedImport> = {}): StagedImport => ({
    batchId: 'b1',
    sourceType: 'ASSET_REGISTER',
    label: 'Demo inventory list',
    fileName: 'register.xlsx',
    rowCount: 10,
    acceptedCount: 4,
    newCount: 1,
    rejectedCount: 2,
    unchangedCount: 4,
    preview: [],
    ...over,
  })

  it('splits what it would add from what it would change', () => {
    expect(countsOf(staged()).map((count) => [count.label, count.n])).toEqual([
      ['Rows', 10],
      ['To add', 1],
      ['To change', 3],
      ['Same', 4],
      ['Refused', 2],
    ])
    expect(inLens('NEW', 'new')).toBe(true)
    expect(inLens('NEW', 'change')).toBe(false)
    expect(inLens('CHANGED', 'change')).toBe(true)
  })

  it('accepts the rows that passed, and says the refused ones stay out', () => {
    expect(applyLabel(staged())).toBe('Accept the 4 rows that passed')
    expect(applyLabel(staged({ acceptedCount: 1 }))).toBe('Accept the 1 row that passed')
    expect(applyLabel(staged({ acceptedCount: 0 }))).toBe('Nothing to accept')
    expect(applyConsequence(staged())).toContain('The 2 refused rows stay out')
    expect(applyConsequence(staged({ rejectedCount: 0 }))).toBe('Every row passed.')
  })

  it('walks the steps: chosen, checked, done', () => {
    expect(importStep(null, false)).toBe(1)
    expect(importStep(staged(), false)).toBe(2)
    expect(importStep(null, true)).toBe(4)
  })

  it('says what became of each file in the words for the steps', () => {
    expect(batchWord({ status: 'APPLIED', appliedAt: '2026-09-24T10:00:00Z' })).toBe('taken in')
    expect(batchWord({ status: 'PARTIALLY_APPLIED', appliedAt: '2026-09-24T10:00:00Z' })).toBe('partly taken in')
    expect(batchWord({ status: 'REJECTED', appliedAt: null })).toBe('discarded')
    expect(batchWord({ status: 'STAGED', appliedAt: null })).toBe('waiting')
  })
})

describe('adding a unit', () => {
  it('needs to know what it is a unit of, and nothing else', () => {
    expect(newUnitProblem(EMPTY_NEW_UNIT)).toBe('Pick the catalogue number it is a unit of.')
    expect(newUnitProblem({ ...EMPTY_NEW_UNIT, productId: 'p1' })).toBeNull()
    expect(newUnitProblem({ ...EMPTY_NEW_UNIT, of: 'new', catalogueNumber: '56962516' })).toBe(
      'Say what the new catalogue number is.',
    )
  })

  it('sends one kind of product, numbers as numbers, and nothing left blank', () => {
    expect(newUnitBody({ ...EMPTY_NEW_UNIT, productId: 'p1', serialNumber: ' 733BR1 ', movementValue: '5000' })).toEqual({
      productId: 'p1',
      serialNumber: '733BR1',
      category: 'Instrument',
      movementValue: 5000,
    })
    expect(
      newUnitBody({
        ...EMPTY_NEW_UNIT,
        of: 'new',
        productId: 'ignored',
        catalogueNumber: ' 56962516 ',
        productDescription: 'GELIMAGER GO',
        gstRate: '18',
        requiresInstallation: 'false',
      }),
    ).toEqual({
      newProduct: { catalogueNumber: '56962516', description: 'GELIMAGER GO', gstRate: 18, requiresInstallation: false },
      category: 'Instrument',
    })
  })
})

describe('taking a unit off', () => {
  it('deletes one that was never booked, and retires one that was', () => {
    expect(removalOf({ ...UNIT, booked: false }).kind).toBe('delete')
    const retire = removalOf({ ...UNIT, booked: true })
    expect(retire.kind).toBe('retire')
    expect(retire.title).toBe('Retire 4136?')
    expect(removalOf({ ...UNIT, serialNumber: null, unitNo: 'DIMS-00042', booked: false }).title).toBe(
      'Delete DIMS-00042?',
    )
  })
})
