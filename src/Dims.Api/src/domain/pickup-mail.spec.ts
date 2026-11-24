import { describe, expect, it } from 'vitest'
import { composePickupMail, pickupRows } from './pickup-mail'
import { renderPickupSheetHtml, type PickupSheet } from './sheet-html'

const sheet = (over: Partial<PickupSheet> = {}): PickupSheet => ({
  challanNumber: 'DEMO/005/26',
  caseRef: 'CASE-2026-0005',
  raisedAt: '2026-09-23T09:00:00Z',
  carrierClientCode: 'BD-4402',
  clientName: 'Acme Life Sciences (India) Pvt Ltd',
  carrierName: 'Blue Dart',
  instrument: 'GEL DOCUMENTATION UNIT E395',
  serialNumber: '728BR77990',
  pickup: {
    name: 'Chennai demo room',
    address: 'Plot 12, Guindy\nChennai 600032',
    contactName: 'Murugan',
    contactPhone: '9876543210',
  },
  deliver: { name: 'MERIDIAN PATHOLOGY LAB LTD', address: 'Okhla, New Delhi 110020', contactName: 'Katie Gorman' },
  boxes: 2,
  approxWeightKg: '34',
  mode: 'AIR',
  declaredValue: '189871.00',
  ...over,
})

describe('the pickup request as a mail', () => {
  it('names the challan and the unit in the subject', () => {
    expect(composePickupMail(sheet(), 'Jorja Dornan').subject).toBe(
      'Pickup request — DEMO/005/26 — GEL DOCUMENTATION UNIT E395 (728BR77990)',
    )
  })

  it('carries every row of the form, in the form’s order, as text', () => {
    const { body } = composePickupMail(sheet(), 'Jorja Dornan')
    expect(body).toContain('Please book a pickup with Blue Dart for the consignment below, against delivery challan DEMO/005/26.')
    expect(body).toContain('Pick Up address: Chennai demo room, Plot 12, Guindy, Chennai 600032')
    expect(body).toContain('Mode of dispatch (Air or Road): By Air')
    expect(body).toContain('Number, Approx. weight: Boxes: 2 Weight – 34 KG')
    expect(body).toContain('Declared value ₹1,89,871.')
    expect(body.trimEnd().endsWith('Jorja Dornan\nAcme DIMS')).toBe(true)
  })

  /*
   * The printable and the mail are two drawings of one form, and a row added
   * to one and not the other is a form the carrier queries.
   */
  it('has the printable’s rows, in the printable’s order', () => {
    const printable = renderPickupSheetHtml(sheet())
    const form = /<dl class="form">([\s\S]*?)<\/dl>/.exec(printable)?.[1] ?? ''
    const printed = [...form.matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1])
    expect(pickupRows(sheet()).map((row) => row.label)).toEqual(printed)
  })

  it('keeps a row it cannot fill, empty, so it can be filled by hand', () => {
    const empty = sheet({ carrierClientCode: null, mode: null })
    const { body, html } = composePickupMail(empty, 'Jorja Dornan')
    expect(body).toContain('Code: \n')
    expect(body).toContain('Mode of dispatch (Air or Road): \n')
    expect(html).toContain('>&nbsp;</td>')
  })

  it('escapes whatever somebody typed into the addresses', () => {
    const { html } = composePickupMail(
      sheet({ deliver: { name: 'A & B <script>alert(1)</script>', address: '"Quoted" lane' } }),
      'Jorja Dornan',
    )
    expect(html).not.toContain('<script')
    expect(html).toContain('A &amp; B &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&quot;Quoted&quot; lane')
  })

  it('draws a table Outlook keeps: inline styles, literal colours, no classes', () => {
    const { html } = composePickupMail(sheet(), 'Jorja Dornan')
    expect(html).toContain('<table role="presentation"')
    expect(html).toContain('bgcolor="#F3F6F4"')
    expect(html).not.toMatch(/class=|var\(--/)
    expect(html).toContain('<b>DEMO/005/26</b>')
  })
})
