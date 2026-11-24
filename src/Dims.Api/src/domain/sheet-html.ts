/**
 * The movement's working papers, printable: the carrier pickup request and
 * the e-way bill request sheet.
 *
 * Both render from a JSON snapshot stored when the sheet was drawn — facts as
 * they stood, no re-derivation — into pages that print from the browser and
 * carry no scripts and no external assets. These are working papers, not
 * statutory documents: the pickup request is what Sales Admin sends to Blue
 * Dart to be given a booking token; the EWB sheet is what somebody types into
 * the portal, and the number the portal returns goes back into DIMS.
 *
 * The pickup request is laid out the way Blue Dart's own form is, which is a
 * portrait list of labels down the left and values beside them — the account
 * code, the client, who to ask for at the pickup and their mobile, the pickup
 * address, air or road, boxes and weight, the delivery address, and who to ask
 * for there.
 *
 * It was a ten-column landscape table, because the transcription in
 * `master-data/carrier-forms/README.md` listed the labels in a row and read as
 * a header. The workbook itself is now in that folder
 * (`bluedart-pickup-request_v1_22-Sep-2026.xlsx`) and it is fifteen rows of two
 * columns. A form that does not look like the form gets queried by the person
 * receiving it, which is the one thing a pickup request cannot afford.
 *
 * Pure (C-1): snapshot in, HTML out.
 */

import { inr } from './money'
import { escapeHtml as esc } from './html'


function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 12.5px/1.5 'Segoe UI', Arial, sans-serif; color: #16211C; background: #fff; padding: 28px; }
  .sheet { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 15px; letter-spacing: .07em; text-transform: uppercase; border-bottom: 2px solid #16211C; padding-bottom: 8px; margin-bottom: 14px; }
  .mono { font-family: Consolas, 'Courier New', monospace; }
  dl { display: grid; grid-template-columns: 170px 1fr; gap: 5px 16px; margin-bottom: 16px; }
  dl.form { grid-template-columns: 210px 1fr; gap: 0; border: 1px solid #C8D2CC; border-bottom: 0; margin-bottom: 18px; }
  dl.form dt, dl.form dd { border-bottom: 1px solid #C8D2CC; padding: 9px 11px; }
  dl.form dt { border-right: 1px solid #C8D2CC; background: #F3F6F4; padding-top: 11px; }
  dl.form dd { min-height: 38px; }
  dt { color: #5B6A63; font-size: 10.5px; text-transform: uppercase; letter-spacing: .07em; padding-top: 2px; }
  dd { font-weight: 600; }
  .block { border: 1px solid #C8D2CC; padding: 10px 12px; margin-bottom: 10px; }
  .block h2 { font-size: 10.5px; text-transform: uppercase; letter-spacing: .09em; color: #5B6A63; margin-bottom: 5px; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; }
  th { font-size: 9.5px; text-transform: uppercase; letter-spacing: .06em; text-align: left; color: #5B6A63; border: 1px solid #C8D2CC; padding: 6px; vertical-align: bottom; background: #F3F6F4; }
  td { padding: 8px 6px; border: 1px solid #C8D2CC; vertical-align: top; font-size: 11.5px; }
  .num { text-align: right; white-space: nowrap; }
  .fill { border-bottom: 1px solid #16211C; display: inline-block; min-width: 240px; }
  .note { font-size: 11px; color: #5B6A63; margin-top: 14px; line-height: 1.55; }
  .ref { display: flex; gap: 22px; font-size: 11.5px; color: #3C4A43; margin-bottom: 6px; flex-wrap: wrap; }
  .ref b { color: #16211C; }
  @media print { body { padding: 0; } }
</style>
</head>
<body><div class="sheet">${body}</div></body>
</html>`
}

export interface PickupParty {
  readonly name: string | null
  readonly address: string | null
  readonly contactName?: string | null
  readonly contactPhone?: string | null
  readonly contactEmail?: string | null
}

export interface PickupSheet {
  readonly challanNumber: string
  readonly caseRef: string
  readonly raisedAt: string
  /** Acme's account with the carrier — the "Code" column, printed as given. */
  readonly carrierClientCode: string | null
  /** The "Client" column: who the carrier bills. */
  readonly clientName?: string | null
  readonly carrierName?: string | null
  readonly instrument: string
  readonly serialNumber: string | null
  readonly pickup: PickupParty
  readonly deliver: PickupParty
  readonly boxes: number | null
  readonly approxWeightKg: string | null
  /** AIR or ROAD, as Blue Dart asks it. Null when nobody has said. */
  readonly mode?: 'AIR' | 'ROAD' | null
  readonly declaredValue: string
}

const address = (p: PickupParty): string => [p.name, p.address].filter(Boolean).map((v) => esc(v)).join('<br>')

export function renderPickupSheetHtml(sheet: PickupSheet): string {
  const mode = sheet.mode === 'AIR' ? 'By Air' : sheet.mode === 'ROAD' ? 'By Road' : ''
  const load = [
    sheet.boxes !== null ? `Boxes: ${sheet.boxes}` : '',
    sheet.approxWeightKg ? `Weight – ${esc(sheet.approxWeightKg)} KG` : '',
  ]
    .filter(Boolean)
    .join(' ')

  /*
   * A blank line rather than nothing, for anything DIMS does not hold.
   *
   * This form is filled in by hand where DIMS cannot fill it, and a row that
   * disappears when its value is missing is a row nobody notices is missing.
   */
  const row = (label: string, value: string): string =>
    `<dt>${esc(label)}</dt><dd>${value || '<span class="fill">&nbsp;</span>'}</dd>`

  return shell(
    `Pickup request ${sheet.challanNumber}`,
    `
  <h1>Pickup request${sheet.carrierName ? ` — ${esc(sheet.carrierName)}` : ''}</h1>
  <div class="ref">
    <span>Against delivery challan <b class="mono">${esc(sheet.challanNumber)}</b></span>
    <span>Consignment <b>${esc(sheet.instrument)}${sheet.serialNumber ? ` (${esc(sheet.serialNumber)})` : ''}</b></span>
    <span>Declared value <b>${inr(Number(sheet.declaredValue))}</b></span>
  </div>
  <dl class="form">
    ${row('Code', sheet.carrierClientCode ? `<span class="mono">${esc(sheet.carrierClientCode)}</span>` : '')}
    ${row('Client', esc(sheet.clientName ?? ''))}
    ${row('Contact person', esc(sheet.pickup.contactName ?? ''))}
    ${row('Contact Mobile Number', sheet.pickup.contactPhone ? `<span class="mono">${esc(sheet.pickup.contactPhone)}</span>` : '')}
    ${row('Pick Up address', address(sheet.pickup))}
    ${row('Mode of dispatch (Air or Road)', esc(mode))}
    ${row('Number, Approx. weight', esc(load))}
    ${row('Delivery address', address(sheet.deliver))}
    ${row('Contact person', esc(sheet.deliver.contactName ?? ''))}
    ${row('Contact Mobile Number', sheet.deliver.contactPhone ? `<span class="mono">${esc(sheet.deliver.contactPhone)}</span>` : '')}
  </dl>
  <dl>
    <dt>Booking token</dt><dd><span class="fill">&nbsp;</span></dd>
    <dt>Pickup date</dt><dd><span class="fill">&nbsp;</span></dd>
  </dl>
  <p class="note">Send this to the carrier. They return a booking token — record it in DIMS, then send the docket.
  The waybill number comes on the slip the pickup person hands over and is recorded at dispatch.</p>`,
  )
}

export interface EwbSheet {
  readonly challanNumber: string
  readonly challanDate: string
  readonly caseRef: string
  readonly supplyType: string
  readonly fromGstin: string | null
  readonly fromName: string
  readonly toGstin: string | null
  readonly toName: string
  readonly placeOfSupply: { state: string; code: string }
  readonly lines: readonly { description: string; hsnCode: string; quantity: number; taxableValue: string }[]
  readonly totalTaxable: string
  readonly totalInclTax: string
}

export function renderEwbSheetHtml(sheet: EwbSheet): string {
  return shell(`E-way bill request ${sheet.challanNumber}`, `
  <h1>E-way bill request</h1>
  <dl>
    <dt>Document</dt><dd class="mono">${esc(sheet.challanNumber)} · Delivery Challan</dd>
    <dt>Document date</dt><dd>${esc(sheet.challanDate.slice(0, 10))}</dd>
    <dt>Case</dt><dd class="mono">${esc(sheet.caseRef)}</dd>
    <dt>Supply type</dt><dd>${esc(sheet.supplyType)}</dd>
    <dt>From</dt><dd>${esc(sheet.fromName)}${sheet.fromGstin ? ` · <span class="mono">${esc(sheet.fromGstin)}</span>` : ''}</dd>
    <dt>To</dt><dd>${esc(sheet.toName)}${sheet.toGstin ? ` · <span class="mono">${esc(sheet.toGstin)}</span>` : ' · unregistered'}</dd>
    <dt>Place of supply</dt><dd>${esc(sheet.placeOfSupply.state)} (${esc(sheet.placeOfSupply.code)})</dd>
  </dl>
  <table>
    <thead><tr><th>Description</th><th>HSN</th><th class="num">Qty</th><th class="num">Taxable value</th></tr></thead>
    <tbody>
      ${sheet.lines
        .map(
          (l) => `<tr><td>${esc(l.description)}</td><td class="mono">${esc(l.hsnCode)}</td><td class="num">${l.quantity}</td><td class="num mono">${inr(Number(l.taxableValue))}</td></tr>`,
        )
        .join('\n')}
    </tbody>
  </table>
  <dl>
    <dt>Total taxable</dt><dd>${inr(Number(sheet.totalTaxable))}</dd>
    <dt>Total incl. tax</dt><dd>${inr(Number(sheet.totalInclTax))}</dd>
    <dt>E-way bill no.</dt><dd><span class="fill">&nbsp;</span></dd>
  </dl>
  <p class="note">Generate the e-way bill on the portal from these facts and record the number in DIMS.
  Dispatch stays blocked until it is recorded — the movement is over the threshold.</p>`)
}
