/**
 * The approver, on the phone, from an email link, with thirty seconds.
 *
 * This is the persona the PRD is most specific about and the one the product
 * served worst: for a whole release the queue rendered every title as a single
 * letter — "R…", "Arp…" — because the row kept its desktop grid and squeezed
 * the text column to a few pixels while the chips took the width. A check that
 * there was no horizontal overflow passed, because the text was truncated
 * rather than wrapped.
 *
 * So the assertions here are about *legibility*, not about fitting.
 */

import { expect, test } from '@playwright/test'
import { settled, visit } from '../fixtures/personas'
import { at, seeded } from '../fixtures/scenarios'

/**
 * The booking that is waiting on somebody to decide.
 *
 * Named rather than hoped for: this spec used to skip itself when the queue
 * happened to be empty, which on a database nobody had walked through was
 * every run - so the regression test for the release that rendered every
 * title as one letter proved nothing at all.
 */
const WAITING = at('reviewed')

test.describe('waiting on you, at 375', () => {
  test('is readable', async ({ page }) => {
    await seeded(page, WAITING)
    await visit(page, 'approver', '/approvals')

    const rows = page.locator('.lrow')
    await expect(page.locator('.dgrid[data-ready="true"]')).toBeVisible()
    await expect(rows.first(), `${WAITING.id} should be waiting on this approver`).toBeVisible()

    const first = rows.first()
    const title = first.locator('.ttl')
    await expect(title).toBeVisible()
    await settled(page)

    // A reference is twelve characters. Anything under a third of that is the
    // bug coming back.
    const text = (await title.textContent())?.trim() ?? ''
    expect(text.length).toBeGreaterThan(6)
    expect(text).not.toMatch(/^\S{1,2}…?$/)

    // And the column it sits in has room for it.
    const box = await title.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(120)

    // Nothing pushes the page sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(1)
  })

  test('says where it is going', async ({ page }) => {
    await seeded(page, WAITING)
    await visit(page, 'approver', '/approvals')
    const rows = page.locator('.lrow')
    await expect(page.locator('.dgrid[data-ready="true"]')).toBeVisible()
    await expect(rows.first()).toBeVisible()
    await expect(rows.first().locator('.where')).toHaveCount(1)
  })

  test('opens a decision that fits on the screen', async ({ page }) => {
    await seeded(page, WAITING)
    await visit(page, 'approver', '/approvals')
    const rows = page.locator('.lrow')
    await expect(page.locator('.dgrid[data-ready="true"]')).toBeVisible()
    await expect(rows.first()).toBeVisible()

    await rows.first().click()
    await expect(page.locator('.trip, .card').first()).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(1)

    // The itinerary stacks rather than squeezing three columns into 375.
    const trip = page.locator('.trip').first()
    if (await trip.count()) {
      const columns = await trip.evaluate((node) => getComputedStyle(node).gridTemplateColumns)
      expect(columns.split(' ').length).toBe(1)
    }
  })
})
