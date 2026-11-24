/**
 * Two stylesheets, one namespace.
 *
 * `styles/chrome.css` dresses the shell: the rail, the header bar and the
 * panels that hang off them. `styles/app.css` dresses everything inside the
 * page. Since the move to Sample Ordering's register (24-Sep-2026) both paint
 * on paper — the chrome was a dark-green L that set white ink, and most of
 * what follows was learned while it did.
 *
 * They share a document, so they share a namespace, and that has now produced
 * the same bug twice. The bell's notice panel used `.res`, which set a white
 * background and no colour, so every notice title inherited `#FFFFFF` from the
 * bar it was nested in: 743 notices, not one of them legible. Then a card
 * showing the chosen customer used `.who` — the sidebar's person button, which
 * paints itself `--chrome-ink` — and rendered a white customer name on a white
 * ground.
 *
 * Neither could fail a test, because both were correct CSS that rendered
 * exactly as written. So the test is on the namespace: a name that means
 * "white, on the dark chrome" cannot also mean something on paper.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const STYLES = join(process.cwd(), 'src', 'styles')
const read = (name: string) => readFileSync(join(STYLES, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const app = read('app.css')
const chrome = read('chrome.css')

/** Every rule, as selector and body. */
function rules(source: string): { selector: string; body: string }[] {
  const out: { selector: string; body: string }[] = []
  for (const chunk of source.split('}')) {
    const cut = chunk.indexOf('{')
    if (cut < 0) continue
    out.push({ selector: chunk.slice(0, cut).trim(), body: chunk.slice(cut + 1) })
  }
  return out
}

function classesIn(selector: string): string[] {
  return [...selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((match) => match[1] ?? '')
}

/**
 * The names the chrome paints with its own white ink, *unscoped*.
 *
 * `.bar .back` is scoped, and restyling a shared component for the dark
 * ground is the point of that rule. `.who { color: var(--chrome-ink) }` is
 * not scoped: it claims the name everywhere, and app.css using it anywhere in
 * the page is the collision.
 */
const UNSCOPED = /^\.[-_a-zA-Z][\w-]*(:[a-z-]+(\([^)]*\))?)?$/
// Literal white only: `--chrome-ink` is the page's own ink since the chrome went white.
const WHITE = /(^|[\s;{])color:\s*(#FFF\b|#FFFFFF\b|white\b|rgba\(255)/i

const DARK = new Set(
  rules(chrome)
    .filter(({ body }) => WHITE.test(body))
    .flatMap(({ selector }) => selector.split(',').map((part) => part.trim()))
    .filter((part) => UNSCOPED.test(part))
    .map((part) => classesIn(part)[0] ?? ''),
)

/** A bare `.x { }` rule: the stylesheet claiming the name outright. */
function claimedOutright(source: string): Set<string> {
  const found = new Set<string>()
  for (const { selector } of rules(source)) {
    for (const part of selector.split(',')) {
      const one = part.trim()
      if (/^\.[-_a-zA-Z][\w-]*$/.test(one)) found.add(one.slice(1))
    }
  }
  return found
}

describe('the chrome and the page keep out of each other', () => {
  it('found both stylesheets', () => {
    expect(app.length).toBeGreaterThan(1000)
    expect(chrome.length).toBeGreaterThan(1000)
  })

  /**
   * The chrome is paper now, so white words belong only on a filled accent —
   * a count on the page you are on, the bell's number — and each such rule
   * says its ground in the same breath. White ink on the white rail is the
   * `.res` bug the other way round: correct CSS, nothing legible.
   */
  it('puts white words in the chrome only on a ground the same rule fills', () => {
    const offenders = rules(chrome)
      .filter(({ selector }) => /(^|\s)\.(bar|side|nav|who|navsec)([\s.:,]|$)/.test(selector))
      .filter(({ body }) => WHITE.test(body))
      .filter(({ body }) => !/(^|[\s;{])background:/.test(body))
      .map(({ selector }) => selector)
    expect(offenders).toEqual([])
  })

  /** The `.who` bug: a white customer name on a white ground. */
  it('gives no class one meaning on paper and another on the chrome', () => {
    const onPaper = new Set(rules(app).flatMap(({ selector }) => classesIn(selector)))
    expect([...DARK].filter((name) => onPaper.has(name)).sort()).toEqual([])
  })

  /**
   * Both stylesheets wrote a `.drop`. The later one won every property it
   * declared and the earlier one -- a centred 28px dashed box -- had not drawn
   * anything on screen for some time, while still looking like live code.
   */
  it('lets only one stylesheet claim a name outright', () => {
    const mine = claimedOutright(app)
    expect([...claimedOutright(chrome)].filter((name) => mine.has(name)).sort()).toEqual([])
  })

  /**
   * And a name claimed outright in one stylesheet is not borrowed as the tail
   * of a selector in the other.
   *
   * `.pick` is the selection row in app.css, which gives it a grid, padding, a
   * bottom border and a hover ground. chrome.css wrote `.drow.ship .pick` for
   * the left-hand cell of a docket row — a different thing entirely, quietly
   * wearing the selection row's padding and border because the bare rule still
   * matched it. Within one stylesheet this pattern is an ordinary override and
   * is left alone; across the two it is two components sharing a word.
   *
   * What separates the two is what the borrowing rule *does*. Restyling a
   * shared control for the dark ground touches colour, size and spacing --
   * `.bar .back { color: var(--chrome-ink-soft) }`. A rule that lays its
   * element out from scratch is not restyling anything; it is a different
   * component that happened to pick the same word. `.ticker .tk` is the
   * countdown's number group, and `.tk` was for about an hour the itinerary's
   * FROM label: 10.5px uppercase grey, leaking onto a 44px counter.
   */
  it('does not borrow the other stylesheet\'s names', () => {
    const STRUCTURE = new RegExp(String.raw`(^|[\s;{])(display|grid-template|padding|border|background|text-transform):`)
    const borrowed = (source: string, theirs: Set<string>) =>
      rules(source)
        .filter(({ body }) => STRUCTURE.test(body))
        .flatMap(({ selector }) => selector.split(','))
        .map((part) => part.trim())
        .filter((part) => !UNSCOPED.test(part))
        .map((part) => classesIn(part).at(-1) ?? '')
        .filter((name) => theirs.has(name))

    expect([...new Set(borrowed(chrome, claimedOutright(app)))].sort()).toEqual([])
    expect([...new Set(borrowed(app, claimedOutright(chrome)))].sort()).toEqual([])
  })

  /**
   * A light background inside the bar or the sidebar, with no colour beside
   * it, inherits white. That is the bell bug exactly.
   */
  it('never puts a light ground inside the chrome without saying the ink', () => {
    const offenders = rules(chrome)
      .filter(({ selector }) => /(^|\s)\.(bar|side)([\s.:,]|$)/.test(selector))
      .filter(({ body }) => /background:\s*(var\(--card|#FFF|white)/i.test(body))
      .filter(({ body }) => !/(^|[\s;{])color:/.test(body))
      .map(({ selector }) => selector)
    expect(offenders).toEqual([])
  })
})
