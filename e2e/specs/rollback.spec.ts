/**
 * Rolling a movement back, from the stop it goes back to.
 *
 * The note from UAT: let the status be clicked, offer "Roll back here", and
 * show everything that will be lost as a warning first. The desk's and IT's;
 * never the requester's. Nothing is rolled back here — each sheet is opened,
 * read and left, because the scenario world is shared.
 */

import { expect, test } from '@playwright/test'
import { at, open } from '../fixtures/scenarios'

/** Arrived, not yet installed: S09. Its first dispatch started the 180-day clock. */
const ARRIVED = at('delivered')

test.describe('rolling back', () => {
  test('offers the desk an earlier stop, and lists what goes before anything goes', async ({ page }) => {
    await open(page, 'desk', ARRIVED, (row) => `/moves/${row.legId}`)
    // Every stop is folded under the worksheet (28-Sep-2026), a press away.
    await page.getByRole('button', { name: 'Every stop' }).click()
    await page.locator('.rail .node', { hasText: 'Picked up' }).click()

    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Roll back here' }).click()
    await expect(sheet.getByText(/The arrival on \d{2}-[A-Z][a-z]{2}-\d{4}\./)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Roll back' })).toBeVisible()
    await sheet.getByRole('button', { name: 'Keep it as it is' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('says in words why a stop cannot be gone back to', async ({ page }) => {
    await open(page, 'desk', ARRIVED, (row) => `/moves/${row.legId}`)
    await page.getByRole('button', { name: 'Every stop' }).click()
    await page.locator('.rail .node', { hasText: 'Approved' }).click()

    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('button', { name: 'Roll back here' })).toBeDisabled()
    await expect(sheet.getByText('The 180-day clock started when this left Chennai, and it never restarts.')).toBeVisible()
  })

  test('is never offered on the requester’s side', async ({ page }) => {
    await open(page, 'requestor', ARRIVED, (row) => `/requests/${row.requestId}`)
    // Their page draws the journey as stops to read, with nothing on them to press.
    await expect(page.locator('.jhead .jsteps li').first()).toBeVisible()
    await expect(page.locator('.rail .node')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Roll back|Undo this/ })).toHaveCount(0)
  })
})
