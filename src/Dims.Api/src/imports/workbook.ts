/**
 * A worksheet as plain rows keyed by header text.
 *
 * The importer, the seed and the specs all read the business's workbooks, and
 * they have to read them the same way or a file that imports cleanly seeds
 * differently. An address typed into Excel becomes a hyperlink object, a
 * pasted cell can arrive as rich text, a formula carries its result: all of
 * them are text here, trimmed, because that is what the person saw.
 */

import ExcelJS from 'exceljs'

/** What a cell said, as text. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (Array.isArray(record.richText)) {
      return (record.richText as { text?: unknown }[]).map((part) => String(part.text ?? '')).join('').trim()
    }
    if ('text' in record) return String(record.text ?? '').trim()
    if ('result' in record) return String(record.result ?? '').trim()
  }
  return String(value).trim()
}

/**
 * The named sheet, or the first one, as rows. Headers are trimmed; the domain
 * matches them more loosely still, so a header retyped by hand still reads.
 */
export async function readSheetRows(
  source: Buffer | string,
  sheetName?: string,
): Promise<{ readonly headers: readonly string[]; readonly rows: readonly Record<string, string>[] } | null> {
  const workbook = new ExcelJS.Workbook()
  if (typeof source === 'string') await workbook.xlsx.readFile(source)
  else await workbook.xlsx.load(source as never)

  const sheet = (sheetName ? workbook.getWorksheet(sheetName) : undefined) ?? workbook.worksheets[0]
  if (!sheet) return null

  const headers: string[] = []
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, column) => {
    headers[column] = cellText(cell.value)
  })

  const rows: Record<string, string>[] = []
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return
    const record: Record<string, string> = {}
    let hasValue = false
    headers.forEach((name, column) => {
      if (!name) return
      const value = cellText(row.getCell(column).value)
      record[name] = value
      if (value) hasValue = true
    })
    if (hasValue) rows.push(record)
  })
  return { headers: headers.filter(Boolean), rows }
}
