/**
 * Bottlenecks has no dead clicks (24-Sep-2026: "% working is a dead click").
 *
 * The Working figure was a div dressed as the two tiles beside it that filter, and every
 * instrument under it was a button with a chevron and nothing behind it. A thing that looks
 * pressable does something here, and a thing that does nothing does not look pressable.
 */

import { expect, test } from '@playwright/test'
import { visit } from '../fixtures/personas'

test('the Working figure filters the list, like the tiles beside it', async ({ page }) => {
  await visit(page, 'desk', '/bottlenecks')
  const working = page.locator('button.tile', { hasText: 'Working' })
  await expect(working).toBeVisible()
  await working.click()
  await expect(working).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/units=working/)
  const rows = page.locator('[aria-label="Instrument by instrument"] .lrow')
  await expect(rows.first()).toBeVisible()
  // Every one of them has worked: a day installed at a customer is what the figure counts.
  for (const row of (await rows.all()).slice(0, 5)) await expect(row).toContainText(/\d+%/)
})

test('an instrument opens as itself on Inventory, and nothing is a button that does nothing', async ({ page }) => {
  await visit(page, 'desk', '/bottlenecks')
  const units = page.locator('[aria-label="Instrument by instrument"] a.lrow')
  await expect(units.first()).toBeVisible()
  await expect(units.first()).toHaveAttribute('href', /^\/instruments\?q=DIMS-\d{5}&status=all$/)

  // A row with nowhere to go is a still row now, not a button with a chevron.
  const deadButtons = await page.locator('button.lrow').evaluateAll((nodes) =>
    nodes.filter((node) => {
      const props = Object.entries(node).find(([key]) => key.startsWith('__reactProps'))?.[1] as
        | { onClick?: unknown }
        | undefined
      return !props?.onClick
    }).length,
  )
  expect(deadButtons).toBe(0)

  // The least used are mostly on the shelf, and Inventory opens on what is out: under All,
  // the unit is there to be seen.
  await units.first().click()
  await expect(page).toHaveURL(/\/instruments\?q=DIMS-\d{5}&status=all/)
  await expect(page.locator('main .lrow')).toHaveCount(1)
})
