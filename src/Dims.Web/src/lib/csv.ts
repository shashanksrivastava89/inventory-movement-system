/**
 * Downloading a table.
 *
 * Asked for directly: the all-cases view is exported so it can be reconciled
 * against the sheet the business still keeps, and the whole point of that
 * comparison is being able to do it. Built from what the screen already loaded
 * rather than a second endpoint, so what downloads is exactly what was on
 * screen — including the filter that was applied to it.
 *
 * Excel is the destination, so: a BOM, because Excel reads a UTF-8 CSV without
 * one as Latin-1 and mangles every ₹ and every em dash; CRLF line endings; and
 * a leading apostrophe stripped rather than added, because references like
 * DEMO/001/26 are text and Excel is determined to see a date.
 */
export function downloadCsv(fileName: string, headers: readonly string[], rows: readonly (readonly unknown[])[]): void {
  const cell = (value: unknown): string => {
    if (value === null || value === undefined) return ''
    const text = String(value)
    // Quote anything that could break a column, and double any inner quote.
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }

  const body = [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
  const blob = new Blob([`\uFEFF${body}`], { type: 'text/csv;charset=utf-8' })

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  // Revoked on the next tick: doing it synchronously cancels the download in
  // Safari before it has started.
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
