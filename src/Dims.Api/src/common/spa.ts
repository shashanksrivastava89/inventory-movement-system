/**
 * The SPA's one page, served with this environment's own address written into it.
 *
 * A link pasted into Teams or Outlook is shown by what the page's Open Graph tags say -- a
 * title, a line, and the DIMS logo (25-Sep-2026: "a placeholder thumbnail appears; it should
 * be the logo and a short description"). A preview needs a whole URL for the picture, and every
 * environment has its own host, so `index.html` carries `__DIMS_ORIGIN__` and this fills it:
 * with `APP_BASE_URL` where the deployment sets it, as it does for the links in mails, else
 * with the host the request came to. A host that is not a plain name gets nothing, and the
 * page keeps a relative path rather than repeating whatever the header said.
 */

import { readFileSync, statSync } from 'node:fs'

export const ORIGIN_TOKEN = '__DIMS_ORIGIN__'

export function originOf(base: string | undefined, protocol: string, host: string | undefined): string {
  const configured = base?.trim().replace(/\/+$/, '')
  if (configured) return configured
  if (host && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return `${protocol === 'http' ? 'http' : 'https'}://${host}`
  return ''
}

/** The page with the address filled in each time it is served. */
export function spaShell(page: string): (origin: string) => string {
  const parts = page.split(ORIGIN_TOKEN)
  return (origin) => parts.join(origin)
}

/**
 * The page on disk, read again whenever it changes. A deployment restarts the server anyway;
 * a build beside a running one must not leave it serving a page that names the scripts the
 * build has just deleted.
 */
export function readSpaShell(path: string): (origin: string) => string {
  let stamp = -1
  let fill = spaShell('')
  return (origin) => {
    const now = statSync(path).mtimeMs
    if (now !== stamp) {
      fill = spaShell(readFileSync(path, 'utf8'))
      stamp = now
    }
    return fill(origin)
  }
}
