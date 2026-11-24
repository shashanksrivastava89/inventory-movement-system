/**
 * The two cues, on the screens that carry them.
 *
 * Where a thing is and what state it is in are the two questions this product
 * is read for, and both of them have been wrong on screen at least once in a
 * way no unit test could see: a pin drawn on a status word, a city that meant
 * three different things depending on the row, and an itinerary whose two ends
 * sat at different heights so the line between them crossed neither.
 */

import { expect, test, type Page } from '@playwright/test'
import { api, settled, visit } from '../fixtures/personas'
import { at, seeded } from '../fixtures/scenarios'

/**
 * Counting is not waiting.
 *
 * `locator.count()` answers immediately with whatever is on the page at that
 * instant, so a screen that fetches and then renders — which is all of them —
 * gives a flaky zero. Every assertion here waits on something first.
 */
async function rowsOf(page: Page) {
  const rows = page.locator('.lrow')
  await expect(rows.first()).toBeVisible()
  return rows
}

/** Open the first row of a list and wait for the page it leads to. */
async function openFirstRow(page: Page): Promise<void> {
  const rows = await rowsOf(page)
  await rows.first().click()
  // The journey head's trip box: both ends as places, the rule between them.
  await expect(page.locator('.tripbox')).toBeVisible()
  await expect(page.locator('.tripbox .where').first()).toBeVisible()
}

test.describe('a queue', () => {
  test('names the place in words on every row, and leads every List row with the kind of place, never coloured', async ({ page }) => {
    // Active requests is All requests' table since 28-Sep-2026: the customer cell names the
    // customer and, pinned, where it is or where it goes.
    await visit(page, 'desk', '/today?tab=all')
    const rows = await rowsOf(page)
    for (const row of (await rows.all()).slice(0, 20)) {
      await expect(row.locator('.g-customer .gmain')).toHaveText(/\w/)
      const where = row.locator('.g-customer .where').first()
      await expect(where.locator('svg')).toHaveCount(1)
      await expect(where).toHaveText(/\w/)
    }

    // The List view's row leads with a glyph for the kind of place -- leaving, at a customer, on the
    // way home, back -- and a place is never coloured: the colour on a row is the state's.
    await page.getByRole('button', { name: 'List', exact: true }).click()
    const listed = page.locator('.dgrid-list .lrow')
    await expect(listed.first()).toBeVisible()
    const colours = new Set<string>()
    for (const row of (await listed.all()).slice(0, 20)) {
      const tile = row.locator('.placetile')
      await expect(tile).toHaveCount(1)
      await expect(tile).toHaveAttribute('title', /\w/)
      await expect(tile.locator('svg')).toHaveCount(1)
      colours.add(await tile.evaluate((node) => getComputedStyle(node).color))
    }
    expect([...colours]).toHaveLength(1)
  })

  test('draws a state as a rectangle with a glyph, never a bare coloured word', async ({ page }) => {
    await visit(page, 'desk', '/instruments')
    const states = page.locator('.state')
    await expect(states.first()).toBeVisible()
    for (const state of (await states.all()).slice(0, 8)) {
      await expect(state.locator('svg')).toHaveCount(1)
      expect((await state.textContent())?.trim().length).toBeGreaterThan(2)
    }
  })
})

/**
 * A unit being packed has no movement of its own until it is dispatched, so the
 * only city custody knew was the shelf it stands on -- and Inventory drew that
 * as its destination: "Being packed · to Chennai" for a box bound for New Delhi
 * (29-Sep-2026). It names where the booking holding it is going: the award's
 * hold (reviewed) and the approval's (approved) alike.
 */
test.describe('a unit being packed', () => {
  for (const stop of ['reviewed', 'approved']) {
    test(`names where its booking is going, in both views (${stop})`, async ({ page }) => {
      const booked = at(stop)
      await seeded(page, booked)
      const request = await api<{ shipTo: { city: string } | null }>(page, 'desk', `/requests/${booked.requestId}`)
      const city = request.shipTo?.city ?? ''
      expect(city, `${booked.id} has no ship-to`).not.toBe('')
      expect(city, `${booked.id} is bound for the shelf's own city, so this cannot tell the two apart`).not.toBe('Chennai')

      await visit(page, 'desk', `/instruments?q=${encodeURIComponent(booked.serialNumber)}`)
      const grid = page.locator('.dgrid.register[data-ready="true"]')
      const unit = grid.locator('.lrow').filter({ hasText: booked.serialNumber })
      await expect(unit).toHaveCount(1)
      await expect(unit.locator('.state')).toHaveText('Being packed')
      const where = unit.locator('.g-where .where')
      await expect(where).toHaveText(`to ${city}`)
      await expect(where).toHaveClass(/\bto\b/)

      await grid.getByRole('button', { name: 'List', exact: true }).click()
      const listed = page.locator('.dgrid.register .dgrid-list .lrow').filter({ hasText: booked.serialNumber })
      await expect(listed.locator('.where')).toHaveText(`to ${city}`)
    })
  }
})

test.describe('an itinerary', () => {
  test('puts its two ends on one line, with the rule between them', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    await openFirstRow(page)
    await settled(page)

    const box = async (selector: string) => {
      const found = await page.locator(selector).first().boundingBox()
      if (!found) throw new Error(`${selector} is not on the page`)
      return found
    }

    const from = await box('.tripbox .tb-end:not(.to) .where')
    const to = await box('.tripbox .tb-end.to .where')
    const rule = await box('.tripbox .tb-rule')

    // One line. A pixel of rounding is fine; twenty is the bug.
    expect(Math.abs(from.y - to.y)).toBeLessThan(2)

    // And the rule runs between the two places rather than past them.
    expect(rule.x).toBeGreaterThan(from.x)
    expect(rule.x + rule.width).toBeLessThan(to.x + to.width + 2)
    const middle = rule.y + rule.height / 2
    expect(middle).toBeGreaterThan(from.y - 12)
    expect(middle).toBeLessThan(from.y + from.height + 12)
  })

  test('colours the origin and the destination differently', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    await openFirstRow(page)
    await settled(page)

    const colour = (selector: string) =>
      page.locator(selector).first().evaluate((node) => getComputedStyle(node).color)

    const from = await colour('.tripbox .tb-end:not(.to) .where')
    const to = await colour('.tripbox .tb-end.to .where')
    expect(from).not.toBe(to)
  })
})

/**
 * What a row is called when it is read out rather than looked at.
 *
 * The two cues carry their meaning in a colour and a glyph, and a glyph says
 * nothing out loud: a journey drawn as "New Delhi → Chennai" reached a screen
 * reader as "New Delhi Chennai", two cities with nothing between them, and a
 * direction drawn with a margin and written without a space came out as
 * "atNew Delhi". Both are invisible to every other check, including axe,
 * which asks whether there is a name and not whether it is a sentence.
 */
test.describe('a row, read out', () => {
  test('says the journey between its two ends, and the word before a place', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    const rows = page.locator('main .lrow')
    await expect(rows.first()).toBeVisible()

    const names = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? node.textContent ?? ''))
    const journeys = names.filter((name) => / to /.test(name))
    expect(journeys.length, `no row read out a journey: ${names.join(' | ')}`).toBeGreaterThan(0)

    // And nothing anywhere runs a direction word into a city name.
    const RUN_TOGETHER = /(^|[^a-zA-Z])(at|to|from)[A-Z]/
    expect(names.filter((name) => RUN_TOGETHER.test(name))).toEqual([])
  })
})
