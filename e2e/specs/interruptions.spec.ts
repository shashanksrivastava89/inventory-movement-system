/**
 * The faults that make a product feel broken rather than wrong.
 *
 * All three of these shipped, none of them could fail a unit test, and each
 * was found by one person pressing one thing: a paper that opened behind the
 * sheet that opened it, a page that would not scroll again afterwards, and a
 * panel that vanished from under the cursor at the first character typed.
 */

import { expect, test } from '@playwright/test'
import { settled, visit } from '../fixtures/personas'
import { scenario, seeded } from '../fixtures/scenarios'

/**
 * The review with work in it.
 *
 * S19 is booked against a product the rate master has never covered, so the
 * reviewer has to type the HSN code and the GST rate before a challan can be
 * drawn. These two specs used to hunt for such a request among whatever was on
 * the database, and skip when they found none - which was about half of all
 * runs, and a suite that quietly skips its best assertions is worse than one
 * that fails.
 */
const RATES = scenario('S19')

test.describe('two layers of sheet', () => {
  test('puts the paper in front of the sheet that opened it, and gives the scroll back', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    const rows = page.locator('.lrow')
    await expect(rows.first()).toBeVisible()
    await rows.first().click()
    // Every stop is folded under the worksheet (28-Sep-2026) and a press away.
    await page.getByRole('button', { name: 'Every stop' }).click()
    await expect(page.locator('.rail .node.open').first()).toBeVisible()

    const before = await page.evaluate(() => document.documentElement.scrollTop)

    // A stop on the route opens a sheet; a paper on that stop opens the viewer.
    await page.locator('.rail .node.open').first().click()
    const sheet = page.locator('.backdrop')
    await expect(sheet.first()).toBeVisible()

    const paper = page.locator('.sheet .linkbtn').first()
    if (await paper.count()) {
      await paper.click()
      const layers = await page
        .locator('.backdrop')
        .evaluateAll((nodes) => nodes.map((node) => Number(getComputedStyle(node).zIndex)))
      expect(layers.length).toBeGreaterThan(1)
      // Whatever opened last is in front of whatever opened first.
      expect(Math.max(...layers)).toBeGreaterThan(Math.min(...layers))
      await page.keyboard.press('Escape')
    }
    await page.keyboard.press('Escape')

    await expect(page.locator('.backdrop')).toHaveCount(0)
    const overflow = await page.evaluate(() => document.body.style.overflow)
    expect(overflow).toBe('')

    await page.mouse.wheel(0, 400)
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.scrollTop))
      .toBeGreaterThan(before)
  })
})

test.describe('the review panel', () => {
  /**
   * Which tile is open was recomputed on every render, so filling in the GST
   * rate turned the rates tile green, moved the fallback along to Pickup and
   * unmounted the panel the cursor was sitting in — at the first character.
   */
  test('stays on the tile the cursor is in', async ({ page }) => {
    await seeded(page, RATES)
    await visit(page, 'desk', `/requests/${RATES.requestId}/review?open=rates`)
    const hsn = page.getByLabel('HSN code').first()
    await expect(hsn).toBeVisible()

    await hsn.fill('12345678')
    await page.getByLabel('GST rate').first().fill('12')

    const why = page.getByPlaceholder('What the master has wrong.').first()
    await why.click()
    await why.type('Newer')

    await expect(why).toHaveValue('Newer')
    await expect(why).toBeFocused()
    await expect(page.locator('.bucket[aria-pressed="true"]')).toContainText('Rates')
  })

  /** The GST box was drawn outside its cell, and off the card. */
  test('keeps its rate boxes inside the card', async ({ page }) => {
    await seeded(page, RATES)
    await visit(page, 'desk', `/requests/${RATES.requestId}/review?open=rates`)
    const input = page.getByLabel('GST rate').first()
    await expect(input).toBeVisible()
    await settled(page)

    const cell = await input.boundingBox()
    const card = await input.locator('xpath=ancestor::div[contains(@class,"card")][1]').boundingBox()
    expect((cell?.x ?? 0) + (cell?.width ?? 0)).toBeLessThanOrEqual((card?.x ?? 0) + (card?.width ?? 0))
  })
})
