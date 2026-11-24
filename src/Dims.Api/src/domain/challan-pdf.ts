/**
 * The challan as a PDF, from the same snapshot the HTML printable reads.
 *
 * Same layout, same words, same numbers: the letterhead where the office has
 * one, three party blocks, the finance-verified line table with every tax pair
 * whether or not it is zero, the totals, the amount in words, the remark, the
 * signature lines, and the CANCELLED watermark over a document that stands as
 * issued. What differs is only that this is a file a person can open, attach
 * and print anywhere -- the docket bundle used to hand them the HTML.
 *
 * Pure (C-1): snapshot in, bytes out. Nothing here reads a database.
 */

import {
  amountInWords,
  normaliseChallanSnapshot,
  type ChallanRenderOptions,
  type ChallanSnapshot,
  type ChallanSnapshotParty,
} from './challan-html'
import { LOCKUP_PATHS, type Letterhead } from './letterhead'
import { CERTIFICATION_MARK } from './letterhead-mark'
import { inr } from './money'
import {
  box,
  contentWidth,
  drawRow,
  finishPdf,
  fit,
  FILL_SOFT,
  GREEN,
  heightOf,
  INK,
  INK_SOFT,
  LETTERHEAD_INK,
  LINE,
  MUTED,
  openPdf,
  pageBottom,
  RED,
  rowHeight,
  rule,
  watermark,
  widthOf,
  write,
  type Cell,
  type Column,
  type PdfDoc,
  type RowStyle,
} from './pdf'
import { sgstLabelFor } from './tax'

const MARGIN = 28

/** The lockup's drawn width, and the viewBox it was drawn in. */
const LOCKUP_WIDTH = 108
const LOCKUP_BOX = { width: 391.28, height: 103.4 }
/** The certification mark's drawn width; the picture is 340 by 126. */
const MARK_WIDTH = 108

const COPY_LABELS = ['Original Copy (For Consignee)', 'Duplicate Copy (For Transporter)', 'Triplicate Copy (For Consignor)']

/** The line table's columns, as shares of the width, in the finance layout's order. */
const COLUMN_SHARES = [22, 48, 118, 54, 42, 22, 48, 52, 52, 26, 44, 26, 44, 26, 44, 24, 38, 56]
const RIGHT_ALIGNED = new Set([0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17])

const HEAD_ROW_1 = 26
const HEAD_ROW_2 = 12
const CELLS: RowStyle = { padX: 3, padY: 3, border: LINE, minHeight: 14 }

const dateWords = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-')

/** A rate as it prints: 18% or 9%, and a plain 0 when there is none. */
const pct = (rate: number): string => (rate ? `${Number(rate.toFixed(2))}%` : '0')

function markBytes(): Buffer {
  return Buffer.from(CERTIFICATION_MARK.replace(/^data:image\/png;base64,/, ''), 'base64')
}

/** The letterhead's head: the lockup, the company, the warehouse and its registrations, the mark, a green rule. */
function drawLetterhead(doc: PdfDoc, letterhead: Letterhead, x: number, y: number, width: number): number {
  // The lockup, drawn from the same paths the HTML uses, scaled to its width.
  const scale = LOCKUP_WIDTH / LOCKUP_BOX.width
  doc.save().translate(x, y + 3).scale(scale)
  doc.path(LOCKUP_PATHS.pill).fill(GREEN)
  doc.path(LOCKUP_PATHS.word).fill('#FFFFFF')
  doc.restore()
  const lockupHeight = LOCKUP_BOX.height * scale + 3

  const nameX = x + LOCKUP_WIDTH + 16
  const nameWidth = 200
  const markX = x + width - MARK_WIDTH
  const addressX = nameX + nameWidth + 14
  const addressWidth = markX - 12 - addressX

  // The company: "Acme" on a line of its own, the rest under it, the note under that.
  const name = /^(Acme)\s+(.+)$/.exec(letterhead.legalName)
  const nameLines = name ? `${name[1]}\n${name[2]}` : letterhead.legalName
  let nameHeight = write(doc, nameLines, nameX, y + 5, nameWidth, { font: 'Sans-BoldItalic', size: 9.5, color: LETTERHEAD_INK, lineGap: 1 })
  if (letterhead.legalNote) {
    nameHeight += 2 + write(doc, `(${letterhead.legalNote})`, nameX, y + 5 + nameHeight + 2, nameWidth, {
      font: 'Sans-Italic',
      size: 7.5,
      color: LETTERHEAD_INK,
    })
  }

  const line = (label: string, value: string | null) => (value ? [`${label}${value}`] : [])
  const address = [
    `${letterhead.heading} :`,
    ...letterhead.addressLines,
    ...line('Tel.: ', letterhead.phone),
    ...line('E-mail : ', letterhead.email),
    ...line('Tech Support : ', letterhead.support),
    ...(letterhead.website ? [letterhead.website] : []),
    ...line('CIN : ', letterhead.cin),
    ...line('GST No.: ', letterhead.gstin),
    ...line('Drug Lic.: ', letterhead.drugLicence),
  ].join('\n')
  const addressHeight = write(doc, address, addressX, y + 2, addressWidth, {
    font: 'Sans-Italic',
    size: 7,
    color: LETTERHEAD_INK,
    lineGap: 1.2,
  })

  doc.image(markBytes(), markX, y, { width: MARK_WIDTH })
  const markHeight = (MARK_WIDTH * 126) / 340

  const height = Math.max(lockupHeight, nameHeight + 5, addressHeight + 2, markHeight)
  const ruleY = y + height + 8
  rule(doc, x, ruleY, width, 1.5, GREEN)
  return ruleY + 12
}

function partyLines(party: ChallanSnapshotParty): { readonly text: string; readonly font: 'Sans' | 'Sans-Bold'; readonly size: number; readonly color: string }[] {
  const lines: { text: string; font: 'Sans' | 'Sans-Bold'; size: number; color: string }[] = [
    { text: party.name ?? '—', font: 'Sans-Bold', size: 8, color: INK },
  ]
  if (party.address) lines.push({ text: party.address, font: 'Sans', size: 7, color: INK_SOFT })
  lines.push({ text: `GSTIN: ${party.gstin ?? 'URP'}`, font: 'Sans', size: 7, color: INK_SOFT })
  if (party.contactName) lines.push({ text: `Contact: ${party.contactName}`, font: 'Sans', size: 7, color: INK_SOFT })
  if (party.contactPhone) lines.push({ text: `Mobile: ${party.contactPhone}`, font: 'Sans', size: 7, color: INK_SOFT })
  return lines
}

/** The three party blocks side by side, each boxed, all as tall as the tallest. */
function drawParties(doc: PdfDoc, x: number, y: number, width: number, parties: readonly { title: string; party: ChallanSnapshotParty }[]): number {
  const gap = 8
  const each = (width - gap * (parties.length - 1)) / parties.length
  const inner = each - 16
  const padY = 7
  const blocks = parties.map(({ title, party }) => {
    const lines = partyLines(party)
    let height = 6 + 4
    for (const one of lines) height += heightOf(doc, one.text, inner, { font: one.font, size: one.size }) + 2
    return { title, lines, height: height + padY * 2 }
  })
  const height = Math.max(...blocks.map((block) => block.height))

  blocks.forEach((block, index) => {
    const left = x + index * (each + gap)
    box(doc, left, y, each, height, { stroke: LINE })
    let cursor = y + padY
    cursor += write(doc, block.title.toUpperCase(), left + 8, cursor, inner, {
      font: 'Sans-Bold',
      size: 6,
      color: MUTED,
      characterSpacing: 0.7,
    })
    cursor += 4
    for (const one of block.lines) {
      cursor += write(doc, one.text, left + 8, cursor, inner, { font: one.font, size: one.size, color: one.color }) + 2
    }
  })
  return y + height
}

function labelled(doc: PdfDoc, label: string, value: string, x: number, y: number, width: number): number {
  write(doc, label.toUpperCase(), x, y, width, { font: 'Sans-Bold', size: 5.5, color: MUTED, characterSpacing: 0.6 })
  return write(doc, value, x, y + 8, width, { font: 'Sans-Bold', size: 8.5, color: INK }) + 8
}

/** The two header rows of the line table, drawn at `y`; returns where the body starts. */
function drawTableHead(doc: PdfDoc, x: number, y: number, columns: readonly Column[]): number {
  const style = { font: 'Sans-Bold' as const, size: 5.4, color: MUTED, characterSpacing: 0.3 }
  const total = HEAD_ROW_1 + HEAD_ROW_2
  const lefts: number[] = []
  let left = x
  for (const column of columns) {
    lefts.push(left)
    left += column.width
  }
  const at = (index: number) => lefts[index] ?? x
  const widthOfSpan = (from: number, to: number) => columns.slice(from, to + 1).reduce((n, column) => n + column.width, 0)

  const tall = (index: number, text: string) => {
    const column = columns[index]!
    box(doc, at(index), y, column.width, total, { stroke: LINE, fill: FILL_SOFT })
    const inner = Math.max(1, column.width - 6)
    const h = heightOf(doc, text, inner, style)
    write(doc, text, at(index) + 3, y + Math.max(2, (total - h) / 2), inner, {
      ...style,
      align: RIGHT_ALIGNED.has(index) ? 'right' : 'left',
    })
  }
  const group = (from: number, to: number, text: string) => {
    const width = widthOfSpan(from, to)
    box(doc, at(from), y, width, HEAD_ROW_1, { stroke: LINE, fill: FILL_SOFT })
    const inner = Math.max(1, width - 6)
    const h = heightOf(doc, text, inner, style)
    write(doc, text, at(from) + 3, y + Math.max(2, (HEAD_ROW_1 - h) / 2), inner, { ...style, align: 'center' })
    for (const [index, word] of [
      [from, 'RATE'],
      [to, 'AMOUNT'],
    ] as const) {
      const column = columns[index]!
      box(doc, at(index), y + HEAD_ROW_1, column.width, HEAD_ROW_2, { stroke: LINE, fill: FILL_SOFT })
      write(doc, word, at(index) + 3, y + HEAD_ROW_1 + 3, Math.max(1, column.width - 6), { ...style, align: 'right' })
    }
  }

  tall(0, 'S. NO.')
  tall(1, 'CAT NO.')
  tall(2, 'DESCRIPTION OF GOODS')
  tall(3, 'SERIAL/LOT NO.')
  tall(4, 'HSN OF GOODS')
  tall(5, 'QTY')
  tall(6, 'RATE/ PRICE')
  tall(7, 'TOTAL AMOUNT (BASE PRICE)')
  tall(8, 'TAXABLE AMOUNT')
  group(9, 10, 'CENTRAL TAX/ CGST')
  group(11, 12, 'STATE TAX OR SGST/ UNION TERRITORY TAX OR UTGST')
  group(13, 14, 'INTEGRATED TAX/ IGST')
  group(15, 16, 'CESS')
  tall(17, 'TOTAL AMOUNT (INCL. TAX)')
  return y + total
}

export async function renderChallanPdf(raw: ChallanSnapshot, options: ChallanRenderOptions = {}): Promise<Buffer> {
  const { snapshot, intra, lines, totals } = normaliseChallanSnapshot(raw)
  const cancelled = options.cancelledAt ?? null
  const sgstLabel = sgstLabelFor(snapshot.placeOfSupply.code)

  const doc = openPdf({
    layout: 'landscape',
    margin: MARGIN,
    title: `Delivery challan ${snapshot.challanNumber}`,
    subject: snapshot.caseRef,
  })
  const x = doc.page.margins.left
  const width = contentWidth(doc)
  const top = doc.page.margins.top
  const stamp = () => {
    if (cancelled) watermark(doc, 'CANCELLED')
  }
  const newPage = (): number => {
    doc.addPage()
    stamp()
    return top
  }

  stamp()
  let y = top
  if (snapshot.letterhead) y = drawLetterhead(doc, snapshot.letterhead, x, y, width)

  // The head: the title and the copy strip on the left, the number and date on the right.
  write(doc, 'DELIVERY CHALLAN', x, y, 300, { font: 'Sans-Bold', size: 11.5, color: INK, characterSpacing: 1.4 })
  let copyX = x
  const copyY = y + 17
  for (const label of COPY_LABELS) {
    box(doc, copyX, copyY + 1, 6, 6, { stroke: INK, thickness: 0.6 })
    const w = write(doc, label, copyX + 9, copyY, 200, { font: 'Sans', size: 6.5, color: INK_SOFT })
    copyX += 9 + widthOf(doc, label, { font: 'Sans', size: 6.5 }) + 14
    void w
  }
  const identX = x + width - 250
  write(doc, 'DELIVERY CHALLAN NO.', identX, y + 1, 120, { font: 'Sans-Bold', size: 5.5, color: MUTED, characterSpacing: 0.6 })
  write(doc, snapshot.challanNumber, identX + 122, y - 2, 128, { font: 'Sans-Bold', size: 9.5, color: INK, align: 'right' })
  write(doc, 'DELIVERY CHALLAN DATE', identX, y + 14, 120, { font: 'Sans-Bold', size: 5.5, color: MUTED, characterSpacing: 0.6 })
  write(doc, dateWords(snapshot.issuedAt), identX + 122, y + 11, 128, { font: 'Sans-Bold', size: 8.5, color: INK, align: 'right' })
  y += 30
  rule(doc, x, y, width, 1.4, INK)
  y += 8

  if (cancelled) {
    y += write(
      doc,
      `Cancelled on ${dateWords(cancelled)}. The number stays allocated; this document is preserved as issued.`,
      x,
      y,
      width,
      { font: 'Sans-Bold', size: 7.5, color: RED },
    ) + 4
  }
  if (snapshot.reissuedFrom) {
    y += write(
      doc,
      `Renumbered on ${dateWords(snapshot.reissuedFrom.at)}; first issued as ${snapshot.reissuedFrom.number}.`,
      x,
      y,
      width,
      { font: 'Sans', size: 7.5, color: INK_SOFT },
    ) + 4
  }

  y = drawParties(doc, x, y, width, [
    { title: 'Consigner Details', party: snapshot.consigner },
    { title: 'Issuer of Delivery Challan', party: snapshot.issuer },
    { title: 'Consignee Details', party: snapshot.consignee },
  ])
  y += 10

  labelled(doc, 'Place of supply', `${snapshot.placeOfSupply.state} (${snapshot.placeOfSupply.code})`, x, y, 220)
  labelled(doc, 'Supply', intra ? 'Intra-state' : 'Inter-state', x + 236, y, 120)
  y += 24

  // The line table, with every cell bordered.
  const columns: Column[] = fit(COLUMN_SHARES, width).map((w, index) => ({
    width: w,
    align: RIGHT_ALIGNED.has(index) ? 'right' : 'left',
  }))
  y = drawTableHead(doc, x, y, columns)
  const sans = { font: 'Sans' as const, size: 7, color: INK }
  const mono = { font: 'Sans' as const, size: 6.8, color: INK }
  const bottom = pageBottom(doc)
  for (const line of lines) {
    const cells: Cell[] = [
      { text: String(line.lineNumber), style: sans },
      { text: line.catalogueNumber ?? '—', style: mono },
      { text: line.description, style: sans },
      { text: line.serialNumber ?? '—', style: mono },
      { text: line.hsnCode, style: mono },
      { text: String(line.quantity), style: sans },
      { text: inr(line.unitValue), style: mono },
      { text: inr(line.baseValue), style: mono },
      { text: inr(line.taxableValue), style: mono },
      { text: pct(line.cgstRate), style: sans },
      { text: inr(line.cgst), style: mono },
      { text: pct(line.sgstRate), style: sans },
      { text: inr(line.sgst), style: mono },
      { text: pct(line.igstRate), style: sans },
      { text: inr(line.igst), style: mono },
      { text: pct(line.cessRate), style: sans },
      { text: inr(line.cess), style: mono },
      { text: inr(line.lineTotal), style: { font: 'Sans-Bold', size: 6.8, color: INK } },
    ]
    const needed = rowHeight(doc, columns, cells, CELLS)
    if (y + needed > bottom - 24) {
      y = newPage()
      y = drawTableHead(doc, x, y, columns)
    }
    y += drawRow(doc, x, y, columns, cells, CELLS)
  }

  // The totals, right-aligned, then the amount in words, the remark and the signatures.
  if (y + 150 > bottom) y = newPage()
  y += 8
  const parts: { text: string; font: 'Sans' | 'Sans-Bold'; size: number }[] = [
    { text: `Taxable ${inr(totals.taxable)}`, font: 'Sans', size: 8 },
    { text: `CGST ${inr(totals.cgst)}`, font: 'Sans', size: 8 },
    { text: `${sgstLabel} ${inr(totals.sgst)}`, font: 'Sans', size: 8 },
    { text: `IGST ${inr(totals.igst)}`, font: 'Sans', size: 8 },
    { text: `Cess ${inr(totals.cess)}`, font: 'Sans', size: 8 },
    { text: `Grand Total ${inr(totals.inclTax)}`, font: 'Sans-Bold', size: 10 },
  ]
  let right = x + width - 4
  for (const part of [...parts].reverse()) {
    const w = widthOf(doc, part.text, { font: part.font, size: part.size })
    write(doc, part.text, right - w, y + (part.size === 10 ? 0 : 2), w + 2, { font: part.font, size: part.size, color: INK })
    right -= w + 18
  }
  y += 18

  doc.font('Sans-Bold').fontSize(7.5).fillColor(INK).text('Total value (in words): ', x + 4, y, { continued: true })
  doc.font('Sans').text(amountInWords(totals.inclTax))
  y += 14

  const remark = `Remarks — ${snapshot.remark}`
  const remarkHeight = heightOf(doc, remark, width - 20, { font: 'Sans', size: 7.5 }) + 14
  box(doc, x, y, width, remarkHeight, { stroke: LINE })
  write(doc, remark, x + 10, y + 7, width - 20, { font: 'Sans', size: 7.5, color: INK_SOFT })
  y += remarkHeight + 26

  for (const [left, label] of [
    [x, 'Received by (name, date)'],
    [x + width - 220, 'Signature of supplier / authorised representative'],
  ] as const) {
    rule(doc, left, y, 220, 0.7, INK)
    write(doc, label.toUpperCase(), left, y + 4, 220, { font: 'Sans', size: 6.2, color: MUTED, characterSpacing: 0.5 })
  }
  y += 22

  if (snapshot.letterhead) {
    write(doc, 'ACME is a trademark in India.', x, y + 6, width, { font: 'Sans', size: 7, color: LETTERHEAD_INK })
  }

  return finishPdf(doc)
}
