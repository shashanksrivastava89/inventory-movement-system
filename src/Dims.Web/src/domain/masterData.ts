/**
 * What the master-data screen says, and what it refuses to say twice.
 *
 * Two jobs share one screen because they share one idea: what DIMS knows about
 * the world it did not decide. The demo room's own address is the first of
 * them, and it is the thing the Sales Admin went looking for and could not
 * find — it prints as the issuer on every challan and as the contact on every
 * pickup form, and until now it was invisible.
 *
 * Pure, so the sentences can be tested without a file upload.
 */

import type {
  ImportBatchRow,
  LocationRow,
  MasterRow,
  NewUnit,
  ProductEdit,
  StagedImport,
  UnitEdit,
} from '../api/client'
import type { ShapeName } from './shapes'
import { relativeTime } from '../lib/format'

/** The origin warehouse leads; everything else follows in name order. */
export function ourLocations(rows: readonly LocationRow[]): LocationRow[] {
  return [...rows].sort((a, b) => {
    if (a.isOriginWarehouse !== b.isOriginWarehouse) return a.isOriginWarehouse ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

export interface LocationField {
  readonly key: keyof LocationRow
  readonly label: string
  readonly mono: boolean
  /**
   * What the box will hold, where the answer has a shape.
   *
   * These print on a challan a tax officer reads, so a pin code that could
   * hold a letter is a defect waiting for a bad day. See `domain/shapes.ts`.
   */
  readonly shape?: ShapeName | undefined
}

/** What a challan prints from a location, roughly in the order it prints. */
export const LOCATION_FIELDS: readonly LocationField[] = [
  /*
   * The office's own name (25-Sep-2026: "we cannot change the office name? It is printed on
   * the challan"). It prints as the consigner on a first movement and names the place on every
   * screen; a movement copies it when its challan is drawn, so a change reaches the next
   * approval, never an issued challan.
   */
  { key: 'name', label: 'Office name', mono: false },
  { key: 'addressLines', label: 'Address', mono: false },
  { key: 'city', label: 'City', mono: false },
  { key: 'state', label: 'State', mono: false },
  { key: 'stateCode', label: 'GST state code', mono: true },
  { key: 'pincode', label: 'Pin code', mono: true, shape: 'pincode' },
  { key: 'gstin', label: 'GSTIN', mono: true, shape: 'gstin' },
  { key: 'contactName', label: 'Contact person', mono: false },
  { key: 'contactPhone', label: 'Contact mobile', mono: true, shape: 'mobile' },
  { key: 'contactEmail', label: 'Mailbox for what goes out', mono: true },
  /*
   * The second mailbox. `contactEmail` is the person who packs a box and hands
   * it to the courier; this is the person expecting one back. They are not the
   * same person at Chennai, and a return docket addressed to the first of them
   * told nobody a box was on its way in.
   */
  { key: 'returnsContactEmail', label: 'Mailbox for what comes back', mono: true },
  /*
   * Named as the challan prints it. Its own field beside the letterhead's, started as the
   * letterhead's company, so the entity issuing a challan can differ from the office sending it.
   */
  { key: 'challanIssuerName', label: 'Issuer of Delivery Challan', mono: false },
  /*
   * The letterhead a delivery challan prints at its head (24-Sep-2026: "the
   * Delivery Challans should come from the Acme letterhead"). Read off the
   * Chennai letterhead the business sent; a challan copies it when its number
   * is drawn, so a change here reaches the next challan, never an issued one.
   */
  { key: 'legalName', label: 'Letterhead · company', mono: false },
  { key: 'legalNote', label: 'Letterhead · under the name', mono: false },
  { key: 'phone', label: 'Letterhead · telephone', mono: true },
  { key: 'salesEmail', label: 'Letterhead · e-mail', mono: true },
  { key: 'supportPhones', label: 'Letterhead · tech support', mono: true },
  { key: 'website', label: 'Letterhead · website', mono: true },
  { key: 'cin', label: 'Letterhead · CIN', mono: true },
  { key: 'drugLicence', label: 'Letterhead · drug licence', mono: false },
  { key: 'certification', label: 'Letterhead · certification', mono: false },
]

/** Only what a person may correct. The code and the origin flag are not that. */
export const EDITABLE: readonly LocationField[] = LOCATION_FIELDS

export function valueOf(row: LocationRow, field: LocationField): string {
  const value = row[field.key]
  return typeof value === 'string' && value.trim() ? value : '—'
}

export function locationConsequence(row: LocationRow): string {
  return row.isOriginWarehouse
    ? 'It prints as the issuer on every challan and as the pickup contact.'
    : 'It prints wherever this location is the consigner.'
}

// ---- the file -------------------------------------------------------------

export function masterHeading(history: readonly ImportBatchRow[], loading = false): string {
  if (loading) return 'Looking up what was last loaded.'

  const last = history[0]
  if (!last) return 'No file has come in yet.'
  return `Last file ${relativeTime(last.receivedAt)}: ${last.label}, ${batchWord(last)}.`
}

export function masterSub(mayApply: boolean): string {
  return mayApply ? 'A file changes nothing until it is accepted.' : 'Refused rows come back with a reason.'
}

/**
 * What became of a file, in the words for the three steps: taken in whole,
 * taken in without its refused rows, said no to, or still waiting.
 */
export function batchWord(batch: Pick<ImportBatchRow, 'status' | 'appliedAt'>): string {
  if (batch.status === 'APPLIED') return 'taken in'
  if (batch.status === 'PARTIALLY_APPLIED') return 'partly taken in'
  if (batch.status === 'REJECTED') return 'discarded'
  return batch.appliedAt ? 'taken in' : 'waiting'
}

/** The tone a file's state is drawn in: settled, part-settled, inert, or needing a person. */
export function batchTone(batch: Pick<ImportBatchRow, 'status' | 'appliedAt'>): 'green' | 'yellow' | 'grey' {
  if (batch.status === 'APPLIED') return 'green'
  if (batch.status === 'PARTIALLY_APPLIED') return 'green'
  if (batch.status === 'REJECTED') return 'grey'
  return batch.appliedAt ? 'green' : 'yellow'
}

/** Bringing a file in, in the three acts it takes -- and the fourth, which is having done it. */
export const IMPORT_STEPS = ['Choose the file', 'Check it', 'Accept it', 'Done'] as const

/** Which of the steps a file is at: nothing chosen, read and waiting, or taken in. */
export function importStep(staged: StagedImport | null, applied: boolean): number {
  if (applied) return 4
  if (staged) return 2
  return 1
}

export type Outcome = StagedImport['preview'][number]['outcome']

export const OUTCOME_WORD: Readonly<Record<Outcome, string>> = {
  NEW: 'New',
  CHANGED: 'Changed',
  UNCHANGED: 'Same',
  REJECTED: 'Refused',
}

export const OUTCOME_TONE: Readonly<Record<Outcome, 'green' | 'yellow' | 'grey' | 'red'>> = {
  NEW: 'green',
  CHANGED: 'yellow',
  UNCHANGED: 'grey',
  REJECTED: 'red',
}

export type Lens = 'all' | 'new' | 'change' | 'same' | 'refused'

export function countsOf(staged: StagedImport): readonly { lens: Lens; label: string; n: number }[] {
  const added = staged.newCount ?? 0
  return [
    { lens: 'all', label: 'Rows', n: staged.rowCount },
    { lens: 'new', label: 'To add', n: added },
    { lens: 'change', label: 'To change', n: staged.acceptedCount - added },
    { lens: 'same', label: 'Same', n: staged.unchangedCount },
    { lens: 'refused', label: 'Refused', n: staged.rejectedCount },
  ]
}

export function inLens(outcome: Outcome, lens: Lens): boolean {
  if (lens === 'all') return true
  if (lens === 'new') return outcome === 'NEW'
  if (lens === 'change') return outcome === 'CHANGED'
  if (lens === 'same') return outcome === 'UNCHANGED'
  return outcome === 'REJECTED'
}

/** What one previewed row did, said once. */
export function previewLine(row: StagedImport['preview'][number]): string {
  if (row.message) return row.message
  if (row.outcome === 'NEW') return 'A record that was not there.'
  if (!row.changes.length) return 'Nothing in this row differs.'
  return row.changes.map((change) => `${change.field}: ${change.from ?? 'blank'} to ${change.to ?? 'blank'}`).join(' · ')
}

/** The reason the accept button is off, or null. */
export function applyBlocker(staged: StagedImport | null): string | null {
  if (!staged) return 'Choose a workbook first.'
  if (staged.acceptedCount === 0) return 'Nothing in this file adds or changes anything.'
  return null
}

/** The verb: the rows that passed go in, and the refused ones stay out. */
export function applyLabel(staged: StagedImport | null): string {
  const n = staged?.acceptedCount ?? 0
  if (n === 0) return 'Nothing to accept'
  return n === 1 ? 'Accept the 1 row that passed' : `Accept the ${n} rows that passed`
}

/** One line under the verb, so nobody is surprised by what happens to the refused rows. */
export function applyConsequence(staged: StagedImport): string {
  if (!staged.rejectedCount) return 'Every row passed.'
  const refused = staged.rejectedCount === 1 ? 'The refused row stays out' : `The ${staged.rejectedCount} refused rows stay out`
  return `${refused}: download them, correct them, and bring them in again.`
}

export function batchSummary(batch: ImportBatchRow): string {
  return `${batch.rowCount} rows · ${batch.acceptedCount} taken in · ${batch.rejectedCount} refused`
}


// ---------------------------------------------------------------------------
// Correcting a master row.
//
// A form holds strings; the API takes numbers, nulls and absences, and the
// difference between "left alone" and "cleared" is the whole of it. So the
// translation happens here, where it can be tested, rather than inside a
// submit handler where it cannot.
// ---------------------------------------------------------------------------

/** A master cell as a string. The rows are `unknown` off the wire. */
export function say(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value)
}

/**
 * One row of the demo inventory, as the form holds it.
 *
 * The grid has one row per unit and the register has one line per unit, but
 * four of the ten columns are decided by the catalogue number rather than by
 * this copy of it -- an HSN is a property of the thing. So the form is one
 * form and the sheet says which half is which, because "does this change one
 * unit or forty" is the question somebody asks with their hand on the
 * keyboard.
 */
export interface UnitForm {
  category: string
  division: string
  serialNumber: string
  description: string
  netBookValue: string
  movementValue: string
}

/** The half the catalogue number owns, which reaches every unit of it. */
export interface ProductForm {
  /** Respelling it moves every unit with it: v3 of the register restored five leading zeros. */
  catalogueNumber: string
  description: string
  hsnCode: string
  gstRate: string
  cessRate: string
  requiresInstallation: string
}

/** Both halves, as one sheet holds them. */
export interface InventoryForm extends UnitForm, ProductForm {}

/**
 * The description belongs to both, and the unit's is what the grid shows.
 *
 * Splitting it would mean two boxes with the same label on one sheet. One box
 * writes both, so the register's Product Description column says the same
 * thing wherever it is read from.
 */
export function inventoryValues(row: MasterRow): InventoryForm {
  return { ...unitValues(row), ...productValues(row), description: say(row['description']) }
}

/** The heading over the half of the sheet that is not about this unit. */
export const EVERY_UNIT = 'Every unit of this catalogue number'

/**
 * Where the rates on this row came from, for the sheet's subtitle.
 *
 * It is the question an auditor asks and the reason `hsnSource` is stored at
 * all: a rate on a challan drawn last March has to be defensible next March.
 */
export function ratesFrom(row: MasterRow): string {
  const source = say(row['hsnSource'])
  const number = say(row['catalogueNumber'])
  if (!source) return `Catalogue number ${number}. Nobody has said where its rates came from.`
  return `Catalogue number ${number}. Rates from ${source}.`
}


export function unitValues(row: MasterRow): UnitForm {
  return {
    category: say(row['category']) || 'Instrument',
    division: say(row['division']),
    serialNumber: say(row['serialNumber']),
    description: say(row['description']),
    netBookValue: say(row['netBookValue']),
    movementValue: say(row['movementValue']),
  }
}

export function productValues(row: MasterRow): ProductForm {
  return {
    catalogueNumber: say(row['catalogueNumber']),
    description: say(row['description']),
    hsnCode: say(row['hsnCode']),
    gstRate: say(row['gstRate']),
    cessRate: say(row['cessRate']),
    // Three states, and the third is the point: nobody has said, which DIMS
    // reads as "it needs installing". See `Product.requiresInstallation`.
    requiresInstallation: row['requiresInstallation'] === null ? '' : say(row['requiresInstallation']),
  }
}

/**
 * What actually moved, and nothing else.
 *
 * Sending the whole form would make every save a write to every column, so
 * two people correcting different cells of one row would undo each other and
 * the audit trail would record six changes where one happened.
 */
export function unitDiff(before: UnitForm, after: UnitForm): UnitEdit {
  const body: UnitEdit = {}
  if (after.category !== before.category) body.category = after.category
  if (after.division !== before.division) body.division = after.division
  if (after.serialNumber !== before.serialNumber) body.serialNumber = after.serialNumber
  if (after.description.trim() !== before.description) body.description = after.description.trim()
  if (!sameNumber(before.netBookValue, after.netBookValue)) body.netBookValue = Number(after.netBookValue || 0)
  if (!sameNumber(before.movementValue, after.movementValue)) {
    // Blank clears it: a unit with no published movement value is a real
    // state, and it is the one the register leaves empty.
    body.movementValue = after.movementValue.trim() === '' ? null : Number(after.movementValue)
  }
  return body
}

export function productDiff(before: ProductForm, after: ProductForm): ProductEdit {
  const body: ProductEdit = {}
  const respelled = after.catalogueNumber.trim()
  if (respelled && respelled !== before.catalogueNumber) body.catalogueNumber = respelled
  if (after.description.trim() !== before.description) body.description = after.description.trim()
  if (after.hsnCode.trim() !== before.hsnCode) body.hsnCode = after.hsnCode.trim()
  if (!sameNumber(before.gstRate, after.gstRate)) {
    body.gstRate = after.gstRate.trim() === '' ? null : Number(after.gstRate)
  }
  if (!sameNumber(before.cessRate, after.cessRate)) {
    body.cessRate = after.cessRate.trim() === '' ? null : Number(after.cessRate)
  }
  if (after.requiresInstallation !== before.requiresInstallation) {
    body.requiresInstallation = after.requiresInstallation === '' ? null : after.requiresInstallation === 'true'
  }
  return body
}

/**
 * Whether two typed numbers say the same thing.
 *
 * "18" and "18.00" are one rate, and a form that reports the second as a
 * change writes an audit row saying a rate moved when it did not.
 */
function sameNumber(before: string, after: string): boolean {
  const a = before.trim()
  const b = after.trim()
  if (a === b) return true
  if (a === '' || b === '') return false
  return Number(a) === Number(b)
}

/** What the toast says after a save. */
export function changedWord(changed: number): string {
  if (changed === 0) return 'Nothing changed.'
  return changed === 1 ? 'One field saved.' : `${changed} fields saved.`
}

// ---------------------------------------------------------------------------
// Adding a unit, and taking one off.
//
// DIMS keeps the demo inventory now, so a unit on the shelf and not on the
// list is typed in here -- of a catalogue number DIMS carries, or of a new one
// made with it. A row typed by mistake is deleted; one that has been on a
// booking keeps its record and is retired, with a reason.
// ---------------------------------------------------------------------------

export interface NewUnitForm {
  /** A catalogue number DIMS carries, or a new one. */
  of: 'known' | 'new'
  productId: string
  /** What the picked product is called, for the sheet to say back. */
  productLabel: string
  catalogueNumber: string
  productDescription: string
  hsnCode: string
  gstRate: string
  requiresInstallation: string
  serialNumber: string
  description: string
  category: string
  division: string
  netBookValue: string
  movementValue: string
}

export const EMPTY_NEW_UNIT: NewUnitForm = {
  of: 'known',
  productId: '',
  productLabel: '',
  catalogueNumber: '',
  productDescription: '',
  hsnCode: '',
  gstRate: '',
  requiresInstallation: '',
  serialNumber: '',
  description: '',
  category: 'Instrument',
  division: '',
  netBookValue: '',
  movementValue: '',
}

/** The first thing standing between this form and a unit, or null. */
export function newUnitProblem(form: NewUnitForm): string | null {
  if (form.of === 'known' && !form.productId) return 'Pick the catalogue number it is a unit of.'
  if (form.of === 'new') {
    if (!form.catalogueNumber.trim()) return 'A new catalogue number needs its number.'
    if (!form.productDescription.trim()) return 'Say what the new catalogue number is.'
  }
  return null
}

/** The form as the API takes it: numbers where it wants numbers, and nothing left blank sent at all. */
export function newUnitBody(form: NewUnitForm): NewUnit {
  const amount = (value: string) => (value.trim() ? Number(value) : undefined)
  const body: NewUnit =
    form.of === 'known'
      ? { productId: form.productId }
      : {
          newProduct: {
            catalogueNumber: form.catalogueNumber.trim(),
            description: form.productDescription.trim(),
            ...(form.hsnCode.trim() ? { hsnCode: form.hsnCode.trim() } : {}),
            ...(form.gstRate.trim() ? { gstRate: Number(form.gstRate) } : {}),
            ...(form.requiresInstallation ? { requiresInstallation: form.requiresInstallation === 'true' } : {}),
          },
        }
  if (form.serialNumber.trim()) body.serialNumber = form.serialNumber.trim()
  if (form.description.trim()) body.description = form.description.trim()
  if (form.category) body.category = form.category
  if (form.division) body.division = form.division
  const book = amount(form.netBookValue)
  if (book !== undefined) body.netBookValue = book
  const moves = amount(form.movementValue)
  if (moves !== undefined) body.movementValue = moves
  return body
}

/** The toast after a unit is added: what it is called now. */
export function addedWord(label: string): string {
  return `${label} is on the list.`
}

/**
 * What taking this unit off would be: deleted, where it was never on a
 * booking, or retired -- off the list, its record kept -- where it was.
 */
export function removalOf(row: MasterRow): { readonly kind: 'delete' | 'retire'; readonly title: string; readonly sub: string } {
  const name = say(row['serialNumber']) || say(row['unitNo']) || 'this unit'
  if (row['booked']) {
    return {
      kind: 'retire',
      title: `Retire ${name}?`,
      sub: 'It has been on a booking, so its record stays. It leaves the list and every picker.',
    }
  }
  return {
    kind: 'delete',
    title: `Delete ${name}?`,
    sub: 'It was never booked, so nothing points at it. It comes off the list for good.',
  }
}
