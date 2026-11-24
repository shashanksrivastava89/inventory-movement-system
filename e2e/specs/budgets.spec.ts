/**
 * What a screen costs to open.
 *
 * Today once fetched the two big lists six times each on a cold load, because
 * the counts provider called the API directly — outside the cache — inside an
 * effect keyed on the cache's own version counter, which every fetch bumped.
 * Nothing was broken; it was just four times the work, and the only way to
 * notice is to count.
 *
 * The numbers are ceilings with room in them, not targets. A budget that fails
 * on a fair change is a budget somebody raises without reading.
 */

import { expect, test, type Page, type Request } from '@playwright/test'
import { visit } from '../fixtures/personas'

function watch(page: Page): { urls: string[] } {
  const urls: string[] = []
  page.on('request', (request: Request) => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/')) urls.push(url.pathname + url.search)
  })
  return { urls }
}

test.describe('opening a screen', () => {
  test('asks the API a handful of times, and asks nothing twice', async ({ page }) => {
    const seen = watch(page)
    await visit(page, 'desk', '/today')
    await expect(page.locator('.dgrid[data-ready="true"]')).toBeVisible()
    await page.waitForTimeout(1_200)

    expect(seen.urls.length, `Today asked for:\n  ${seen.urls.join('\n  ')}`).toBeLessThanOrEqual(8)

    const twice = seen.urls.filter((url, at) => seen.urls.indexOf(url) !== at)
    expect(twice, 'the same URL, more than once, on one load').toEqual([])
  })

  test("the requestor's list is cheaper still", async ({ page }) => {
    const seen = watch(page)
    await visit(page, 'requestor', '/requests')
    // A requester's home opens on its table, as every grid does (28-Sep-2026).
    await expect(page.locator('.dgrid.homeorders[data-ready="true"] .lrow').first()).toBeVisible()
    await page.waitForTimeout(1_200)

    expect(seen.urls.length, `The hub asked for:\n  ${seen.urls.join('\n  ')}`).toBeLessThanOrEqual(6)
    expect(seen.urls.filter((url, at) => seen.urls.indexOf(url) !== at)).toEqual([])
  })

  /**
   * A tab nobody is looking at asks for nothing. The bell used to poll every
   * thirty seconds whether the window was on screen or in a pile behind four
   * others.
   */
  test('asks for nothing while nobody is looking', async ({ page, context }) => {
    await visit(page, 'desk', '/today')
    await expect(page.locator('.dgrid[data-ready="true"]')).toBeVisible()
    await page.waitForTimeout(1_000)

    const hidden = await context.newPage()
    await hidden.goto('about:blank')
    await hidden.bringToFront()

    const seen = watch(page)
    await hidden.waitForTimeout(8_000)
    await hidden.close()

    expect(seen.urls, 'asked for while the tab was hidden').toEqual([])
  })
})

/**
 * What a screen costs to *load*, as against to open.
 *
 * One bundle of 461 KB shipped the whole desk — the audit log, the chase
 * board, the master data tables — to a salesperson who has none of those
 * screens in their sidebar and cannot open them. Every screen is fetched when
 * somebody goes to it now, and the library is a chunk of its own so it
 * outlives a deployment in a cache.
 *
 * Measured as bytes over the wire for the scripts a cold load actually pulls,
 * which is the number a person on a train experiences. The ceilings have room
 * in them; a budget that fails on a fair change is a budget somebody raises
 * without reading.
 */
function scriptBytes(page: Page) {
  /*
   * Weighed, not asked about.
   *
   * The first version read `content-length`, which this server does not send —
   * so the total was nought and the budget passed at `< 1 KB`, which is a
   * green test measuring nothing. The body is the only number that cannot
   * lie about itself.
   */
  const weighing: Promise<{ name: string; bytes: number }>[] = []
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (!path.endsWith('.js')) return
    weighing.push(
      response
        .body()
        .then((body) => ({ name: path, bytes: body.length }))
        .catch(() => ({ name: path, bytes: 0 })),
    )
  })

  return async () => {
    const weighed = await Promise.all(weighing)
    return {
      kb: Math.round(weighed.reduce((sum, one) => sum + one.bytes, 0) / 1024),
      files: weighed.map((one) => `${one.name} ${Math.round(one.bytes / 1024)}k`),
    }
  }
}

test.describe('what a screen costs to load', () => {
  test("sends a requestor nothing of the desk's", async ({ page }) => {
    const weigh = scriptBytes(page)
    await visit(page, 'requestor', '/requests')
    // A requester's home opens on its table, as every grid does (28-Sep-2026).
    await expect(page.locator('.dgrid.homeorders[data-ready="true"] .lrow').first()).toBeVisible()
    await page.waitForTimeout(600)
    const script = await weigh()

    // It really was weighed: a nought here is the measurement failing, not the
    // bundle disappearing.
    expect(script.kb, 'nothing was weighed').toBeGreaterThan(50)
    expect(script.kb, `the requestor's hub pulled ${script.files.join(' · ')}`).toBeLessThan(420)

    // And none of the seven look-up screens Settings can hide.
    const bench = /Ageing|Chase|Bottlenecks|Audit|Mailbox|Dockets|Map-/
    expect(script.files.filter((name) => bench.test(name))).toEqual([])
  })

  test('keeps the library in a chunk of its own, so a deploy does not evict it', async ({ page }) => {
    const weigh = scriptBytes(page)
    await visit(page, 'desk', '/today')
    await expect(page.locator('.dgrid[data-ready="true"]')).toBeVisible()
    const script = await weigh()

    expect(script.files.some((name) => /react-/.test(name)), script.files.join(' · ')).toBe(true)
  })
})
