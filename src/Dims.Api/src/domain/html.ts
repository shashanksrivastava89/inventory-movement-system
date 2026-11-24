/**
 * Putting a value into HTML without letting it become HTML.
 *
 * There were four copies of this, three of them identical and one — the docket
 * sheet — missing the double quote. That one also interpolated a URL straight
 * into an `href` with no escaping at all. Neither is exploitable today, since
 * every value involved comes from a row DIMS wrote itself; both are the kind of
 * thing that stops being true the first time a customer name reaches a page,
 * and by then nobody remembers there were four copies.
 *
 * So: one escaper, and a separate one for attributes, because the two jobs are
 * genuinely different. Text has to survive `<` and `&`; an attribute has to
 * survive the quote that delimits it, and a URL has to survive being a
 * `javascript:` URL.
 */

/** A value inside an element's text. */
export function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * A value inside a quoted attribute.
 *
 * The same escaping as text — an attribute is parsed the same way — and it is
 * a separate function so that a call site reads as a deliberate choice rather
 * than as somebody reaching for whatever was in scope.
 */
export const attr = escapeHtml

/**
 * A URL safe to put in an `href`.
 *
 * Only http and https survive. Everything else becomes `#`, which renders as
 * a link that does nothing rather than as one that runs something: `javascript:`
 * is the obvious case, but `data:text/html` is the same hole with a longer
 * name. The list is allow, not deny, because the deny list is never finished.
 */
export function safeHref(url: string | null | undefined): string {
  if (!url) return '#'
  try {
    const parsed = new URL(url, 'https://dims.invalid')
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '#'
    return attr(url)
  } catch {
    return '#'
  }
}
