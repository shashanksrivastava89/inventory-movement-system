/**
 * A declined booking's way on is a changed one (29-Sep-2026: "Enable Clone
 * request option in all requests/active requests -> individual request page |
 * Specially When request is turned down by approver").
 *
 * On a declined request, Clone request is the page's one button, for its
 * requester and for the desk alike; elsewhere it is there and quieter. The
 * specs open the sheet and say no to it, so the scenario world is left as it
 * was found.
 */

import { expect, test } from '@playwright/test'
import { open, scenario, whose } from '../fixtures/scenarios'

/** Declined, with the reason: S21. */
const DECLINED = scenario('S21')

test.describe('a declined booking', () => {
  test('offers its requester a clone as the page’s one button', async ({ page }) => {
    await open(page, whose(DECLINED), DECLINED, (row) => `/requests/${row.requestId}`)
    const clone = page.locator('.foot .cta', { hasText: 'Clone request' })
    await expect(clone).toBeVisible()
    await clone.click()
    const sheet = page.locator('.sheet')
    await expect(sheet).toContainText('Clone this request?')
    await sheet.getByRole('button', { name: 'Not now' }).click()
    await expect(sheet).toHaveCount(0)
  })

  test('offers the desk the same, on the request’s own page', async ({ page }) => {
    await open(page, 'desk', DECLINED, (row) => `/requests/${row.requestId}/review`)
    const clone = page.locator('.foot .cta', { hasText: 'Clone request' })
    await expect(clone).toBeVisible()
    await clone.click()
    const sheet = page.locator('.sheet')
    await expect(sheet).toContainText(`Clone ${DECLINED.requestRef}?`)
    await sheet.getByRole('button', { name: 'Not now' }).click()
    await expect(sheet).toHaveCount(0)
  })
})
