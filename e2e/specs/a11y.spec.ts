/**
 * The four screens the product is actually used on, against axe.
 *
 * Serious and critical only. A page full of "moderate" advisories is a page
 * nobody reads, and the two levels that are left are the ones that stop
 * somebody working: a control with no name, a contrast a person cannot read,
 * a heading order that makes a screen reader's outline a lie.
 *
 * Every rule this suppresses is named with a reason. There are none yet.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { visit } from '../fixtures/personas'

const SERIOUS = ['serious', 'critical']

async function scan(page: import('@playwright/test').Page) {
  /*
   * Measure what stays, not what is arriving.
   *
   * A list fades in when its rows land, and axe measuring contrast halfway
   * through a fade reported every word on it — ninety-four of them, the day
   * the requestor's list began opening on everything. Spinners run forever,
   * so only the animations that end are waited for.
   */
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((one) => one.effect?.getTiming().iterations !== Infinity)
        .map((one) => one.finished.catch(() => undefined)),
    ),
  )
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return results.violations
    .filter((one) => SERIOUS.includes(one.impact ?? ''))
    .map((one) => `${one.id} (${one.impact}) × ${one.nodes.length}: ${one.nodes[0]?.target.join(' ')}`)
}

test.describe('nothing serious', () => {
  test('on the desk this morning', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    // The rows, not the tools: an empty grid scanned clean is a skip, not a pass.
    await expect(page.locator('.dgrid[data-ready="true"] .lrow').first()).toBeVisible()
    expect(await scan(page)).toEqual([])
  })

  test('on a movement', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    const rows = page.locator('.lrow')
    await expect(rows.first()).toBeVisible()
    await rows.first().click()
    // The journey head: the title, the status, both ends and every stop.
    await expect(page.locator('.jhead .jsteps')).toBeVisible()
    expect(await scan(page)).toEqual([])
  })

  test('on the first question of a booking', async ({ page }) => {
    await visit(page, 'desk', '/requests/new/1')
    await expect(page.locator('.stepper')).toBeVisible()
    expect(await scan(page)).toEqual([])
  })

  test("on the requestor's own list", async ({ page }) => {
    await visit(page, 'requestor', '/requests')
    // The rows, not the tiles: an empty page scanned clean is a skip, not a pass. The table first,
    // as every grid opens since 28-Sep-2026, then the cards a press away.
    const home = page.locator('.dgrid.homeorders[data-ready="true"]')
    await expect(home.locator('.dgrid-box .lrow').first()).toBeVisible()
    expect(await scan(page)).toEqual([])
    await home.getByRole('button', { name: 'List', exact: true }).click()
    await expect(home.locator('.order').first()).toBeVisible()
    expect(await scan(page)).toEqual([])
  })
})
