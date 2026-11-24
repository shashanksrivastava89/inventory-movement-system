/**
 * The delivery challan, on the Chennai office letterhead (Jorja, 24-Sep-2026).
 *
 * The letterhead the business sent is two pictures; what it says is data on
 * the origin location, copied into a challan's snapshot when its number is
 * drawn. Held here: the header says what the letterhead says, in its order;
 * the certification mark is the letterhead's own picture; the footer keeps the
 * trademark line and leaves the invoices' payment-advice line off; a location
 * with no letterhead on file, and every challan issued before there was one,
 * prints plain -- as issued.
 */

import { describe, expect, it } from 'vitest'
import { renderChallanHtml, type ChallanSnapshot } from './challan-html'
import { challanIssuerName, letterheadOf, type LetterheadSource } from './letterhead'

const CHENNAI: LetterheadSource = {
  legalName: 'Acme Life Sciences (India) Private Limited',
  legalNote: 'A wholly owned subsidiary',
  addressLines: 'Door No. 116, Devaneri Village Road, Sholavaram Village',
  city: 'Chennai',
  state: 'Tamil Nadu',
  pincode: '600067',
  phone: '+91-44-30011242',
  salesEmail: 'sales.india@example.com',
  supportPhones: '1800-103-1224, 09873177477',
  website: 'www.example.com',
  cin: 'U00000XX2000PTC000001',
  gstin: '33ZZPCZ3594F1ZQ',
  drugLicence: '1755/TVR/20B, 1740/TVR/21B DT: 05/12/2014',
  certification: 'ISO 9001:2015 · TÜV Rheinland · ID 9000000004',
}

const SNAPSHOT: ChallanSnapshot = {
  challanNumber: 'DEMO/031/26',
  issuedAt: '2026-09-24T10:00:00Z',
  issuedBy: 'Jorja Dornan',
  direction: 'FORWARD',
  caseRef: 'CASE-2026-0021',
  legSequence: 1,
  supplyType: 'INTER_STATE',
  placeOfSupply: { state: 'Delhi', code: '07' },
  consigner: { name: 'Acme Life Sciences India Pvt Ltd', gstin: '33ZZPCZ3594F1ZQ', address: 'Chennai' },
  issuer: { name: 'Acme Life Sciences India Pvt Ltd', gstin: '33ZZPCZ3594F1ZQ', address: 'Chennai' },
  consignee: { name: 'AIIMS', gstin: null, address: 'Nielsen Nagar, New Delhi' },
  lines: [
    {
      lineNumber: 1,
      description: 'ELECTROPHORESIS KIT N363',
      catalogueNumber: '12003153',
      serialNumber: '624BR860787',
      hsnCode: '90275090',
      gstRate: '18',
      taxableValue: '189871',
      cgst: '0',
      sgst: '0',
      igst: '34176.78',
      lineTotal: '224047.78',
    },
  ],
  totals: { taxable: '189871', cgst: '0', sgst: '0', igst: '34176.78', inclTax: '224047.78' },
  remark: 'This is a Demo Item for Demonstration purpose. Not for sale',
}

describe('the letterhead, as data', () => {
  it('is what the Chennai letterhead says, its address on three lines', () => {
    const letterhead = letterheadOf(CHENNAI)
    expect(letterhead?.addressLines).toEqual([
      'Door No. 116, Devaneri Village Road, Sholavaram Village,',
      'Chennai-600067,',
      'Tamil Nadu, INDIA.',
    ])
    expect(letterhead).toMatchObject({ heading: 'Warehouse', cin: 'U00000XX2000PTC000001', gstin: '33ZZPCZ3594F1ZQ' })
  })

  it('is nothing for a location with no legal name on file', () => {
    expect(letterheadOf({ ...CHENNAI, legalName: null })).toBeNull()
    expect(letterheadOf({ ...CHENNAI, legalName: '  ' })).toBeNull()
    expect(letterheadOf(null)).toBeNull()
  })
})

describe('a challan on the letterhead', () => {
  const html = renderChallanHtml({ ...SNAPSHOT, letterhead: letterheadOf(CHENNAI) })

  it('opens on the lockup, the company and the warehouse, with every registration the letterhead prints', () => {
    expect(html).toContain('class="lh"')
    expect(html).toContain('aria-label="Acme"')
    expect(html).toContain('Acme<br>Laboratories (India) Private Limited')
    expect(html).toContain('(A wholly owned subsidiary)')
    for (const said of [
      'Warehouse :',
      'Door No. 116, Devaneri Village Road, Sholavaram Village,',
      'Chennai-600067,',
      'Tel.: +91-44-30011242',
      'E-mail : sales.india@example.com',
      'Tech Support : 1800-103-1224, 09873177477',
      'www.example.com',
      'CIN : U00000XX2000PTC000001',
      'GST No.: 33ZZPCZ3594F1ZQ',
      'Drug Lic.: 1755/TVR/20B, 1740/TVR/21B DT: 05/12/2014',
    ]) {
      expect(html).toContain(said)
    }
  })

  it('carries the certification mark as the letterhead’s own picture, and needs nothing from outside', () => {
    expect(html).toContain('src="data:image/png;base64,')
    expect(html).toContain('alt="ISO 9001:2015 · TÜV Rheinland · ID 9000000004"')
    expect(html).not.toMatch(/src="https?:/)
  })

  it('ends on the trademark line, and asks for no payment: a challan is not an invoice', () => {
    expect(html).toContain('ACME is a trademark in India.')
    expect(html).not.toContain('payment advice')
  })

  it('still prints the challan under it: the number, the parties and the goods', () => {
    expect(html).toContain('DEMO/031/26')
    expect(html).toContain('ELECTROPHORESIS KIT N363')
    expect(html.indexOf('class="lh"')).toBeLessThan(html.indexOf('Delivery Challan no.'))
  })
})

describe('a challan issued before the letterhead was data', () => {
  it('prints as it was issued, plain', () => {
    const html = renderChallanHtml(SNAPSHOT)
    expect(html).not.toContain('class="lh"')
    expect(html).not.toContain('trademark in India')
    expect(html).toContain('DEMO/031/26')
  })
})

/**
 * "Issuer of Delivery Challan" (25-Sep-2026): its own field, started as the letterhead's
 * company, so the issuer can part from the office's name, which prints as the consigner.
 */
describe('the issuer a challan names', () => {
  const office = { name: 'Acme Life Sciences India Pvt Ltd — Chennai demo room', legalName: CHENNAI.legalName }

  it('is the field Master data edits, whatever the office is called', () => {
    expect(challanIssuerName({ ...office, challanIssuerName: 'Acme Life Sciences (India) Pvt. Ltd.' })).toBe(
      'Acme Life Sciences (India) Pvt. Ltd.',
    )
  })

  it("falls back to the letterhead's company, then to the office's own name, as challans before it did", () => {
    expect(challanIssuerName({ ...office, challanIssuerName: '  ' })).toBe(CHENNAI.legalName)
    expect(challanIssuerName({ name: 'Acme Gurgaon office', legalName: null, challanIssuerName: null })).toBe(
      'Acme Gurgaon office',
    )
  })

  it('prints under the heading the challan has always used', () => {
    const html = renderChallanHtml({ ...SNAPSHOT, issuer: { ...SNAPSHOT.issuer, name: 'Acme Life Sciences (India) Private Limited' } })
    expect(html).toContain('Issuer of Delivery Challan')
    expect(html).toContain('Acme Life Sciences (India) Private Limited')
  })
})
