/**
 * The first frame is the app's own splash, drawn before any script has loaded.
 *
 * `index.html` carries the DIMS truck inline -- the navy, the Acme lockup as the
 * truck's container, the road -- so the page is the brand from its first paint and the
 * React splash replaces it without a flash. A copy of a logo drifts; these hold the copy
 * to the paths `ui/acmeMark.ts` draws everywhere else.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACME_PILL, ACME_WORD } from '../ui/acmeMark'

const page = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8')

describe('the page before the app', () => {
  it('draws the official lockup, path for path, inside the truck', () => {
    expect(page).toContain(`d="${ACME_PILL}"`)
    expect(page).toContain(`d="${ACME_WORD}"`)
  })

  it('stands on the navy and says it is busy', () => {
    expect(page).toMatch(/\.boot \{[^}]*#081A33/)
    expect(page).toContain('role="status" aria-busy="true"')
  })

  it('keeps its rules to its own names, because they outlive the markup', () => {
    const style = page
      .slice(page.indexOf('<style>') + '<style>'.length, page.indexOf('</style>'))
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@keyframes[^{]*\{[^{}]*\{[^{}]*\}\s*\}/g, '')
      .replace(/@media[^{]*\{/g, '')
    const selectors = [...style.matchAll(/([^{}]+)\{/g)].map((m) => (m[1] ?? '').trim()).filter(Boolean)
    expect(selectors.length).toBeGreaterThan(8)
    for (const selector of selectors) {
      expect(selector, selector).toMatch(/^(html|body|#root|\.boot[\w-]*|\.bt-[\w-]+)(,\s*\.b[\w-]+)*$/)
    }
  })
})
