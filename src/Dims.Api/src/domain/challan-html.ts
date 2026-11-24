/**
 * The challan, printable, rendered from the stored snapshot and nothing else.
 *
 * The bytes of record are the JSON snapshot written when the number was drawn
 * (AP-7); this renders those bytes into paper. It deliberately takes the
 * parsed snapshot as its only input — no database, no master data — so a
 * two-year-old challan prints with the rates that stood that day, and a
 * cancelled one prints exactly as issued under a CANCELLED watermark.
 *
 * The layout is the one finance verified (master-data/carrier-forms): three
 * party blocks, a line table with quantity, rate, base, taxable, all four tax
 * pairs whether or not they are zero, the remark verbatim, and a strip of three
 * copy labels printed blank to be ticked by hand.
 *
 * Snapshots written before this layout carry fewer fields. They are not
 * rewritten — the bytes stay as issued and the manifest publishes their hash —
 * so `normaliseChallanSnapshot` fills what an old snapshot leaves out, from
 * facts that were true of every one of them: quantity was always 1, the
 * taxable value was written from the unit value, cess was always zero, and the
 * per-tax rates follow from the supply type and the GST rate.
 *
 * Pure (C-1): snapshot in, HTML document out. No scripts, no external assets;
 * the page prints from the browser and that print is the paper that travels
 * with the box until a PDF renderer lands behind RENDER_CHALLAN_PDF.
 */

import { inr } from './money'
import { sgstLabelFor } from './tax'
import { escapeHtml as esc } from './html'
import { LETTERHEAD_CSS, LETTERHEAD_FOOT, letterheadHtml, type Letterhead } from './letterhead'

export interface ChallanSnapshotParty {
  readonly name: string | null
  readonly gstin: string | null
  readonly address: string | null
  readonly contactName?: string | null
  readonly contactPhone?: string | null
}

export interface ChallanSnapshotLine {
  readonly lineNumber: number
  readonly description: string
  readonly catalogueNumber: string | null
  readonly serialNumber: string | null
  readonly hsnCode: string
  readonly gstRate: string | number
  readonly taxableValue: string
  readonly cgst: string
  readonly sgst: string
  readonly igst: string
  readonly lineTotal: string
  /** Present on snapshots written since the finance layout. Older ones: see the normaliser. */
  readonly quantity?: number
  readonly unitValue?: string
  readonly cgstRate?: string | number
  readonly sgstRate?: string | number
  readonly igstRate?: string | number
  readonly cessRate?: string | number
  readonly cess?: string
}

export interface ChallanSnapshot {
  readonly challanNumber: string
  readonly issuedAt: string
  readonly issuedBy: string
  readonly direction: string
  readonly caseRef: string
  readonly legSequence: number
  readonly supplyType: string
  readonly placeOfSupply: { readonly state: string; readonly code: string }
  readonly consigner: ChallanSnapshotParty
  readonly issuer: ChallanSnapshotParty
  readonly consignee: ChallanSnapshotParty
  readonly lines: readonly ChallanSnapshotLine[]
  readonly totals: {
    readonly taxable: string
    readonly cgst: string
    readonly sgst: string
    readonly igst: string
    readonly inclTax: string
    readonly cess?: string
  }
  readonly remark: string
  /**
   * The office letterhead it is drawn on, copied when the number was drawn.
   * Absent on a challan issued before the letterhead was data: it prints as
   * it was issued, plain.
   */
  readonly letterhead?: Letterhead | null
  /**
   * Set on a challan renumbered when its series was started at the paper's
   * number: the number it was first issued as, and when it changed.
   */
  readonly reissuedFrom?: { readonly number: string; readonly at: string; readonly by?: string } | null
}

export interface ChallanRenderOptions {
  /**
   * Kept for callers that still pass one. The copy strip prints all three
   * labels blank, to be ticked by hand, so this no longer chooses a heading.
   */
  readonly copyLabel?: string
  /** Set when the leg was cancelled; the document prints as issued, watermarked. */
  readonly cancelledAt?: string | null
}


const ONES = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]!
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`
}

function threeDigits(n: number): string {
  const hundred = Math.floor(n / 100)
  const rest = n % 100
  return [hundred ? `${ONES[hundred]} hundred` : '', twoDigits(rest)].filter(Boolean).join(' ')
}

/** Indian system: crore, lakh, thousand — the way the amount is read aloud. */
export function amountInWords(value: number): string {
  const n = Math.round(Math.abs(value))
  if (n === 0) return 'Rupees zero only'
  const crore = Math.floor(n / 10_000_000)
  const lakh = Math.floor((n % 10_000_000) / 100_000)
  const thousand = Math.floor((n % 100_000) / 1000)
  const rest = n % 1000
  const words = [
    crore ? `${twoDigits(crore)} crore` : '',
    lakh ? `${twoDigits(lakh)} lakh` : '',
    thousand ? `${twoDigits(thousand)} thousand` : '',
    rest ? threeDigits(rest) : '',
  ]
    .filter(Boolean)
    .join(' ')
  return `Rupees ${words} only`
}

/** A line with every column the layout prints, whatever the snapshot recorded. */
interface FullLine {
  readonly lineNumber: number
  readonly description: string
  readonly catalogueNumber: string | null
  readonly serialNumber: string | null
  readonly hsnCode: string
  readonly quantity: number
  readonly unitValue: number
  readonly baseValue: number
  readonly taxableValue: number
  readonly cgstRate: number
  readonly cgst: number
  readonly sgstRate: number
  readonly sgst: number
  readonly igstRate: number
  readonly igst: number
  readonly cessRate: number
  readonly cess: number
  readonly lineTotal: number
}

interface FullChallan {
  readonly snapshot: ChallanSnapshot
  readonly intra: boolean
  readonly lines: readonly FullLine[]
  readonly totals: {
    readonly taxable: number
    readonly cgst: number
    readonly sgst: number
    readonly igst: number
    readonly cess: number
    readonly inclTax: number
  }
}

const num = (v: string | number | null | undefined, fallback = 0): number => {
  if (v === null || v === undefined || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Fills what an older snapshot leaves out, from what was true of all of them.
 *
 * Not a guess: `stampChallan` has only ever written quantity 1, the taxable
 * value was written from the unit value, cess is unconditionally zero in
 * `computeLineTax`, and the per-tax rates are a function of the supply type
 * and the GST rate. Presence of a field decides — there is no version number to
 * branch on, and there are not two layouts to maintain.
 */
export function normaliseChallanSnapshot(snapshot: ChallanSnapshot): FullChallan {
  const intra = snapshot.supplyType === 'INTRA_STATE'
  const lines = snapshot.lines.map((l): FullLine => {
    const gstRate = num(l.gstRate)
    const quantity = l.quantity ?? 1
    const taxableValue = num(l.taxableValue)
    const unitValue = l.unitValue !== undefined ? num(l.unitValue) : taxableValue / quantity
    return {
      lineNumber: l.lineNumber,
      description: l.description,
      catalogueNumber: l.catalogueNumber,
      serialNumber: l.serialNumber,
      hsnCode: l.hsnCode,
      quantity,
      unitValue,
      baseValue: unitValue * quantity,
      taxableValue,
      cgstRate: l.cgstRate !== undefined ? num(l.cgstRate) : intra ? gstRate / 2 : 0,
      cgst: num(l.cgst),
      sgstRate: l.sgstRate !== undefined ? num(l.sgstRate) : intra ? gstRate / 2 : 0,
      sgst: num(l.sgst),
      igstRate: l.igstRate !== undefined ? num(l.igstRate) : intra ? 0 : gstRate,
      igst: num(l.igst),
      cessRate: num(l.cessRate),
      cess: num(l.cess),
      lineTotal: num(l.lineTotal),
    }
  })
  return {
    snapshot,
    intra,
    lines,
    totals: {
      taxable: num(snapshot.totals.taxable),
      cgst: num(snapshot.totals.cgst),
      sgst: num(snapshot.totals.sgst),
      igst: num(snapshot.totals.igst),
      cess: num(snapshot.totals.cess),
      inclTax: num(snapshot.totals.inclTax),
    },
  }
}

/** A rate as it prints: 18% or 9%, and a plain 0 when there is none — the sample prints zeros, not blanks. */
const pct = (rate: number): string => (rate ? `${esc(Number(rate.toFixed(2)))}%` : '0')

function partyBlock(title: string, party: ChallanSnapshotParty): string {
  return `<div class="party">
    <div class="party-title">${esc(title)}</div>
    <div class="party-name">${esc(party.name ?? '—')}</div>
    ${party.address ? `<div class="party-line">${esc(party.address)}</div>` : ''}
    <div class="party-line">GSTIN: <span class="mono">${esc(party.gstin ?? 'URP')}</span></div>
    ${party.contactName ? `<div class="party-line">Contact: ${esc(party.contactName)}</div>` : ''}
    ${party.contactPhone ? `<div class="party-line">Mobile: <span class="mono">${esc(party.contactPhone)}</span></div>` : ''}
  </div>`
}

const dateWords = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-')

const COPY_LABELS = ['Original Copy (For Consignee)', 'Duplicate Copy (For Transporter)', 'Triplicate Copy (For Consignor)']

export function renderChallanHtml(raw: ChallanSnapshot, options: ChallanRenderOptions = {}): string {
  const { snapshot, intra, lines, totals } = normaliseChallanSnapshot(raw)
  const cancelled = options.cancelledAt ?? null
  const sgstLabel = sgstLabelFor(snapshot.placeOfSupply.code)

  const rows = lines
    .map(
      (l) => `<tr>
      <td class="num">${l.lineNumber}</td>
      <td class="mono">${esc(l.catalogueNumber ?? '—')}</td>
      <td>${esc(l.description)}</td>
      <td class="mono">${esc(l.serialNumber ?? '—')}</td>
      <td class="mono">${esc(l.hsnCode)}</td>
      <td class="num">${l.quantity}</td>
      <td class="num mono">${inr(l.unitValue)}</td>
      <td class="num mono">${inr(l.baseValue)}</td>
      <td class="num mono">${inr(l.taxableValue)}</td>
      <td class="num">${pct(l.cgstRate)}</td><td class="num mono">${inr(l.cgst)}</td>
      <td class="num">${pct(l.sgstRate)}</td><td class="num mono">${inr(l.sgst)}</td>
      <td class="num">${pct(l.igstRate)}</td><td class="num mono">${inr(l.igst)}</td>
      <td class="num">${pct(l.cessRate)}</td><td class="num mono">${inr(l.cess)}</td>
      <td class="num mono total">${inr(l.lineTotal)}</td>
    </tr>`,
    )
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Delivery challan ${esc(snapshot.challanNumber)}</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  @page { size: A4 landscape; margin: 12mm; }
  body { font: 11.5px/1.45 'Segoe UI', Arial, sans-serif; color: #16211c; background: #fff; padding: 24px; }
  .sheet { max-width: 1120px; margin: 0 auto; position: relative; }
  .mono { font-family: Consolas, 'Courier New', monospace; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #16211c; padding-bottom: 10px; gap: 20px; }
  h1 { font-size: 16px; letter-spacing: .1em; text-transform: uppercase; }
  .ident { text-align: right; }
  .ident div { font-size: 12.5px; }
  .ident b { display: inline-block; min-width: 150px; text-align: left; font-size: 9.5px; letter-spacing: .08em; text-transform: uppercase; color: #5b6a63; font-weight: 600; }
  .ident span { font-size: 13px; font-weight: 700; }
  .copies { display: flex; gap: 18px; margin: 8px 0 0; font-size: 10px; color: #3c4a43; }
  .copies span::before { content: ''; display: inline-block; width: 10px; height: 10px; border: 1px solid #16211c; margin-right: 5px; vertical-align: -1px; }
  .meta { display: flex; gap: 26px; margin: 10px 0 12px; flex-wrap: wrap; }
  .meta div b { display: block; font-size: 9.5px; letter-spacing: .08em; text-transform: uppercase; color: #5b6a63; font-weight: 600; }
  .meta div span { font-size: 12.5px; font-weight: 700; }
  .parties { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-bottom: 12px; }
  .party { border: 1px solid #c8d2cc; padding: 8px 10px; }
  .party-title { font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: #5b6a63; margin-bottom: 4px; }
  .party-name { font-weight: 700; }
  .party-line { font-size: 10.5px; color: #3c4a43; margin-top: 2px; }
  /* Every cell ruled (27-Sep-2026, Jorja: "add table borders"), the way the paper book's grid is. */
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; border: 1px solid #16211c; }
  th { font-size: 8.5px; letter-spacing: .05em; text-transform: uppercase; text-align: left; color: #5b6a63; background: #f3f6f4; border: 1px solid #b7c2bb; padding: 4px 5px; vertical-align: bottom; }
  thead tr:last-child th { border-bottom: 1.5px solid #16211c; }
  th.group { text-align: center; }
  td { padding: 6px 5px; border: 1px solid #c8d2cc; vertical-align: top; font-size: 11px; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  td.total { font-weight: 700; }
  .totals { display: flex; justify-content: flex-end; gap: 22px; font-size: 12px; padding: 4px 5px 10px; flex-wrap: wrap; }
  .totals .grand { font-weight: 700; font-size: 14px; }
  .words { font-size: 11.5px; padding: 0 5px 12px; }
  .words b { font-weight: 600; }
  .remark { font-size: 10.5px; color: #3c4a43; border: 1px solid #c8d2cc; padding: 8px 10px; margin-bottom: 22px; }
  .sign { display: flex; justify-content: space-between; margin-top: 30px; }
  .sign div { width: 260px; border-top: 1px solid #16211c; padding-top: 5px; font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: #5b6a63; }
  .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
  .watermark span { font-size: 92px; font-weight: 800; letter-spacing: .12em; color: rgba(178, 44, 44, .16); transform: rotate(-24deg); border: 6px solid rgba(178, 44, 44, .16); padding: 6px 30px; }
  .cancel-note { color: #b22c2c; font-weight: 700; font-size: 11px; margin: 6px 0 0; }
  .reissue-note { color: #3c4a43; font-size: 11px; margin: 6px 0 0; }
  @media print { body { padding: 0; } .sheet { max-width: none; } }
${snapshot.letterhead ? LETTERHEAD_CSS : ''}
</style>
</head>
<body>
<div class="sheet">
  ${cancelled ? '<div class="watermark"><span>CANCELLED</span></div>' : ''}
  ${snapshot.letterhead ? letterheadHtml(snapshot.letterhead) : ''}
  <header>
    <div>
      <h1>Delivery Challan</h1>
      <div class="copies">${COPY_LABELS.map((c) => `<span>${esc(c)}</span>`).join('')}</div>
    </div>
    <div class="ident">
      <div><b>Delivery Challan no.</b> <span class="mono">${esc(snapshot.challanNumber)}</span></div>
      <div><b>Delivery Challan date</b> <span>${esc(dateWords(snapshot.issuedAt))}</span></div>
    </div>
  </header>
  ${cancelled ? `<p class="cancel-note">Cancelled on ${esc(dateWords(cancelled))}. The number stays allocated; this document is preserved as issued.</p>` : ''}
  ${snapshot.reissuedFrom ? `<p class="reissue-note">Renumbered on ${esc(dateWords(snapshot.reissuedFrom.at))}; first issued as <span class="mono">${esc(snapshot.reissuedFrom.number)}</span>.</p>` : ''}
  <div class="parties">
    ${partyBlock('Consigner Details', snapshot.consigner)}
    ${partyBlock('Issuer of Delivery Challan', snapshot.issuer)}
    ${partyBlock('Consignee Details', snapshot.consignee)}
  </div>
  <div class="meta">
    <div><b>Place of supply</b><span>${esc(snapshot.placeOfSupply.state)} (${esc(snapshot.placeOfSupply.code)})</span></div>
    <div><b>Supply</b><span>${intra ? 'Intra-state' : 'Inter-state'}</span></div>
  </div>
  <table>
    <thead>
      <tr>
        <th class="num" rowspan="2">S. No.</th><th rowspan="2">Cat No.</th><th rowspan="2">Description of Goods</th>
        <th rowspan="2">Serial/Lot No.</th><th rowspan="2">HSN of Goods</th><th class="num" rowspan="2">Qty</th>
        <th class="num" rowspan="2">Rate/ Price</th><th class="num" rowspan="2">Total Amount (base price)</th>
        <th class="num" rowspan="2">Taxable Amount</th>
        <th class="group" colspan="2">Central Tax/ CGST</th>
        <th class="group" colspan="2">State Tax or SGST/ Union Territory Tax or UTGST</th>
        <th class="group" colspan="2">Integrated Tax/ IGST</th>
        <th class="group" colspan="2">Cess</th>
        <th class="num" rowspan="2">Total Amount (incl. tax)</th>
      </tr>
      <tr>
        <th class="num">Rate</th><th class="num">Amount</th>
        <th class="num">Rate</th><th class="num">Amount</th>
        <th class="num">Rate</th><th class="num">Amount</th>
        <th class="num">Rate</th><th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>
  <div class="totals">
    <span>Taxable ${inr(totals.taxable)}</span>
    <span>CGST ${inr(totals.cgst)}</span>
    <span>${esc(sgstLabel)} ${inr(totals.sgst)}</span>
    <span>IGST ${inr(totals.igst)}</span>
    <span>Cess ${inr(totals.cess)}</span>
    <span class="grand">Grand Total ${inr(totals.inclTax)}</span>
  </div>
  <div class="words"><b>Total value (in words):</b> ${esc(amountInWords(totals.inclTax))}</div>
  <div class="remark">Remarks — ${esc(snapshot.remark)}</div>
  <div class="sign">
    <div>Received by (name, date)</div>
    <div>Signature of supplier / authorised representative</div>
  </div>
  ${snapshot.letterhead ? LETTERHEAD_FOOT : ''}
</div>
</body>
</html>`
}
