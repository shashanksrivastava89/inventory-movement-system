/**
 * A composed mail, as it pastes into Outlook.
 *
 * Until DIMS sends through Graph, every mail it composes leaves by somebody
 * pasting it — the docket for Murugan, who is not at Acme; the pickup
 * request, which could only be printed; the case log. So the paste has to
 * arrive as it was written: a table stays a table, a link stays a link, and
 * nothing picks up the screen's styles on the way.
 *
 * The clipboard carries two flavours and Outlook takes the richer. The HTML is
 * built the way Sample Ordering's mail renderer settled for Outlook, which
 * renders mail with the Word engine and ignores most of CSS: inline styles,
 * literal colours, Arial, tables for anything laid out. The plain text is the
 * same words for anywhere that will not take HTML, with each link written out.
 *
 * Pure. The HTML goes to the clipboard and never into the page — nothing in
 * this app calls dangerouslySetInnerHTML.
 */

import { parseBody } from './rich-text'

export interface MailLike {
  readonly subject: string
  /** Plain text, with links as `[label](https://…)`. */
  readonly body: string
  /** The server's own rendering, where the mail has one: the pickup request's table. */
  readonly html?: string | null | undefined
}

export interface MailCopy {
  readonly html: string
  readonly text: string
}

const FONT = 'Arial, Helvetica, sans-serif'
const INK = '#1C1F1D'
const LINK = '#0B6B69'

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** The body as HTML Outlook keeps: every character escaped, links for http and https only. */
export function bodyHtml(body: string): string {
  const inner = parseBody(body)
    .map((run) =>
      run.kind === 'link'
        ? `<a href="${escapeHtml(run.url)}" style="color:${LINK};text-decoration:underline;">${escapeHtml(run.text)}</a>`
        : escapeHtml(run.text).replace(/\r?\n/g, '<br>'),
    )
    .join('')
  return `<div style="font:14px/1.5 ${FONT};color:${INK};">${inner}</div>`
}

/** The body as plain text, with each link's address written beside its label. */
export function bodyText(body: string): string {
  return parseBody(body)
    .map((run) => (run.kind === 'link' ? (run.text === run.url ? run.url : `${run.text} (${run.url})`) : run.text))
    .join('')
}

/** What "Copy the message" puts on the clipboard. The subject is its own copy: it is its own box. */
export function mailCopy(mail: MailLike): MailCopy {
  return { html: mail.html ?? bodyHtml(mail.body), text: bodyText(mail.body) }
}

/** Addresses the way Outlook's To and Cc boxes take them. */
export function addressLine(addresses: readonly string[]): string {
  return addresses.join('; ')
}
