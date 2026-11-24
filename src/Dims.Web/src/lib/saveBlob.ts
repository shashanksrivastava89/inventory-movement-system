/**
 * Hand a file to the browser.
 *
 * The zip and the audit workbook are built by the server and streamed, so the
 * only thing left is to make the browser keep them. An object URL is revoked
 * straight after: the bundle is a case's whole paper trail and holding it in
 * memory for the rest of the session is the kind of thing nobody notices until
 * the tab is a gigabyte.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
