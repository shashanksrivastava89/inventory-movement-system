/**
 * The form that raises a booking, and the three ways it used to let a person
 * down. Each of these was found by somebody looking at a screen.
 */

import { expect, test } from '@playwright/test'
import { visit } from '../fixtures/personas'

test.describe('the new-request wizard', () => {
  test('asks what is moving before it asks where it is going', async ({ page }) => {
    await visit(page, 'desk', '/requests/new/1')
    const steps = await page.locator('.stepper .seg .txt').allTextContents()
    expect(steps.indexOf('What')).toBeGreaterThan(-1)
    expect(steps.indexOf('What')).toBeLessThan(steps.indexOf('Where'))
  })

  /**
   * The breadcrumb used to be a way round the Continue button: every step was
   * a link, so Send was reachable from the first question and the summary had
   * nothing in it.
   */
  test('will not walk past the Continue button', async ({ page }) => {
    await visit(page, 'desk', '/requests/new/1')

    const send = page.locator('.stepper .seg', { hasText: 'Send' })
    await expect(send).toHaveClass(/locked/)
    await expect(page.getByRole('button', { name: /Continue/ })).toBeDisabled()

    // And the address is not a way round it either.
    await visit(page, 'desk', '/requests/new/7')
    await expect(page.getByRole('heading', { name: /Who is this request for/ })).toBeVisible()
  })

  test('offers people as a list you can see past, not eight checkboxes', async ({ page }) => {
    await visit(page, 'desk', '/requests/new/1')
    await page.getByRole('button', { name: 'Someone else' }).click()
    await page.getByPlaceholder('Name or Acme address').fill('sh')

    const list = page.locator('.picks')
    await expect(list).toBeVisible()
    await expect(list.locator('[role="option"]').first()).toBeVisible()
    await expect(list.locator('[role="checkbox"]')).toHaveCount(0)

    // Capped, so the rest of the form is still on the screen underneath it.
    const box = await list.boundingBox()
    expect(box?.height ?? 0).toBeLessThanOrEqual(280)
    await expect(page.getByRole('button', { name: /Continue/ })).toBeInViewport()
  })

  /**
   * The catalogue is the first question now, so it cannot rank against a
   * destination — and it used to read one anyway, out of a form held in the
   * tab from a session somebody abandoned days before.
   */
  test('does not read an answer from a later step', async ({ page }) => {
    await visit(page, 'desk', '/requests/new/1')
    await page.getByRole('button', { name: /^Myself/ }).click()
    await page.getByRole('button', { name: /Continue/ }).click()

    await expect(page.getByRole('heading', { name: /What do you need/ })).toBeVisible()
    await expect(page.locator('.sub')).toHaveText(/nearest Chennai first/i)
  })
})
