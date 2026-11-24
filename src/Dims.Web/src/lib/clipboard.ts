/**
 * Putting something on the clipboard, as richly as the browser allows.
 *
 * A mail goes up as HTML and as plain text together, so Outlook pastes the
 * table and a plain-text box still gets the words. Where the browser has no
 * `ClipboardItem`, or refuses it, the plain text alone is better than nothing.
 * Each answers whether it worked, so the screen can say so rather than leave
 * somebody pasting last week's clipboard into a mail to a customer.
 *
 * The content may still be on its way — a chase with a line added is composed
 * again by the server — and is handed over as a promise, because the browser
 * only lets the page write during the click that asked for it.
 */

import type { MailCopy } from '../domain/mail-copy'

export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export async function copyRich(copy: MailCopy | Promise<MailCopy>): Promise<boolean> {
  const content = Promise.resolve(copy)
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': content.then((one) => new Blob([one.html], { type: 'text/html' })),
          'text/plain': content.then((one) => new Blob([one.text], { type: 'text/plain' })),
        }),
      ])
      return true
    } catch {
      // Fall through to the words alone.
    }
  }
  try {
    return await copyText((await content).text)
  } catch {
    return false
  }
}
