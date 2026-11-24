/**
 * Links in a notification body.
 *
 * Every notification DIMS composes is plain text, which is right: it is the
 * lowest common denominator across email, Teams and the in-app feed, it survives
 * being edited in a textarea, and it is the form a person can read in an audit
 * record years later without a renderer. But a docket that says "the challan is
 * attached" is worse than one that says "open the challan", and somebody editing
 * a body before they send it should be able to point at a thing.
 *
 * So the body stays text and carries links in one notation — `[label](url)`, the
 * one people already know from Markdown — and this module is the single place
 * that understands it. Whoever renders (the mailbox today, an HTML email part
 * when Graph is wired in) reads the same parse, so the link a sender previewed is
 * the link the reader gets.
 *
 * Only http and https. A body is written by a person and read by a mail client,
 * and the schemes that do something other than open a page — javascript:, data:,
 * file: — have no business in one.
 */

export interface TextRun {
  readonly kind: 'text'
  readonly text: string
}

export interface LinkRun {
  readonly kind: 'link'
  readonly text: string
  readonly url: string
}

export type BodyRun = TextRun | LinkRun

const MARKDOWN_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g
const BARE_URL = /https?:\/\/[^\s<>()[\]]+/g

/**
 * Split a body into text and links, in order.
 *
 * Written notation first, then bare URLs in what is left, so a URL that is
 * already the target of a `[label](url)` is not linked twice. A renderer walks
 * the runs; nothing here produces markup, which is what keeps this usable by a
 * React tree and an HTML mail part alike.
 */
export function parseBody(body: string): readonly BodyRun[] {
  const runs: BodyRun[] = []

  const pushText = (text: string) => {
    if (!text) return
    // Bare URLs inside the plain stretches, so a pasted link still works.
    let cursor = 0
    for (const match of text.matchAll(BARE_URL)) {
      const at = match.index ?? 0
      if (at > cursor) runs.push({ kind: 'text', text: text.slice(cursor, at) })
      // Trailing punctuation is almost always the sentence, not the URL.
      const raw = match[0].replace(/[.,;:!?]+$/, '')
      runs.push({ kind: 'link', text: raw, url: raw })
      cursor = at + raw.length
    }
    if (cursor < text.length) runs.push({ kind: 'text', text: text.slice(cursor) })
  }

  let cursor = 0
  for (const match of body.matchAll(MARKDOWN_LINK)) {
    const at = match.index ?? 0
    pushText(body.slice(cursor, at))
    runs.push({ kind: 'link', text: match[1]!, url: match[2]! })
    cursor = at + match[0].length
  }
  pushText(body.slice(cursor))

  return runs
}

/** Whether a body carries at least one link, for a screen that wants to say so. */
export function hasLinks(body: string): boolean {
  return parseBody(body).some((run) => run.kind === 'link')
}
