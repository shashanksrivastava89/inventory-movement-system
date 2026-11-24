/**
 * DIMS keeps the demo inventory (Jorja's notes 4 and 5).
 *
 * The register used to be a file DIMS matched against and could not add to:
 * a unit on the shelf and not on the list was an exception, and a serial typed
 * wrong once meant sending a spreadsheet and waiting. Now every row operation
 * is on Master data, and a file comes in in three steps -- chosen, checked,
 * accepted -- changing nothing until the last.
 *
 * A unit this spec adds is taken off again by the same screen, so a run leaves
 * the inventory as it found it; the audit trail keeps both, as it should.
 */

import { expect, test, type Page } from '@playwright/test'
import { PEOPLE, visit } from '../fixtures/personas'

/** A serial nobody else has, so a rerun never meets its own leftovers. */
const SERIAL = `E2E${Date.now().toString(36).toUpperCase()}`

/** The last number in a piece of text: "1–50 of 371" is 371. */
function numberIn(text: string | null): number {
  const all = text?.match(/\d+/g) ?? []
  return Number(all[all.length - 1] ?? Number.NaN)
}

async function inventory(page: Page) {
  await visit(page, 'desk', '/master-data')
  await expect(page.getByRole('button', { name: 'Add a unit' })).toBeVisible()
}

test.describe('a unit, added and taken off', () => {
  test('goes on the list with a DIMS number, standing at the demo room', async ({ page }) => {
    await inventory(page)
    await page.getByRole('button', { name: 'Add a unit' }).click()

    const sheet = page.locator('.sheet')
    await sheet.getByPlaceholder('Its number or its name').fill('PEEK')
    const choice = sheet.locator('.chips.grid .opt').first()
    await expect(choice).toBeVisible()
    await choice.click()
    await sheet.getByPlaceholder('Blank where it has none: DIMS numbers it').fill(SERIAL)
    await sheet.getByRole('button', { name: 'Add it' }).click()
    await expect(sheet).toHaveCount(0)

    await page.getByPlaceholder('Description, serial, catalogue, asset or DIMS number').fill(SERIAL)
    const row = page.locator('.mtx tbody tr', { hasText: SERIAL })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(/DIMS-\d{5}/)
    await expect(row).toContainText('on the shelf')
  })

  test('comes off again, deleted because it was never booked', async ({ page }) => {
    await inventory(page)
    await page.getByPlaceholder('Description, serial, catalogue, asset or DIMS number').fill(SERIAL)
    const row = page.locator('.mtx tbody tr', { hasText: SERIAL })
    await expect(row).toHaveCount(1)
    await row.getByRole('button', { name: 'Change' }).click()

    await page.locator('.sheet').getByRole('button', { name: 'Take it off the list' }).click()
    const confirm = page.locator('.sheet')
    await expect(confirm).toContainText(`Delete ${SERIAL}?`)
    await confirm.getByRole('button', { name: 'Delete it' }).click()
    await expect(page.locator('.mtx tbody tr', { hasText: SERIAL })).toHaveCount(0)
  })
})

/*
 * 29-Sep-2026: "In Master Data -> add skip to last page" and "Standing filter
 * needed". The table pages on the server, so both are asked of it.
 */
test.describe('the demo inventory, looked through', () => {
  test('narrows to where units are standing', async ({ page }) => {
    await inventory(page)
    const counted = page.locator('.sect').first()
    await expect(counted).toHaveText(/of \d+$/)
    const all = numberIn(await counted.textContent())

    await page.getByRole('combobox', { name: 'Standing' }).selectOption({ label: 'On the shelf' })
    await expect(page).toHaveURL(/standing=AVAILABLE/)
    await expect(counted).not.toHaveText(new RegExp(`of ${all}$`))
    const rows = page.locator('.mtx tbody tr')
    await expect(rows.first()).toBeVisible()
    await expect(rows.filter({ hasNotText: 'on the shelf' })).toHaveCount(0)
  })

  test('reaches its last page in one press, and its first in another', async ({ page }) => {
    await inventory(page)
    const pages = page.getByRole('navigation', { name: 'Pages' })
    // On the first page there is no way back, so none is offered.
    await expect(pages.getByRole('button', { name: 'First page' })).toHaveCount(0)
    await pages.getByRole('button', { name: 'Last page' }).click()
    await expect(page).toHaveURL(/page=\d+/)
    await expect(pages.getByRole('button', { name: 'Last page' })).toHaveCount(0)
    await expect(pages).toContainText(/Page (\d+) of \1/)
    await pages.getByRole('button', { name: 'First page' }).click()
    await expect(page).not.toHaveURL(/page=/)
  })
})

test.describe('a file, brought in', () => {
  test('is checked and changes nothing until it is accepted — and can be said no to', async ({ page }) => {
    const template = await page.request.get('/api/imports/datasets/ASSET_REGISTER/template', {
      headers: { 'x-dims-dev-user': PEOPLE.desk },
    })
    expect(template.ok()).toBe(true)

    await visit(page, 'desk', '/master-data?tab=imports')
    await page.getByRole('button', { name: 'Demo inventory list' }).click()
    await expect(page.locator('.chips .tag', { hasText: 'DIMS Unit No' })).toBeVisible()

    await page.locator('.drop input[type=file]').setInputFiles({
      name: 'register-back.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await template.body(),
    })

    const check = page.locator('.card', { hasText: 'Check it · register-back.xlsx' })
    await expect(check).toBeVisible()
    await expect(check).toContainText('Nothing has changed yet')
    // Sent straight back, it adds nothing, changes nothing and refuses nothing.
    await expect(check.getByRole('button', { name: 'Nothing to accept' })).toBeDisabled()
    await expect(page.locator('.stepper [aria-current="step"]')).toContainText('Check it')

    await check.getByRole('button', { name: 'Discard the file' }).click()
    await expect(check).toHaveCount(0)
    await expect(page.locator('.korow', { hasText: 'register-back.xlsx' }).first()).toContainText('discarded')
  })
})
