/**
 * Place of supply and the GST split — blueprint section 9, A-5.
 *
 * Tax figures are stored per line, not computed at render, so a challan is
 * reproducible byte-for-byte years later after rates and place-of-supply rules
 * have changed. This module computes them once, at generation.
 *
 * Intra-state renders as CGST plus SGST at half the rate each; inter-state
 * renders as a single IGST line at the full rate. Compensation cess is charged
 * at its own rate on top of either, undivided — it is a separate levy, not a
 * share of the GST, so it does not halve across CGST and SGST and it does not
 * change with the place of supply.
 *
 * Cess used to be hardcoded to zero, with a comment saying the column was on
 * the received form and nobody knew why. It is on the form because the form is
 * a GST delivery challan and the levy exists; it is zero for laboratory
 * instruments because their HSN codes attract none. Those are different
 * statements, and only the second one is safe to print: a challan that proves
 * the cess is nil is evidence, and a challan that assumes it is a guess that
 * happens to be right.
 */

import { Decimal } from 'decimal.js'

/** Two decimal places, half-up, everywhere. Money is never a float (C-5). */
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP })

export interface TaxableLine {
  readonly taxableValue: Decimal.Value
  readonly gstRate: Decimal.Value
  /**
   * Compensation cess, where the HSN attracts any.
   *
   * Absent means none — which is the answer for every instrument DIMS moves,
   * and is why the master leaves it unset rather than making somebody type a
   * zero onto four hundred rows.
   */
  readonly cessRate?: Decimal.Value | null | undefined
}

export interface LineTax {
  readonly cgstRate: Decimal
  readonly cgstAmount: Decimal
  readonly sgstRate: Decimal
  readonly sgstAmount: Decimal
  readonly igstRate: Decimal
  readonly igstAmount: Decimal
  readonly cessRate: Decimal
  readonly cessAmount: Decimal
  readonly lineTotal: Decimal
}

export type SupplyType = 'INTRA_STATE' | 'INTER_STATE'

const ZERO = new Decimal(0)

function money(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
}

/**
 * Intra-state when the place of supply is the issuer's own state. The
 * comparison is on the two-digit GST state code, not on the state name,
 * because the name is free text on an address and the code is not.
 */
export function supplyType(issuerStateCode: string, placeOfSupplyCode: string): SupplyType {
  return issuerStateCode.trim() === placeOfSupplyCode.trim() ? 'INTRA_STATE' : 'INTER_STATE'
}

export function computeLineTax(line: TaxableLine, type: SupplyType): LineTax {
  const taxable = money(new Decimal(line.taxableValue))
  const rate = new Decimal(line.gstRate)

  // The same on either side of a state line: cess is a levy of its own, not a
  // share of the GST, so it is neither halved nor swapped for IGST.
  const cessRate = line.cessRate === null || line.cessRate === undefined ? ZERO : new Decimal(line.cessRate)
  const cessAmount = money(taxable.times(cessRate).dividedBy(100))

  if (type === 'INTRA_STATE') {
    const half = rate.dividedBy(2)
    const cgst = money(taxable.times(half).dividedBy(100))
    const sgst = money(taxable.times(half).dividedBy(100))
    return {
      cgstRate: half,
      cgstAmount: cgst,
      sgstRate: half,
      sgstAmount: sgst,
      igstRate: ZERO,
      igstAmount: ZERO,
      cessRate,
      cessAmount,
      lineTotal: money(taxable.plus(cgst).plus(sgst).plus(cessAmount)),
    }
  }

  const igst = money(taxable.times(rate).dividedBy(100))
  return {
    cgstRate: ZERO,
    cgstAmount: ZERO,
    sgstRate: ZERO,
    sgstAmount: ZERO,
    igstRate: rate,
    igstAmount: igst,
    cessRate,
    cessAmount,
    lineTotal: money(taxable.plus(igst).plus(cessAmount)),
  }
}

export interface LegTotals {
  readonly totalTaxable: Decimal
  readonly totalCgst: Decimal
  readonly totalSgst: Decimal
  readonly totalIgst: Decimal
  readonly totalCess: Decimal
  readonly totalInclTax: Decimal
}

export function sumLegTotals(
  lines: readonly { taxableValue: Decimal.Value; tax: LineTax }[],
): LegTotals {
  let taxable = ZERO
  let cgst = ZERO
  let sgst = ZERO
  let igst = ZERO
  let cess = ZERO

  for (const l of lines) {
    taxable = taxable.plus(l.taxableValue)
    cgst = cgst.plus(l.tax.cgstAmount)
    sgst = sgst.plus(l.tax.sgstAmount)
    igst = igst.plus(l.tax.igstAmount)
    cess = cess.plus(l.tax.cessAmount)
  }

  return {
    totalTaxable: money(taxable),
    totalCgst: money(cgst),
    totalSgst: money(sgst),
    totalIgst: money(igst),
    totalCess: money(cess),
    totalInclTax: money(taxable.plus(cgst).plus(sgst).plus(igst).plus(cess)),
  }
}

/**
 * Whether a consignment needs an e-way bill raised on the PwC portal.
 *
 * Against the threshold the caller read from the setting. It was a constant
 * here while every other reader used `EWAY_BILL_THRESHOLD` from Settings, so
 * the challan said one thing and the dispatch gate another the day the setting
 * moved.
 */
export function requiresEwayBill(totalTaxable: Decimal.Value, threshold: Decimal.Value): boolean {
  return new Decimal(totalTaxable).greaterThan(threshold)
}

/**
 * Whether the state half of the tax is SGST or UTGST at this place of supply.
 *
 * Union territories without a legislature levy UTGST instead of SGST; the
 * finance layout prints one heading for both and this decides the word on the
 * totals line. Delhi, Puducherry and Jammu & Kashmir have legislatures and
 * levy SGST.
 */
const UTGST_CODES: ReadonlySet<string> = new Set(['04', '26', '31', '35', '38'])

export function sgstLabelFor(placeOfSupplyCode: string): 'SGST' | 'UTGST' {
  return UTGST_CODES.has(placeOfSupplyCode.trim()) ? 'UTGST' : 'SGST'
}

/**
 * GST state codes for the states DIMS ships to. The code is the first two
 * digits of a GSTIN, which is why a customer's GSTIN can be used to verify the
 * state on their address.
 */
export const STATE_CODES: Readonly<Record<string, string>> = {
  'JAMMU AND KASHMIR': '01', 'HIMACHAL PRADESH': '02', PUNJAB: '03', CHANDIGARH: '04',
  UTTARAKHAND: '05', HARYANA: '06', DELHI: '07', RAJASTHAN: '08', 'UTTAR PRADESH': '09',
  BIHAR: '10', SIKKIM: '11', 'ARUNACHAL PRADESH': '12', NAGALAND: '13', MANIPUR: '14',
  MIZORAM: '15', TRIPURA: '16', MEGHALAYA: '17', ASSAM: '18', 'WEST BENGAL': '19',
  JHARKHAND: '20', ODISHA: '21', CHHATTISGARH: '22', 'MADHYA PRADESH': '23',
  GUJARAT: '24', 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU': '26', MAHARASHTRA: '27',
  KARNATAKA: '29', GOA: '30', LAKSHADWEEP: '31', KERALA: '32', 'TAMIL NADU': '33',
  PUDUCHERRY: '34', 'ANDAMAN AND NICOBAR ISLANDS': '35', TELANGANA: '36',
  'ANDHRA PRADESH': '37', LADAKH: '38',
}

export function stateCodeFor(stateName: string): string | null {
  return STATE_CODES[stateName.trim().toUpperCase()] ?? null
}

export function stateNameFor(code: string): string | null {
  const entry = Object.entries(STATE_CODES).find(([, c]) => c === code.trim())
  if (!entry) return null
  /*
   * The table is upper case because that is how the customer master holds it,
   * and the first fix was to lower-case all but the first letter — which put
   * "Tamil nadu" and "West bengal" on the Master data screen and the
   * whereabouts board. A name has a case of its own: every word capitalised,
   * except the joining "and" in the four states that have one.
   */
  return entry[0]
    .split(' ')
    .map((word) => (word === 'AND' ? 'and' : word.charAt(0) + word.slice(1).toLowerCase()))
    .join(' ')
}

/** Derives the state code a GSTIN belongs to. */
export function stateCodeFromGstin(gstin: string | null | undefined): string | null {
  if (!gstin || gstin.trim().length < 2) return null
  const prefix = gstin.trim().slice(0, 2)
  return /^\d{2}$/.test(prefix) ? prefix : null
}

export interface PlaceOfSupply {
  /** The two-digit GST state code the challan is taxed against. */
  readonly stateCode: string
  /**
   * A valid GSTIN registered in some other state, when there is one.
   *
   * Not an error and not a correction — a Maharashtra-registered company may
   * perfectly well take delivery in Chennai. It is the ordinary bill-to /
   * ship-to case, and it is recorded rather than resolved, because it is the
   * first thing an auditor asks about when the two disagree.
   */
  readonly registeredElsewhere: string | null
}

/**
 * Where a movement is taxed: the address the goods are going to.
 *
 * Section 10(1)(a) of the IGST Act — where a supply involves movement of
 * goods, the place of supply is where that movement terminates for delivery.
 * The delivery address decides it. The recipient's registration does not.
 *
 * DIMS used to read it off the GSTIN and fall back to the state name, which is
 * the same rule upside down, and it produced two faults that reached real
 * challans. A Chennai delivery to a Maharashtra-registered customer was taxed
 * as inter-state — a single IGST line where CGST and SGST were owed — so a
 * movement that never left Tamil Nadu was taxed as though it had. And because
 * nothing checked that the value in the GSTIN box was a GSTIN, a customer
 * whose registration had been typed as `1234567990` was taxed in Arunachal
 * Pradesh, on the strength of its first two characters.
 *
 * So: the delivery state decides, a registration is read only when it really
 * is one, and a disagreement between the two is reported rather than silently
 * settled.
 *
 * Null when the state is not one DIMS recognises — the caller refuses, because
 * there is no thirty-seventh state and a challan cannot be taxed against a
 * guess.
 */
export function placeOfSupplyFor(address: {
  readonly state: string
  readonly gstin?: string | null
}): PlaceOfSupply | null {
  const stateCode = stateCodeFor(address.state)
  if (!stateCode) return null
  const registered = isGstin(address.gstin) ? stateCodeFromGstin(address.gstin) : null
  return { stateCode, registeredElsewhere: registered && registered !== stateCode ? registered : null }
}

/**
 * What a challan prints for the place of supply: the state and its code.
 *
 * The destination decides, and it decides both ways round -- the return
 * challan's place of supply is Chennai because that is where the return
 * terminates, exactly as the forward challan's is the customer's city because
 * that is where the forward one does. So the same goods go out on IGST and
 * come back on CGST plus SGST, and both are right.
 *
 * The state *name* comes back canonical rather than as the address spells it,
 * because a challan that says "TAMILNADU" against code 33 invites the question
 * of which of the two an officer should believe.
 *
 * Null where the state is not one DIMS recognises. The caller writes nothing
 * and the transition table refuses the approval, which is where that refusal
 * has always lived.
 */
export function placeOfSupplyOnChallan(destination: {
  readonly state: string
  readonly gstin?: string | null
}): { readonly state: string; readonly code: string } | null {
  const place = placeOfSupplyFor(destination)
  if (!place) return null
  return { state: stateNameFor(place.stateCode) ?? destination.state, code: place.stateCode }
}

/**
 * The two-letter state codes SAP holds against a customer address.
 *
 * These are not GST codes and must never be used as one — SAP says MH, GST says
 * 27. The customer master carries only the SAP form, so this is how a place of
 * supply is derived for the majority of customers, who have no GSTIN on file.
 */
export const STATE_ABBREVIATIONS: Readonly<Record<string, string>> = {
  JK: '01', HP: '02', PB: '03', CH: '04', UT: '05', UA: '05', HR: '06', DL: '07',
  RJ: '08', UP: '09', BR: '10', SK: '11', AR: '12', NL: '13', MN: '14', MZ: '15',
  TR: '16', ML: '17', AS: '18', WB: '19', JH: '20', OR: '21', OD: '21', CT: '22',
  CG: '22', MP: '23', GJ: '24', DN: '26', DD: '26', MH: '27', KA: '29', GA: '30',
  LD: '31', KL: '32', TN: '33', PY: '34', AN: '35', TS: '36', TG: '36', AP: '37',
  LA: '38',
}

export function stateCodeFromAbbreviation(abbreviation: string | null | undefined): string | null {
  if (!abbreviation) return null
  return STATE_ABBREVIATIONS[abbreviation.trim().toUpperCase()] ?? null
}

/**
 * The abbreviation SAP writes for a GST state code.
 *
 * The reverse of the table above, for writing a customer-master template back
 * out: the file's Region column holds "MH", not "27", and a template that
 * wrote the number would be read back as no state at all — which is how a
 * download-edit-upload of five thousand unchanged rows came back reporting
 * three and a half thousand changes.
 *
 * Several abbreviations share a code (OR and OD are both Odisha). The first
 * one wins, which is the one SAP's own extract uses.
 */
const CODE_TO_ABBREVIATION: Readonly<Record<string, string>> = Object.entries(STATE_ABBREVIATIONS).reduce<
  Record<string, string>
>((into, [abbreviation, code]) => {
  if (!(code in into)) into[code] = abbreviation
  return into
}, {})

export function abbreviationFromStateCode(code: string | null | undefined): string {
  if (!code) return ''
  return CODE_TO_ABBREVIATION[code.trim()] ?? ''
}

/**
 * Whether a value is actually a GSTIN.
 *
 * Two digits of state, a PAN, an entity number, Z, and a checksum. The customer
 * master's GST column also holds `URP` for an unregistered person and, for a
 * few rows, a TAN — neither is a GSTIN, and storing one as though it were puts
 * a wrong place of supply on a challan. Hence a real check rather than a
 * length test.
 */
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

export function isGstin(value: string | null | undefined): boolean {
  if (!value) return false
  const candidate = value.trim().toUpperCase()
  if (!GSTIN_PATTERN.test(candidate)) return false
  // A state code that does not exist means the number is not usable either.
  return stateNameFor(candidate.slice(0, 2)) !== null
}

/** `URP` is how SAP records a customer who has no GST registration at all. */
export function isUnregisteredMarker(value: string | null | undefined): boolean {
  return !!value && value.trim().toUpperCase() === 'URP'
}
