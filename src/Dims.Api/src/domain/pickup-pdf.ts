/**
 * The carrier pickup request as a PDF, from the snapshot the HTML sheet reads.
 *
 * Blue Dart's own form is a portrait list of labels down the left with the
 * values beside them, and this draws exactly that: fifteen rows of two boxed
 * columns, a blank line where DIMS holds nothing so a hand can fill it, then
 * the booking token and pickup date to be written in when the carrier answers.
 * It is the paper that leaves DIMS by mail, which is why it has to be one a
 * carrier can open.
 *
 * Pure (C-1): snapshot in, bytes out.
 */

import { inr } from './money'
import {
  box,
  contentWidth,
  drawRow,
  finishPdf,
  FILL_SOFT,
  heightOf,
  INK,
  INK_SOFT,
  LINE,
  MUTED,
  openPdf,
  rule,
  write,
  type Column,
  type PdfDoc,
} from './pdf'
import type { PickupParty, PickupSheet } from './sheet-html'

const MARGIN = 40
const LABEL_WIDTH = 170

const party = (p: PickupParty): string => [p.name, p.address].filter(Boolean).join('\n')

/** A label beside its value; a blank value prints as a line to write on. */
function formRow(doc: PdfDoc, x: number, y: number, width: number, label: string, value: string): number {
  const columns: Column[] = [{ width: LABEL_WIDTH }, { width: width - LABEL_WIDTH }]
  const height = drawRow(
    doc,
    x,
    y,
    columns,
    [
      { text: label.toUpperCase(), fill: FILL_SOFT, style: { font: 'Sans-Bold', size: 7, color: MUTED, characterSpacing: 0.6 } },
      { text: value, style: { font: 'Sans-Bold', size: 9, color: INK, lineGap: 1 } },
    ],
    { padX: 10, padY: 8, border: LINE, minHeight: 30 },
  )
  if (!value) rule(doc, x + LABEL_WIDTH + 10, y + height - 9, Math.min(240, width - LABEL_WIDTH - 20), 0.6, INK)
  return height
}

export async function renderPickupSheetPdf(sheet: PickupSheet): Promise<Buffer> {
  const doc = openPdf({
    layout: 'portrait',
    margin: MARGIN,
    title: `Pickup request ${sheet.challanNumber}`,
    subject: sheet.caseRef,
  })
  const x = doc.page.margins.left
  const width = contentWidth(doc)
  let y = doc.page.margins.top

  const mode = sheet.mode === 'AIR' ? 'By Air' : sheet.mode === 'ROAD' ? 'By Road' : ''
  const load = [
    sheet.boxes !== null ? `Boxes: ${sheet.boxes}` : '',
    sheet.approxWeightKg ? `Weight – ${sheet.approxWeightKg} KG` : '',
  ]
    .filter(Boolean)
    .join('   ')

  y += write(doc, `PICKUP REQUEST${sheet.carrierName ? ` — ${sheet.carrierName.toUpperCase()}` : ''}`, x, y, width, {
    font: 'Sans-Bold',
    size: 12,
    color: INK,
    characterSpacing: 1.2,
  })
  y += 6
  rule(doc, x, y, width, 1.4, INK)
  y += 10

  const consignment = `${sheet.instrument}${sheet.serialNumber ? ` (${sheet.serialNumber})` : ''}`
  const reference = [
    `Against delivery challan ${sheet.challanNumber}`,
    `Consignment ${consignment}`,
    `Declared value ${inr(Number(sheet.declaredValue))}`,
  ].join('   ·   ')
  y += write(doc, reference, x, y, width, { font: 'Sans', size: 8.5, color: INK_SOFT, lineGap: 2 }) + 12

  const rows: [string, string][] = [
    ['Code', sheet.carrierClientCode ?? ''],
    ['Client', sheet.clientName ?? ''],
    ['Contact person', sheet.pickup.contactName ?? ''],
    ['Contact Mobile Number', sheet.pickup.contactPhone ?? ''],
    ['Pick Up address', party(sheet.pickup)],
    ['Mode of dispatch (Air or Road)', mode],
    ['Number, Approx. weight', load],
    ['Delivery address', party(sheet.deliver)],
    ['Contact person', sheet.deliver.contactName ?? ''],
    ['Contact Mobile Number', sheet.deliver.contactPhone ?? ''],
  ]
  for (const [label, value] of rows) y += formRow(doc, x, y, width, label, value)
  y += 16

  for (const label of ['Booking token', 'Pickup date']) {
    write(doc, label.toUpperCase(), x, y, LABEL_WIDTH, { font: 'Sans-Bold', size: 7, color: MUTED, characterSpacing: 0.6 })
    rule(doc, x + LABEL_WIDTH, y + 9, 240, 0.6, INK)
    y += 22
  }
  y += 6

  const note =
    'Send this to the carrier. They return a booking token — record it in DIMS, then send the docket. ' +
    'The waybill number comes on the slip the pickup person hands over and is recorded at dispatch.'
  const noteHeight = heightOf(doc, note, width, { font: 'Sans', size: 8, lineGap: 2 })
  box(doc, x, y, width, noteHeight + 16, { stroke: LINE })
  write(doc, note, x + 10, y + 8, width - 20, { font: 'Sans', size: 8, color: MUTED, lineGap: 2 })

  return finishPdf(doc)
}
