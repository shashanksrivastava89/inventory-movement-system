/**
 * The case page (notes 15 and 16, then the canvas after the 25-Sep review).
 *
 * It opened on the one movement in flight and folded the rest into a list of
 * rails; the itineraries drew two cities and two names; then it was two panes,
 * then Now as cards over The record. Since 28-Sep-2026 it is the journey head
 * -- the instrument, its status, both ends whole and every stop -- then the
 * three clocks beside what the requester is told, the movements as a table
 * with one row per challan, and The record in tabs. S16 has been out and is on
 * its way home, so it has two movements and a history to read.
 */

import { expect, test } from '@playwright/test'
import { at, open } from '../fixtures/scenarios'

const HOME = at('returnDispatched')

test.describe('a case', () => {
  test('opens on its journey, with both ends whole, every stop and three clocks', async ({ page }) => {
    await open(page, 'desk', HOME, (row) => `/cases/${row.caseId}`)
    const head = page.locator('.jhead')
    await expect(head.locator('.jsteps li').first()).toBeVisible()

    // Both ends carry a pin code, not only a city.
    const ends = head.locator('.tripbox .tb-end')
    await expect(ends).toHaveCount(2)
    for (const end of await ends.all()) await expect(end).toContainText(/\d{6}/)

    await expect(page.locator('.clocktable .ct-name b')).toHaveText(['Promise', 'Purpose', 'GST limit'])
    await expect(page.locator('.told .ct-title')).toContainText('what they are told')
  })

  test('lists one movement per challan, each with its stops a press away', async ({ page }) => {
    await open(page, 'desk', HOME, (row) => `/cases/${row.caseId}`)
    const rows = page.locator('.movetable .mt-row:not(.mt-h)')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText(HOME.challanNumber ?? 'no challan')
    await expect(rows.nth(1)).toContainText(HOME.returnChallanNumber ?? 'no challan')
    await expect(rows.nth(1)).toContainText('Return')

    await rows.first().getByRole('button', { name: 'Stops' }).click()
    await expect(page.locator('.movetable .mt-stops .rail')).toBeVisible()
  })

  test('reads The record in tabs, and the record says what happened', async ({ page }) => {
    await open(page, 'desk', HOME, (row) => `/cases/${row.caseId}`)
    const record = page.locator('.case-record')
    await expect(record.getByRole('tab')).toHaveCount(3)
    await record.getByRole('tab', { name: /History/ }).click()
    await expect(page).toHaveURL(/tab=history/)
    const history = record.locator('.history li')
    await expect(history.first()).toBeVisible()
    expect(await history.count()).toBeGreaterThan(3)
    await expect(record.locator('.history')).toContainText('Dispatched')
  })
})
