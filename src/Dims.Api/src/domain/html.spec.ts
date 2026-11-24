import { describe, expect, it } from 'vitest'
import { attr, escapeHtml, safeHref } from './html'

describe('putting a value into HTML', () => {
  it('escapes the five characters that change how a page parses', () => {
    expect(escapeHtml(`<a href="x" class='y'>&`)).toBe('&lt;a href=&quot;x&quot; class=&#39;y&#39;&gt;&amp;')
  })

  it('escapes the ampersand first, so nothing is escaped twice', () => {
    expect(escapeHtml('&lt;')).toBe('&amp;lt;')
  })

  it('renders nothing for nothing, rather than the word null', () => {
    expect(escapeHtml(null)).toBe('')
    expect(escapeHtml(undefined)).toBe('')
    expect(escapeHtml(0)).toBe('0')
  })

  /**
   * The docket sheet's own copy of this left out the double quote, and that is
   * the one that matters in an attribute: without it a value can close the
   * attribute and open another.
   */
  it('closes the hole the docket sheet had', () => {
    expect(attr('" onmouseover="steal()')).not.toContain('"')
  })
})

describe('putting a URL into an href', () => {
  it('keeps an ordinary link', () => {
    expect(safeHref('https://app.example.com/cases/abc')).toBe('https://app.example.com/cases/abc')
  })

  it('escapes a quote rather than letting it end the attribute', () => {
    expect(safeHref('https://example.com/a"b')).not.toContain('"')
  })

  /**
   * An allow list, not a deny list. `javascript:` is the one everybody names
   * and `data:text/html` is the same hole with a longer name, so the test
   * covers both — and a deny list would have to keep growing.
   */
  it('renders a link that does nothing rather than one that runs something', () => {
    expect(safeHref('javascript:alert(1)')).toBe('#')
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBe('#')
    expect(safeHref('  JaVaScRiPt:alert(1)')).toBe('#')
  })

  it('has nothing to link to when there is no URL', () => {
    expect(safeHref(null)).toBe('#')
    expect(safeHref('')).toBe('#')
  })
})
