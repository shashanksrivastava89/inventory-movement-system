/**
 * The register adds up, and every screen that counts it says the same numbers
 * (29-Sep-2026: Inventory said "28 out" over an Out list of 27 rows -- "numbers
 * must match across - no inconsistency please").
 *
 * One rule classifies a unit by its custody (`domain/register.ts`, the same on
 * both sides): on the shelf, out (being packed, on the road, at a customer) or
 * out of action. Inventory counts its heading and lenses from its own rows by
 * it, the map counts units by it, and Master data's Standing filter asks the
 * database for it. These specs read each screen as a person would and hold the
 * numbers to each other.
 */

import { expect, test, type Page } from '@playwright/test'
import { visit } from '../fixtures/personas'

/** The number a phrase stands beside -- "9 at customers" is 9 -- and 0 where the phrase is not said. */
function numberBefore(text: string, phrase: string): number {
  const found = new RegExp(`(\\d+) ${phrase}`).exec(text)
  return found ? Number(found[1]) : 0
}

interface Register {
  readonly total: number
  readonly shelf: number
  readonly out: number
  readonly blocked: number
  readonly packing: number
  readonly road: number
  readonly customer: number
}

/** Inventory's heading and the line under it, read. */
async function register(page: Page): Promise<Register> {
  await visit(page, 'desk', '/instruments?status=all')
  await expect(page.locator('.dgrid.register[data-ready="true"] .lrow').first()).toBeVisible()
  const head = (await page.locator('.dec-head h1').textContent()) ?? ''
  const sub = (await page.locator('.dec-head .sub').first().textContent()) ?? ''
  return {
    total: numberBefore(sub, 'in the register'),
    shelf: numberBefore(head, 'on the shelf'),
    out: numberBefore(head, 'out\\.'),
    blocked: numberBefore(head, 'out of action'),
    packing: numberBefore(sub, 'being packed'),
    road: numberBefore(sub, 'on the road'),
    customer: numberBefore(sub, 'at (?:a customer|customers)'),
  }
}

test.describe('the register', () => {
  test('adds up: the shelf, what is out and what is out of action make the whole', async ({ page }) => {
    const count = await register(page)
    expect(count.total).toBeGreaterThan(0)
    expect(count.shelf + count.out + count.blocked).toBe(count.total)
    expect(count.packing + count.road + count.customer).toBe(count.out)
  })

  test('says one count in its heading, on each lens and in each list', async ({ page }) => {
    const count = await register(page)
    const expected: Record<string, number> = {
      Out: count.out,
      'On the shelf': count.shelf,
      'Out of action': count.blocked,
      All: count.total,
    }
    const grid = page.locator('.dgrid.register[data-ready="true"]')
    for (const [lens, n] of Object.entries(expected)) {
      const chip = page.getByRole('button', { name: new RegExp(`^${lens} · \\d+$`) })
      await expect(chip).toHaveText(`${lens} · ${n}`)
      await chip.click()
      await expect(chip).toHaveAttribute('aria-pressed', 'true')
      await expect(grid.locator('.count')).toHaveText(new RegExp(`^${n} rows?$`))
    }
  })

  test('counts a category the way Master data does', async ({ page }) => {
    await visit(page, 'desk', '/instruments?status=all')
    const grid = page.locator('.dgrid.register[data-ready="true"]')
    await expect(grid.locator('.lrow').first()).toBeVisible()
    await grid.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Accessories' })
    await expect(grid.locator('.count')).toHaveText(/^\d+ of \d+$/)
    const accessories = Number(((await grid.locator('.count').textContent()) ?? '').match(/^(\d+)/)?.[1])
    expect(accessories).toBeGreaterThan(0)

    await visit(page, 'desk', '/master-data?lens=accessories')
    await expect(page.locator('.sect').first()).toHaveText(new RegExp(`of ${accessories}$`))
  })
})

test.describe('every screen that counts it', () => {
  test('Where things are says Inventory’s numbers, unit for unit', async ({ page }) => {
    const count = await register(page)
    await visit(page, 'desk', '/map')
    const head = page.locator('.dec-head h1')
    await expect(head).not.toHaveText('Where things are.')
    const said = (await head.textContent()) ?? ''
    expect(numberBefore(said, 'at (?:a customer|customers)')).toBe(count.customer)
    expect(numberBefore(said, 'on the road')).toBe(count.road)
    expect(said).not.toMatch(/with no open case/)

    const shelf = (await page.locator('.dec-head .sub').first().textContent()) ?? ''
    expect(numberBefore(shelf, 'on the \\w+ shelf')).toBe(count.shelf)
    expect(numberBefore(shelf, 'being packed')).toBe(count.packing)
    expect(numberBefore(shelf, 'out of action')).toBe(count.blocked)

    // One row a unit: the list holds everything the heading counts.
    const list = page.locator('.dgrid.whereabouts[data-ready="true"]')
    await expect(list.locator('.count')).toHaveText(new RegExp(`^${count.customer + count.road} rows?$`))
  })

  test('Master data’s Standing filter counts what Inventory counts', async ({ page }) => {
    const count = await register(page)
    await visit(page, 'desk', '/master-data')
    const counted = page.locator('.sect').first()
    await expect(counted).toHaveText(new RegExp(`of ${count.total}$`))

    const standing = page.getByRole('combobox', { name: 'Standing' })
    for (const [label, n] of [
      ['On the shelf', count.shelf],
      ['Out', count.out],
      ['Out · being packed', count.packing],
      ['Out · on the road', count.road],
      ['Out · at a customer', count.customer],
    ] as const) {
      await standing.selectOption({ label })
      await expect(counted, label).toHaveText(n ? new RegExp(`of ${n}$`) : /Nothing/)
    }
  })
})
