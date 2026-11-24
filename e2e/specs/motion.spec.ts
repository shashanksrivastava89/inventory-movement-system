/**
 * What moves, and only that (24-Sep-2026).
 *
 * The splash holds long enough for the brand to be seen, once per tab. A stage's last verb,
 * once it has landed, sends the branded truck across the screen -- in the dark as well as the
 * light -- and nothing drives for somebody who asked their system for stillness.
 *
 * The flight is exercised on a real Approve press with the decision answered in the browser
 * (`page.route`), so the scenario the other specs stand on stays exactly where it rests.
 */

import { expect, test, type Page } from '@playwright/test'
import { PEOPLE, visit } from '../fixtures/personas'
import { at } from '../fixtures/scenarios'

const SPLASH_MIN_MS = 2200

test.describe('the splash', () => {
  test('holds the brand and the name on the first load of a tab, then gives way', async ({ page }) => {
    await page.goto(`/today?devUser=${encodeURIComponent(PEOPLE.desk)}`)
    const splash = page.locator('.splash')
    await expect(splash).toBeVisible()
    await expect(splash).toContainText('DIMS')
    await expect(splash).toContainText('Demo Inventory Movement System')

    await splash.waitFor({ state: 'detached', timeout: 10_000 })
    // Not before the minimum since the page began, however fast DIMS was ready.
    expect(await page.evaluate(() => performance.now())).toBeGreaterThanOrEqual(SPLASH_MIN_MS)
    expect(await page.evaluate(() => sessionStorage.getItem('dims.splashed'))).toBe('1')
    await expect(page.locator('main')).toBeVisible()
  })
})

/** Answer the decision in the browser: the button, the toast and the truck are real. */
async function approveWithoutWriting(page: Page) {
  const row = at('reviewed')
  await page.route('**/api/approvals/*/decide', (route) =>
    route.fulfill({ json: { requestId: row.requestId, decision: 'APPROVE', challanNumber: 'TSTDEMO/999/26' } }),
  )
  await visit(page, 'approver', `/approvals/${row.taskId}`)
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
}

test.describe('a stage confirmed', () => {
  test('sends the truck across once the approval has landed, and clears the road after', async ({ page }) => {
    await approveWithoutWriting(page)
    await expect(page.getByText('Approved. Challan TSTDEMO/999/26 drawn.')).toBeVisible()
    const truck = page.locator('.flylayer .fly.fly-send')
    await expect(truck).toBeVisible()
    await expect(truck.locator('.dt-pill')).toHaveCount(1)
    // Nothing waited on it: the queue is already open underneath.
    await expect(page).toHaveURL(/\/approvals$/)
    await expect(page.locator('.flylayer')).toHaveCount(0, { timeout: 4_000 })
  })

  test('drives a white cab in the dark and a navy one in the light', async ({ page }) => {
    const cab = () =>
      page.locator('.flylayer .dt-cab').evaluate((node) => getComputedStyle(node).fill)
    await page.emulateMedia({ colorScheme: 'dark' })
    await approveWithoutWriting(page)
    expect(await cab()).toBe('rgb(255, 255, 255)')

    await page.emulateMedia({ colorScheme: 'light' })
    await approveWithoutWriting(page)
    expect(await cab()).toBe('rgb(18, 55, 104)')
  })

  test('stays still for somebody who asked for less movement, and still says what happened', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await approveWithoutWriting(page)
    await expect(page.getByText('Approved. Challan TSTDEMO/999/26 drawn.')).toBeVisible()
    await expect(page.locator('.flylayer')).toHaveCount(0)
  })
})
