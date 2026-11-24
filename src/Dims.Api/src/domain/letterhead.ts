/**
 * The Chennai office letterhead, as data, and as the head of a delivery challan.
 *
 * Jorja, 24-Sep-2026: "the Delivery Challans should come from the Acme
 * letterhead". The letterhead the business sent
 * (`master-data/letterhead/Chennai_Office_Letterhead_v1_2026-09-24.docx`) is
 * two pictures and no text: a header -- the lockup, the company, the
 * warehouse's address, telephone, mail, tech support, website, CIN, GSTIN and
 * drug licences, the TÜV mark -- over a green rule, and a footer. So what it
 * says is kept as data, on the origin location where Master data edits the
 * rest of the issuer block, and a challan draws it: copied into the snapshot
 * the moment the number is drawn, so a challan prints the letterhead that
 * stood the day it was issued, the same rule its rates follow.
 *
 * Left off, on purpose: the footer's "Please share payment advice at
 * India_Ar@example.com". A delivery challan moves a demo unit and asks for no
 * payment; the line belongs to the invoices that share the letterhead. The
 * trademark line under it is kept.
 *
 * Pure (C-1): a location in, a letterhead out; a letterhead in, HTML out.
 */

import { escapeHtml as esc } from './html'
import { CERTIFICATION_MARK } from './letterhead-mark'

/** What the letterhead says, as a challan's snapshot keeps it. */
export interface Letterhead {
  readonly legalName: string
  /** "A wholly owned subsidiary", under the name. */
  readonly legalNote: string | null
  /** What the address is: "Warehouse". */
  readonly heading: string
  readonly addressLines: readonly string[]
  readonly phone: string | null
  readonly email: string | null
  readonly support: string | null
  readonly website: string | null
  readonly cin: string | null
  readonly gstin: string | null
  readonly drugLicence: string | null
  /** Said beside the mark, for anybody reading it as text. */
  readonly certification: string | null
}

/** The fields of a location a letterhead is drawn from. */
export interface LetterheadSource {
  readonly legalName: string | null
  readonly legalNote: string | null
  readonly addressLines: string
  readonly city: string
  readonly state: string
  readonly pincode: string | null
  readonly phone: string | null
  readonly salesEmail: string | null
  readonly supportPhones: string | null
  readonly website: string | null
  readonly cin: string | null
  readonly gstin: string | null
  readonly drugLicence: string | null
  readonly certification: string | null
}

/**
 * The letterhead a location prints, or null where it has none: a location
 * with no legal name on file draws the plain challan, as it always did.
 */
export function letterheadOf(location: LetterheadSource | null | undefined): Letterhead | null {
  if (!location?.legalName?.trim()) return null
  const street = location.addressLines.trim().replace(/,\s*$/, '')
  return {
    legalName: location.legalName.trim(),
    legalNote: location.legalNote?.trim() || null,
    heading: 'Warehouse',
    addressLines: [
      `${street},`,
      `${location.city}${location.pincode ? `-${location.pincode}` : ''},`,
      `${location.state}, INDIA.`,
    ],
    phone: location.phone?.trim() || null,
    email: location.salesEmail?.trim() || null,
    support: location.supportPhones?.trim() || null,
    website: location.website?.trim() || null,
    cin: location.cin?.trim() || null,
    gstin: location.gstin?.trim() || null,
    drugLicence: location.drugLicence?.trim() || null,
    certification: location.certification?.trim() || null,
  }
}

/**
 * The name printed under "Issuer of Delivery Challan".
 *
 * Its own field since 25-Sep-2026 ("include another master data detail, Challan Issuer"),
 * started as the letterhead's company and edited beside it, so the issuer can part from the
 * office's name -- which prints as the consigner -- and from the letterhead. A location with
 * neither still prints its own name there, as every challan before the field did.
 */
export function challanIssuerName(location: {
  readonly name: string
  readonly legalName?: string | null
  readonly challanIssuerName?: string | null
}): string {
  return location.challanIssuerName?.trim() || location.legalName?.trim() || location.name
}

/**
 * The lockup's two shapes as SVG path data -- the green pill and the white
 * wordmark -- so the HTML letterhead and the PDF (`challan-pdf.ts`) draw the
 * same picture from the same numbers. The viewBox is 391.28 by 103.4.
 */
export const LOCKUP_PATHS = {
  pill: 'M52 0H339C368 0 391 23 391 52S368 103 339 103H52C23 103 0 80 0 52S23 0 52 0Z',
  word: 'M70 28H321A7 7 0 0 1 321 42H70A7 7 0 0 1 70 28ZM70 45H321A7 7 0 0 1 321 59H70A7 7 0 0 1 70 45ZM70 62H321A7 7 0 0 1 321 76H70A7 7 0 0 1 70 62Z',
} as const

/** The Acme lockup: the green pill and its white wordmark, as the letterhead prints it. */
export const ACME_LOCKUP = `<svg class="lh-lockup" viewBox="0 0 391.28 103.4" role="img" aria-label="Acme" xmlns="http://www.w3.org/2000/svg">
<path fill="#0E9F8E" d="${LOCKUP_PATHS.pill}"/>
<path fill="#FFFFFF" d="${LOCKUP_PATHS.word}"/>
</svg>`

/** The styles the letterhead's blocks need, for the challan's own stylesheet. */
export const LETTERHEAD_CSS = `
  .lh { display: grid; grid-template-columns: 170px minmax(0, 1fr) minmax(0, 1.25fr) auto; gap: 18px; align-items: start; }
  .lh-lockup { width: 160px; height: auto; display: block; }
  .lh-name { font: italic 700 13px/1.35 Arial, Helvetica, sans-serif; color: #231F20; padding-top: 6px; }
  .lh-name i { display: block; font-weight: 400; font-size: 10.5px; margin-top: 3px; }
  .lh-addr { font: italic 10.5px/1.45 Arial, Helvetica, sans-serif; color: #231F20; }
  .lh-mark img { display: block; width: 170px; height: auto; }
  .lh-rule { height: 0; border-top: 2px solid #0E9F8E; margin: 8px 0 12px; }
  .lh-foot { margin-top: 18px; font: 10px/1.4 Arial, Helvetica, sans-serif; color: #231F20; }
  /* In a narrow viewer the address takes the whole second row rather than a sliver of the first. */
  @media (max-width: 900px) {
    .lh { grid-template-columns: 150px minmax(0, 1fr) auto; }
    .lh-addr { grid-column: 2 / 4; grid-row: 2; }
  }
`

/** The letterhead's head, as HTML: the lockup, the company, the warehouse and its registrations, the mark. */
export function letterheadHtml(letterhead: Letterhead): string {
  const line = (label: string, value: string | null) => (value ? `<div>${esc(label)}${esc(value)}</div>` : '')
  return `<div class="lh">
    <div>${ACME_LOCKUP}</div>
    <div class="lh-name">${nameLines(letterhead.legalName)}${
      letterhead.legalNote ? `<i>(${esc(letterhead.legalNote)})</i>` : ''
    }</div>
    <div class="lh-addr">
      <div>${esc(letterhead.heading)} :</div>
      ${letterhead.addressLines.map((one) => `<div>${esc(one)}</div>`).join('')}
      ${line('Tel.: ', letterhead.phone)}
      ${line('E-mail : ', letterhead.email)}
      ${line('Tech Support : ', letterhead.support)}
      ${letterhead.website ? `<div>${esc(letterhead.website)}</div>` : ''}
      ${line('CIN : ', letterhead.cin)}
      ${line('GST No.: ', letterhead.gstin)}
      ${line('Drug Lic.: ', letterhead.drugLicence)}
    </div>
    <div class="lh-mark"><img src="${CERTIFICATION_MARK}" alt="${esc(letterhead.certification ?? 'ISO 9001:2015 certified')}"></div>
  </div>
  <div class="lh-rule"></div>`
}

/** "Acme" on a line of its own, and the rest of the name under it, as the letterhead sets it. */
function nameLines(name: string): string {
  const match = /^(Acme)\s+(.+)$/.exec(name)
  return match ? `${esc(match[1] ?? '')}<br>${esc(match[2] ?? '')}` : esc(name)
}

/** The letterhead's foot. The payment-advice line is an invoice's, and is left off. */
export const LETTERHEAD_FOOT = '<footer class="lh-foot">ACME is a trademark in India.</footer>'
