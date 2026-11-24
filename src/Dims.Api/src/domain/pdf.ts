/**
 * PDFs, drawn from the same snapshots the HTML printables read.
 *
 * The papers DIMS draws itself -- the challan and the pickup request -- left
 * the docket bundle as `.html`, which is what a browser prints from and what
 * nobody outside DIMS can open as a paper (27-Sep-2026: "after download, PDF
 * is not opening as it is in .htm format"). So each is rendered twice from one
 * snapshot: the HTML for the screen, and this for the file that leaves.
 *
 * pdfkit, because a PDF writer is not sixty lines the way the zip writer was:
 * fonts, text layout and images are each a format of their own. The fonts are
 * IBM Plex Sans -- the app's own face, in four styles; the standard fourteen
 * cannot print a rupee sign, and the Plex Mono files on npm trip fontkit's
 * glyph reader -- read once from its package and embedded as a subset in
 * every document.
 */

import { readFileSync } from 'node:fs'
import PDFDocument from 'pdfkit'

export type PdfDoc = PDFKit.PDFDocument

const FONT_FILES = {
  Sans: '@expo-google-fonts/ibm-plex-sans/400Regular/IBMPlexSans_400Regular.ttf',
  'Sans-Bold': '@expo-google-fonts/ibm-plex-sans/700Bold/IBMPlexSans_700Bold.ttf',
  'Sans-Italic': '@expo-google-fonts/ibm-plex-sans/400Regular_Italic/IBMPlexSans_400Regular_Italic.ttf',
  'Sans-BoldItalic': '@expo-google-fonts/ibm-plex-sans/700Bold_Italic/IBMPlexSans_700Bold_Italic.ttf',
} as const

export type FontName = keyof typeof FONT_FILES

/** The paper's inks, the same values the HTML printables use. */
export const INK = '#16211C'
export const INK_SOFT = '#3C4A43'
export const MUTED = '#5B6A63'
export const LINE = '#C8D2CC'
export const LINE_SOFT = '#DFE6E2'
export const FILL_SOFT = '#F3F6F4'
export const GREEN = '#0E9F8E'
export const RED = '#B22C2C'
export const LETTERHEAD_INK = '#231F20'

const fontBytes = new Map<FontName, Buffer>()

/** The font's bytes, read from its package the first time and kept. */
function fontFile(name: FontName): Buffer {
  const held = fontBytes.get(name)
  if (held) return held
  const bytes = readFileSync(require.resolve(FONT_FILES[name]))
  fontBytes.set(name, bytes)
  return bytes
}

export interface PdfOptions {
  readonly layout: 'portrait' | 'landscape'
  readonly margin: number
  readonly title: string
  readonly subject?: string | undefined
}

/** An A4 document with the four faces registered and the body face set. */
export function openPdf(options: PdfOptions): PdfDoc {
  const doc = new PDFDocument({
    size: 'A4',
    layout: options.layout,
    margin: options.margin,
    bufferPages: true,
    info: {
      Title: options.title,
      ...(options.subject ? { Subject: options.subject } : {}),
      Creator: 'DIMS',
      Producer: 'DIMS',
    },
  })
  for (const name of Object.keys(FONT_FILES) as FontName[]) doc.registerFont(name, fontFile(name))
  doc.font('Sans').fontSize(9).fillColor(INK)
  return doc
}

/** Ends the document and hands back its bytes. */
export function finishPdf(doc: PdfDoc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    doc.on('data', (chunk: Buffer) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    doc.end()
  })
}

/** The printable width of the current page. */
export function contentWidth(doc: PdfDoc): number {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right
}

/** Where the page ends, for anything that has to decide whether it still fits. */
export function pageBottom(doc: PdfDoc): number {
  return doc.page.height - doc.page.margins.bottom
}

export interface TextStyle {
  readonly font?: FontName | undefined
  readonly size?: number | undefined
  readonly color?: string | undefined
  readonly align?: 'left' | 'right' | 'center' | undefined
  readonly lineGap?: number | undefined
  readonly characterSpacing?: number | undefined
}

function apply(doc: PdfDoc, style: TextStyle): void {
  doc.font(style.font ?? 'Sans').fontSize(style.size ?? 9).fillColor(style.color ?? INK)
}

/** How tall a run of text is at this width, in this style. */
export function heightOf(doc: PdfDoc, text: string, width: number, style: TextStyle): number {
  apply(doc, style)
  return doc.heightOfString(text || ' ', { width, lineGap: style.lineGap ?? 0 })
}

/** Draws a run of text in a box and returns its height. */
export function write(doc: PdfDoc, text: string, x: number, y: number, width: number, style: TextStyle): number {
  apply(doc, style)
  const options = {
    width,
    align: style.align ?? 'left',
    lineGap: style.lineGap ?? 0,
    ...(style.characterSpacing ? { characterSpacing: style.characterSpacing } : {}),
  }
  doc.text(text || ' ', x, y, options)
  return doc.heightOfString(text || ' ', options)
}

/** The width of a line of text in this style, for laying things beside each other. */
export function widthOf(doc: PdfDoc, text: string, style: TextStyle): number {
  apply(doc, style)
  return doc.widthOfString(text, style.characterSpacing ? { characterSpacing: style.characterSpacing } : {})
}

/** A horizontal rule. */
export function rule(doc: PdfDoc, x: number, y: number, width: number, thickness = 0.5, color = LINE): void {
  doc.save().lineWidth(thickness).strokeColor(color).moveTo(x, y).lineTo(x + width, y).stroke().restore()
}

/** A bordered box, optionally filled. */
export function box(
  doc: PdfDoc,
  x: number,
  y: number,
  width: number,
  height: number,
  options: { readonly stroke?: string | undefined; readonly fill?: string | undefined; readonly thickness?: number | undefined } = {},
): void {
  doc.save().lineWidth(options.thickness ?? 0.5)
  if (options.fill && options.stroke !== 'none') {
    doc.fillColor(options.fill).strokeColor(options.stroke ?? LINE).rect(x, y, width, height).fillAndStroke()
  } else if (options.fill) {
    doc.fillColor(options.fill).rect(x, y, width, height).fill()
  } else {
    doc.strokeColor(options.stroke ?? LINE).rect(x, y, width, height).stroke()
  }
  doc.restore()
}

export interface Column {
  readonly width: number
  readonly align?: 'left' | 'right' | 'center' | undefined
}

export interface Cell {
  readonly text: string
  readonly style?: TextStyle | undefined
  /** A fill behind the cell, for a header. */
  readonly fill?: string | undefined
}

export interface RowStyle {
  readonly padX: number
  readonly padY: number
  readonly border: string
  readonly borderWidth?: number | undefined
  /** The row's least height, so a short row still reads as a row. */
  readonly minHeight?: number | undefined
}

/** How tall a row of cells will be, so a caller can ask whether it fits before drawing it. */
export function rowHeight(doc: PdfDoc, columns: readonly Column[], cells: readonly Cell[], style: RowStyle): number {
  let tallest = style.minHeight ?? 0
  cells.forEach((cell, index) => {
    const column = columns[index]
    if (!column) return
    const inner = Math.max(1, column.width - style.padX * 2)
    tallest = Math.max(tallest, heightOf(doc, cell.text, inner, cell.style ?? {}) + style.padY * 2)
  })
  return tallest
}

/**
 * One row of a bordered table: every cell boxed, its text inside, the row as
 * tall as its tallest cell. Returns the height drawn.
 */
export function drawRow(
  doc: PdfDoc,
  x: number,
  y: number,
  columns: readonly Column[],
  cells: readonly Cell[],
  style: RowStyle,
): number {
  const height = rowHeight(doc, columns, cells, style)
  let left = x
  columns.forEach((column, index) => {
    const cell = cells[index]
    box(doc, left, y, column.width, height, {
      stroke: style.border,
      thickness: style.borderWidth ?? 0.5,
      ...(cell?.fill ? { fill: cell.fill } : {}),
    })
    if (cell) {
      const inner = Math.max(1, column.width - style.padX * 2)
      write(doc, cell.text, left + style.padX, y + style.padY, inner, {
        ...(cell.style ?? {}),
        align: cell.style?.align ?? column.align ?? 'left',
      })
    }
    left += column.width
  })
  return height
}

/** Widths in any unit, scaled so they add up to the width they have to fill. */
export function fit(widths: readonly number[], total: number): number[] {
  const sum = widths.reduce((n, w) => n + w, 0)
  return widths.map((w) => (w / sum) * total)
}

/**
 * A word stamped across the page, faint and turned, for a document that
 * stands as issued but no longer counts: CANCELLED. Drawn before the content
 * so the content reads over it.
 */
export function watermark(doc: PdfDoc, word: string): void {
  const cx = doc.page.width / 2
  const cy = doc.page.height / 2
  doc.save()
  doc.rotate(-24, { origin: [cx, cy] })
  doc.font('Sans-Bold').fontSize(72).fillColor(RED).fillOpacity(0.16).strokeColor(RED).strokeOpacity(0.16).lineWidth(4)
  const w = doc.widthOfString(word, { characterSpacing: 8 })
  const h = doc.currentLineHeight()
  doc.rect(cx - w / 2 - 22, cy - h / 2 - 6, w + 44, h + 12).stroke()
  doc.text(word, cx - w / 2, cy - h / 2, { characterSpacing: 8, lineBreak: false })
  doc.restore()
}
