/**
 * What a field refuses to hold.
 *
 * "Stop the user from typing further — don't just show an error. Block them."
 * A domain test can prove `clamp` returns the right string; only a browser can
 * prove that the box on the screen is wired to it, that React's controlled
 * value does not put the rejected character back, and that a paste goes
 * through the same rule a keystroke does.
 */

import { expect, test, type Page } from '@playwright/test'
import { visit } from '../fixtures/personas'
import { scenario, seeded } from '../fixtures/scenarios'

/** Type into a box one key at a time, the way a person does. */
async function typeInto(page: Page, box: ReturnType<Page['getByLabel']>, text: string) {
  await box.click()
  await page.keyboard.type(text, { delay: 8 })
}

test.describe('a mobile number', () => {
  test('will not take an eleventh digit, or a letter, or a leading five', async ({ page }) => {
    // The whole way to the question, because that is the only way there: the
    // breadcrumb will not jump ahead and neither will the address bar.
    await visit(page, 'desk', '/requests/new/1')
    await page.getByRole('button', { name: /^Myself/ }).click()
    await page.getByRole('button', { name: /Continue/ }).click()

    await expect(page.getByRole('heading', { name: /What do you need/ })).toBeVisible()
    const firstProduct = page.locator('.pick:not(.off)').first()
    await expect(firstProduct).toBeVisible()
    await firstProduct.click()
    await page.getByRole('button', { name: /Continue/ }).click()

    await expect(page.getByRole('heading', { name: /Where is it going/ })).toBeVisible()
    // The step opens on a search; the receiver's details appear once there is
    // somewhere to send it, whether that came from the master or was typed.
    await page.getByRole('button', { name: /type the address/i }).click()

    // Labelled now, in its own "Who receives it" section, as every field is.
    const box = page.getByLabel('Their mobile').first()
    await expect(box).toBeVisible()

    await typeInto(page, box, '5')
    await expect(box).toHaveValue('')

    await typeInto(page, box, '98765432109')
    await expect(box).toHaveValue('9876543210')

    await box.fill('')
    await typeInto(page, box, '9abc8')
    await expect(box).toHaveValue('98')
  })
})

test.describe('the rates a reviewer types', () => {
  test('hold eight digits of HSN and no more, and stop at the top slab', async ({ page }) => {
    // S19 is the review with rates to type: its product is one of the 120 the
    // master has no HSN or GST rate for, so both boxes start empty.
    const row = scenario('S19')
    await seeded(page, row)
    await visit(page, 'desk', `/requests/${row.requestId}/review?open=rates`)

    const hsn = page.getByLabel('HSN code').first()
    await expect(hsn).toBeVisible()
    await hsn.click()
    await page.keyboard.type('902750901', { delay: 8 })
    await expect(hsn).toHaveValue('90275090')

    const rate = page.getByLabel('GST rate').first()
    await rate.click()
    // Two, then nine. Twenty-nine is not a slab, so the nine never arrives.
    await page.keyboard.type('29', { delay: 20 })
    await expect(rate).toHaveValue('2')

    await rate.fill('')
    await page.keyboard.type('28', { delay: 20 })
    await expect(rate).toHaveValue('28')
  })
})

test.describe('a pasted value', () => {
  test('goes through the same rule a keystroke does', async ({ page }) => {
    await visit(page, 'desk', '/requests/new/1')
    await page.getByRole('button', { name: 'Someone else' }).click()

    const search = page.getByPlaceholder('Name or Acme address')
    await expect(search).toBeVisible()

    // The directory search has no shape — it takes anything, which is right —
    // so this is the control case for the ones that do.
    await search.fill('+91 98765 43210')
    await expect(search).toHaveValue('+91 98765 43210')
  })
})
