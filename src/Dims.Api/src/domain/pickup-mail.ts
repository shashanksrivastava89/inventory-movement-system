/**
 * The pickup request, as the body of a mail to the carrier.
 *
 * The printable page (`sheet-html.ts`) is what somebody opens; this is what
 * they paste. Jorja's note from UAT: the request goes to Blue Dart by mail,
 * and a page that only printed had to be retyped into one. Same snapshot, the
 * same rows of Blue Dart's own form in the same order — `pickup-mail.spec.ts`
 * holds the two together — drawn as a two-column table with inline styles and
 * literal colours, because Outlook renders mail with the Word engine and keeps
 * little else. The plain text carries the same rows for anywhere that will
 * not take HTML.
 *
 * A row DIMS cannot fill stays, empty, for the same reason it does on the
 * printable: the form is finished by hand, and a row that disappears is a row
 * nobody notices is missing.
 *
 * Pure (C-1): snapshot in, mail out.
 */

import { escapeHtml as esc } from './html'
import { inr } from './money'
import type { PickupParty, PickupSheet } from './sheet-html'

export interface PickupRow {
  readonly label: string
  readonly value: string
}

export interface PickupMail {
  readonly subject: string
  /** Plain text. */
  readonly body: string
  /** The same, as HTML Outlook keeps. */
  readonly html: string
}

const FONT = 'Arial, Helvetica, sans-serif'
const INK = '#1C1F1D'
const LINE = '#C8D2CC'
const LABEL_FILL = '#F3F6F4'
const LABEL_INK = '#3C4A43'

const address = (party: PickupParty): string => [party.name, party.address].filter(Boolean).join('\n')

/** The form's rows, in Blue Dart's order. */
export function pickupRows(sheet: PickupSheet): readonly PickupRow[] {
  const mode = sheet.mode === 'AIR' ? 'By Air' : sheet.mode === 'ROAD' ? 'By Road' : ''
  const load = [
    sheet.boxes !== null ? `Boxes: ${sheet.boxes}` : '',
    sheet.approxWeightKg ? `Weight – ${sheet.approxWeightKg} KG` : '',
  ]
    .filter(Boolean)
    .join(' ')

  return [
    { label: 'Code', value: sheet.carrierClientCode ?? '' },
    { label: 'Client', value: sheet.clientName ?? '' },
    { label: 'Contact person', value: sheet.pickup.contactName ?? '' },
    { label: 'Contact Mobile Number', value: sheet.pickup.contactPhone ?? '' },
    { label: 'Pick Up address', value: address(sheet.pickup) },
    { label: 'Mode of dispatch (Air or Road)', value: mode },
    { label: 'Number, Approx. weight', value: load },
    { label: 'Delivery address', value: address(sheet.deliver) },
    { label: 'Contact person', value: sheet.deliver.contactName ?? '' },
    { label: 'Contact Mobile Number', value: sheet.deliver.contactPhone ?? '' },
  ]
}

/**
 * Rows as the two-column table Outlook keeps: a tinted label cell and a value
 * cell, a line between each. Shared by the pickup request and the docket, so
 * the two mails a carrier and a warehouse receive look like one system.
 */
export function rowsTableHtml(rows: readonly PickupRow[]): string {
  const cells = rows
    .map(
      (row) =>
        `<tr>` +
        `<td bgcolor="${LABEL_FILL}" style="padding:8px 12px;border:1px solid ${LINE};background:${LABEL_FILL};` +
        `font:700 12px/1.4 ${FONT};color:${LABEL_INK};vertical-align:top;white-space:nowrap;">${esc(row.label)}</td>` +
        `<td style="padding:8px 12px;border:1px solid ${LINE};font:14px/1.4 ${FONT};color:${INK};vertical-align:top;` +
        `min-width:260px;">${row.value ? esc(row.value).replace(/\n/g, '<br>') : '&nbsp;'}</td>` +
        `</tr>`,
    )
    .join('')
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ` +
    `style="margin-top:12px;border-collapse:collapse;border:1px solid ${LINE};">${cells}</table>`
  )
}

/** A paragraph as Outlook keeps it. */
export function paragraphHtml(inner: string, top = 12): string {
  return `<p style="margin:${top}px 0 0;font:14px/1.5 ${FONT};color:${INK};">${inner}</p>`
}

export function composePickupMail(sheet: PickupSheet, senderName: string): PickupMail {
  const rows = pickupRows(sheet)
  const carrier = sheet.carrierName ? ` with ${sheet.carrierName}` : ''
  const serial = sheet.serialNumber ? ` (${sheet.serialNumber})` : ''
  const value = inr(Number(sheet.declaredValue))

  const ask = `Please book a pickup${carrier} for the consignment below, against delivery challan ${sheet.challanNumber}.`
  const what = `Consignment: ${sheet.instrument}${serial}. Declared value ${value}.`
  const reply = 'Please reply with the booking token.'

  const body = [
    'Hello,',
    '',
    ask,
    '',
    // Two lines of an address read as one line of a form.
    ...rows.map((row) => `${row.label}: ${row.value.replace(/\n/g, ', ')}`),
    '',
    what,
    '',
    reply,
    '',
    senderName,
    'Acme DIMS',
  ].join('\n')

  const paragraph = paragraphHtml

  const html =
    `<div style="font:14px/1.5 ${FONT};color:${INK};">` +
    paragraph('Hello,', 0) +
    paragraph(esc(ask).replace(esc(sheet.challanNumber), `<b>${esc(sheet.challanNumber)}</b>`)) +
    rowsTableHtml(rows) +
    paragraph(esc(what)) +
    paragraph(esc(reply)) +
    paragraph(`${esc(senderName)}<br>Acme DIMS`) +
    `</div>`

  return {
    subject: `Pickup request — ${sheet.challanNumber} — ${sheet.instrument}${serial}`,
    body,
    html,
  }
}
