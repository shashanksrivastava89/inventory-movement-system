/**
 * A refusal is said out loud, beside the button it belongs to.
 *
 * Never hidden, never a tooltip, and in the server's own words — the
 * transition table writes those for the person who pressed the button, and a
 * screen that rewords one makes itself disagree with the refusal that follows.
 *
 * Each of these is a wall somebody meets on an ordinary day, and each is a
 * seeded case resting exactly against it.
 */

import { expect, test } from '@playwright/test'
import { PEOPLE, visit } from '../fixtures/personas'
import { at, open, scenario, seeded } from '../fixtures/scenarios'

test.describe('a wall on the desk', () => {
  /**
   * The docket goes before the wheels do. It used to be worse than a refusal:
   * a toast said "send the docket next" while the page's own next card said
   * "record the e-way bill number", because two hand-written tables disagreed.
   */
  test('says what the dispatch waits on as the state of its line, and offers the step that clears it', async ({ page }) => {
    const row = at('ewayRecorded')
    await open(page, 'desk', row, (one) => `/moves/${one.legId}`)

    // The worksheet (28-Sep-2026): a gate is the state of a line, in words, rather than a
    // disabled button with a reason somewhere beside it.
    const dispatch = page.locator('.wline', { has: page.locator('.wl-label', { hasText: 'Dispatch' }) })
    await expect(dispatch).toContainText('After the docket')
    await expect(dispatch.getByRole('button')).toHaveCount(0)

    const docket = page.locator('.wline', { has: page.locator('.wl-label', { hasText: 'Docket' }) })
    await expect(docket.getByRole('button', { name: 'Compose and send' })).toBeEnabled()
  })

})

test.describe('the e-way bill', () => {
  /*
   * The scenarios move a ₹5,000 unit, under the threshold, so none of them owes
   * a bill. The threshold is lowered for this one test and put back as found —
   * it is configuration, which is the point of reading it rather than the value.
   */
  let threshold = '50000'
  const asIT = { 'x-dims-dev-user': 'shashank_srivastava@example.com' }

  test.beforeAll(async ({ request }) => {
    const settings = await request.get('/api/reference/settings', { headers: asIT })
    threshold = String(((await settings.json()) as { ewayBillThreshold: string }).ewayBillThreshold)
    const lowered = await request.post('/api/admin/settings', {
      headers: asIT,
      data: { key: 'EWAY_BILL_THRESHOLD', value: '1000' },
    })
    expect(lowered.ok()).toBe(true)
  })

  test.afterAll(async ({ request }) => {
    await request.post('/api/admin/settings', { headers: asIT, data: { key: 'EWAY_BILL_THRESHOLD', value: threshold } })
  })

  /**
   * Part B follows the number by a day or two (28-Sep-2026), so the number
   * alone moves the booking on and the paper is attached now or later. A
   * number that is not twelve digits is still refused beside the box.
   * Nothing is recorded.
   */
  test('is taken with its number, the paper now or later', async ({ page }) => {
    const row = at('pickupBooked')
    await open(page, 'desk', row, (one) => `/moves/${one.legId}`)
    const eway = page.locator('.wline', { has: page.locator('.wl-label', { hasText: 'E-way bill' }) })
    await eway.getByRole('button', { name: 'Record' }).click()

    const sheet = page.getByRole('dialog')
    await sheet.getByRole('textbox', { name: 'E-way bill number' }).fill('1234567')
    await expect(sheet.getByRole('button', { name: 'Record it' })).toBeDisabled()
    await sheet.getByRole('textbox', { name: 'E-way bill number' }).fill('123456789012')
    await expect(sheet.getByRole('button', { name: 'Record it' })).toBeEnabled()
    await expect(sheet.getByText('Part B often comes later.', { exact: false })).toBeVisible()
    // Leaving with a number typed asks first, and discarding records nothing.
    await sheet.getByRole('button', { name: 'Not yet' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard it' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})

test.describe('a review with more than one wall', () => {
  /**
   * The CTA named one wall at a time, so a reviewer discovered them one press
   * apart: open the papers, then find there is no rate, then find the pickup
   * is half answered. The tiles knew all four the whole time.
   */
  test('names the walls behind the first one, not just the first', async ({ page }) => {
    const row = scenario('S19')
    await open(page, 'desk', row, (one) => `/requests/${one.requestId}/review`)

    const pass = page.getByRole('button', { name: /^Pass/ })
    await expect(pass).toBeVisible()
    await expect(pass).toBeDisabled()
    await expect(page.locator('main')).toContainText(/Open every paper first/)

    // And what is waiting after that one is said now rather than discovered.
    await expect(page.locator('main')).toContainText(/AND AFTER THAT/i)
    await expect(page.locator('main')).toContainText(/HSN code and GST rate/)
  })
})

test.describe("somebody else's booking", () => {
  /**
   * A thing that is not yours is not there. The API answers 404 rather than
   * 403 on purpose — a refusal that says "you may not read CASE-2026-0023"
   * has already told you CASE-2026-0023 exists.
   */
  test('is not found, rather than refused', async ({ page }) => {
    const theirs = scenario('S10')
    expect(theirs.openAs, 'S10 is the one raised for somebody else').toBe(PEOPLE.holder)
    await seeded(page, theirs)

    await visit(page, 'requestor', `/requests/${theirs.requestId}`)
    await expect(page.locator('main')).toContainText(/could not be (opened|found)/i)
    // And nothing of theirs leaks onto the page.
    await expect(page.locator('main')).not.toContainText(theirs.serialNumber)
  })
})

test.describe('an onward move with nowhere to go', () => {
  test('will not run, and says what is missing', async ({ page }) => {
    const row = at('released')
    await open(page, 'desk', row, (one) => `/cases/${one.caseId}/move`)

    const raise = page.getByRole('button', { name: /Raise the onward move/ })
    await expect(raise).toBeVisible()
    await expect(raise).toBeDisabled()
    await expect(page.locator('main')).toContainText(/Pick who it goes to next/)

    // The itinerary says so too: one end known, the other still open.
    await expect(page.locator('.trip')).toContainText(/Not chosen yet/)
  })
})
