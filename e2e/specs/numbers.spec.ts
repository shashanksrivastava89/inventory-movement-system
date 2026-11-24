/**
 * Starting a challan series where the paper book stopped.
 *
 * The note from UAT: let the Forward and Return series continue from the
 * paper's number, in the paper's format, with the conflicts said out loud.
 * Master data › Challan numbers asks what number, shows it as a challan would
 * carry it, then lists every number DIMS issued below it before anything is
 * done — and voiding those is IT's. Nothing is started here: each sheet is
 * opened, read and left, because applying a start would renumber every
 * challan in the shared scenario world.
 */

import { expect, test } from '@playwright/test'
import { visit, visitAs } from '../fixtures/personas'

/** Sales Admin and nothing else: may start a series, may not void a number. */
const DESK_ONLY = 'gogan.boylan@example.com'

test.describe('challan numbers', () => {
  test('shows where each series stands, and the number as it will print while it is typed', async ({ page }) => {
    await visit(page, 'desk', '/master-data?tab=numbers')
    await expect(page.getByText('Forward challans', { exact: true })).toBeVisible()
    await expect(page.getByText('Return challans', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Set it' }).first().click()
    const sheet = page.getByRole('dialog')
    // Opened on the series as it stands, which changes nothing, so the verb waits.
    await expect(sheet.getByRole('button', { name: 'See what it does' })).toBeDisabled()

    const number = sheet.getByRole('textbox', { name: 'Next number' })
    await number.fill('0103')
    // A running number has no leading nought: the box keeps 103.
    await expect(number).toHaveValue('103')
    await sheet.getByRole('button', { name: '4', exact: true }).click()
    await expect(sheet.getByText(/The next challan will read/)).toContainText(/\/0103\/\d{2}$/)

    await sheet.getByRole('button', { name: 'See what it does' }).click()
    const plan = page.getByRole('dialog')
    await expect(plan.getByText(/^Continue from .*\/0103\/\d{2}\?$/)).toBeVisible()
    // Every forward challan the scenarios drew is below 103: each is named before anything is done.
    await expect(plan.locator('.wall').first()).toContainText(/Reissued as|Voided/)
    await expect(plan.getByRole('button', { name: 'Void them and start' })).toBeDisabled()
    await plan.getByRole('button', { name: 'Keep it as it is' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('leaves voiding to IT, in the server’s words beside the verb', async ({ page }) => {
    await visitAs(page, DESK_ONLY, '/master-data?tab=numbers')
    await page.getByRole('button', { name: 'Set it' }).first().click()
    await page.getByRole('dialog').getByRole('textbox', { name: 'Next number' }).fill('500')
    await page.getByRole('dialog').getByRole('button', { name: 'See what it does' }).click()

    const plan = page.getByRole('dialog')
    await plan.getByRole('textbox', { name: 'Why here?' }).fill('The paper book is at 500')
    await expect(plan.getByRole('button', { name: 'Void them and start' })).toBeDisabled()
    await expect(plan.getByText('Voiding numbers DIMS has issued is for IT to do.')).toBeVisible()
    await plan.getByRole('button', { name: 'Keep it as it is' }).click()
  })
})
