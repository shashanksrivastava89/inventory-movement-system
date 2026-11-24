/**
 * Links in a body, as runs of text and link.
 *
 * Bodies are plain text everywhere in DIMS — the same words go to email, to
 * Teams and to the in-app feed, they survive being edited in a textarea, and
 * they are legible in an audit record years later without a renderer. Links
 * ride in one notation, `[label](url)`, the one people already know.
 *
 * Mirrors `src/Dims.Api/src/domain/rich-text.ts`, so a preview matches what is
 * sent; `rich-text.test.ts` reads that file and fails if the two part company.
 * Here rather than in `ui/Linkified.tsx` because the copy for Outlook reads the
 * same runs, and it is pure. Only http and https become links — a scheme that
 * does something other than open a page has no business in a docket.
 */

export const MARKDOWN_LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g
export const BARE_URL = /https?:\/\/[^\s<>()[\]]+/g

export type Run = { kind: 'text'; text: string } | { kind: 'link'; text: string; url: string }

export function parseBody(body: string): Run[] {
  const runs: Run[] = []

  const pushText = (text: string) => {
    if (!text) return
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
