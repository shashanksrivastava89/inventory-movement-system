/**
 * Who is looking, and what the API is told about it.
 *
 * DIMS reads identity from `x-dims-dev-user` wherever Easy Auth is off, which
 * is every environment a test runs in. The SPA sends the header when
 * `?devUser=` has been on the address once, so a spec can either set the
 * header on the context or put the parameter on the first navigation — this
 * does both, because the API calls the page makes need the header and the
 * page's own router needs the parameter.
 */

import { test as base, type Page } from '@playwright/test'

export const PEOPLE = {
  desk: 'jorja_dornan@example.com',
  requestor: 'arjun.pike@example.com',
  holder: 'constance_condron@example.com',
  approver: 'feargal_butala@example.com',
} as const

export type Persona = keyof typeof PEOPLE

const splashed = new WeakSet<Page>()

/** Open a screen as somebody, and wait until it has stopped loading. */
export async function visit(page: Page, who: Persona, path: string): Promise<void> {
  await visitAs(page, PEOPLE[who], path)
}

/**
 * The same, as a person named by address.
 *
 * For the people the approval matrix names — a FAS reviewer, an extension
 * approver — who are nobody's persona: the business's file decides who they
 * are, and the scenario catalogue says which of them a case is waiting on.
 */
export async function visitAs(page: Page, email: string, path: string): Promise<void> {
  // The brand holds the screen for two seconds the first time a tab opens DIMS; a test is
  // not a person arriving, so its tab has already seen it (motion.spec.ts holds it on purpose).
  if (!splashed.has(page)) {
    splashed.add(page)
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem('dims.splashed', '1')
      } catch {
        // No storage, no hold to skip.
      }
    })
  }
  const join = path.includes('?') ? '&' : '?'
  await page.goto(`${path}${join}devUser=${encodeURIComponent(email)}`)
  await page.waitForSelector('main, .pane, .wrap', { timeout: 20_000 })
  // `aria-busy` is the screen's own word for "still asking". Where a screen
  // does not set it there is nothing to wait for.
  const busy = page.locator('[aria-busy="true"]')
  if (await busy.count()) await busy.first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => undefined)
}

/**
 * Wait until the page has stopped moving, before measuring where anything is.
 *
 * Every assertion about geometry - two ends on one line, a box inside its
 * card, a title wider than one letter - is read off a layout that is still
 * settling. The web fonts arrive after first paint and shift every baseline
 * when they do, which is a flake that looks exactly like the bug it is meant
 * to catch: one run says the two ends are eleven pixels apart, the next says
 * nought.
 */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
}

/** One call to the API as somebody, for arranging state a spec needs. */
export async function api<T>(page: Page, who: Persona, path: string, init?: RequestInit): Promise<T> {
  const response = await page.request.fetch(`/api${path}`, {
    method: (init?.method as 'GET' | 'POST') ?? 'GET',
    headers: { 'x-dims-dev-user': PEOPLE[who], ...(init?.body ? { 'content-type': 'application/json' } : {}) },
    ...(init?.body ? { data: init.body as string } : {}),
  })
  if (!response.ok()) throw new Error(`${path} -> ${response.status()} ${await response.text()}`)
  return (await response.json()) as T
}

export const test = base.extend<{ deskPage: Page }>({
  deskPage: async ({ page }, use) => {
    await page.setExtraHTTPHeaders({ 'x-dims-dev-user': PEOPLE.desk })
    await use(page)
  },
})

export { expect } from '@playwright/test'
