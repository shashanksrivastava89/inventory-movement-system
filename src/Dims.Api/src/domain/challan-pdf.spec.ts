/**
 * The papers DIMS draws as files: a PDF each, from the same snapshots the
 * HTML printables read, with the rupee sign and the letterhead in them.
 */

import { describe, expect, it } from 'vitest'
import { renderChallanPdf } from './challan-pdf'
import type { ChallanSnapshot } from './challan-html'
import { renderPickupSheetPdf } from './pickup-pdf'
import type { PickupSheet } from './sheet-html'

const pages = (pdf: Buffer): number => (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length

const line = (n: number): ChallanSnapshot['lines'][number] => ({
  lineNumber: n,
  description: 'GEL DOCUMENTATION UNIT E395 REAL-TIME PCR SYSTEM WITH qCycler MAESTRO SOFTWARE',
  catalogueNumber: '50984317',
  serialNumber: '785BR12345',
  hsnCode: '90275090',
  gstRate: 18,
  quantity: 1,
  unitValue: '201787.00',
  taxableValue: '201787.00',
  cgstRate: 0,
  cgst: '0.00',
  sgstRate: 0,
  sgst: '0.00',
  igstRate: 18,
  igst: '36321.66',
  cessRate: 0,
  cess: '0.00',
  lineTotal: '238108.66',
})

const snapshot: ChallanSnapshot = {
  challanNumber: 'DEMO/031/26',
  issuedAt: '2026-09-24T10:12:00.000Z',
  issuedBy: 'Jorja Dornan',
  direction: 'FORWARD',
  caseRef: 'CASE-2026-0007',
  legSequence: 1,
  supplyType: 'INTER_STATE',
  placeOfSupply: { state: 'Rajasthan', code: '08' },
  consigner: { name: 'The demo room', gstin: '33ZZRCZ1784P1Z7', address: 'Ambattur, Chennai' },
  issuer: { name: 'Acme Life Sciences (India) Private Limited', gstin: '33ZZRCZ1784P1Z7', address: 'Chennai' },
  consignee: { name: 'ALL INDIA INST OF MED SCI - JODHPUR', gstin: null, address: 'Jodhpur, Rajasthan 342005' },
  lines: [line(1)],
  totals: { taxable: '201787.00', cgst: '0.00', sgst: '0.00', igst: '36321.66', inclTax: '238108.66', cess: '0.00' },
  remark: 'Demo instrument for evaluation. Returnable within 90 days. Not for sale.',
  letterhead: {
    legalName: 'Acme Life Sciences (India) Private Limited',
    legalNote: 'A wholly owned subsidiary of Acme Life Sciences, Inc., USA',
    heading: 'Warehouse',
    addressLines: ['Plot No. 4, Ambattur Industrial Estate,', 'Chennai-600058,', 'Tamil Nadu, INDIA.'],
    phone: '+91 00 0000 0000',
    email: 'india_sales@example.com',
    support: '1800 180 1224',
    website: 'www.example.com',
    cin: 'U00000XX2000PTC000002',
    gstin: '33ZZRCZ1784P1Z7',
    drugLicence: 'TN-CHN-20B-2019',
    certification: 'ISO 9001:2015',
  },
}

const sheet: PickupSheet = {
  challanNumber: 'DEMO/031/26',
  caseRef: 'CASE-2026-0007',
  raisedAt: '2026-09-24T10:30:00.000Z',
  carrierClientCode: '234567',
  clientName: 'Acme Life Sciences India Pvt Ltd',
  carrierName: 'Blue Dart',
  instrument: 'GEL DOCUMENTATION UNIT E395 REAL-TIME PCR SYSTEM',
  serialNumber: '785BR12345',
  pickup: { name: 'Chennai demo room', address: 'Ambattur, Chennai', contactName: 'Murugan', contactPhone: '9876543210' },
  deliver: { name: 'AIIMS Jodhpur', address: 'Jodhpur', contactName: null, contactPhone: null },
  boxes: 3,
  approxWeightKg: '42',
  mode: 'AIR',
  declaredValue: '201787.00',
}

describe('the challan as a PDF', () => {
  it('is one A4 page for one line, on the letterhead', async () => {
    const pdf = await renderChallanPdf(snapshot)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pages(pdf)).toBe(1)
    // The letterhead's picture and the embedded face make it a real document, not a stub.
    expect(pdf.length).toBeGreaterThan(30_000)
  })

  it('runs on to more pages when the lines do, and prints cancelled as issued', async () => {
    const long = { ...snapshot, lines: Array.from({ length: 40 }, (_, i) => line(i + 1)) }
    expect(pages(await renderChallanPdf(long))).toBeGreaterThan(1)
    const cancelled = await renderChallanPdf({ ...snapshot, letterhead: null }, { cancelledAt: '2026-09-26T08:00:00.000Z' })
    expect(pages(cancelled)).toBe(1)
  })
})

describe('the pickup request as a PDF', () => {
  it('is one portrait page, with a blank line for whatever DIMS does not hold', async () => {
    const pdf = await renderPickupSheetPdf(sheet)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pages(pdf)).toBe(1)
    const blank = await renderPickupSheetPdf({ ...sheet, carrierClientCode: null, mode: null, boxes: null, approxWeightKg: null })
    expect(pages(blank)).toBe(1)
  })
})
