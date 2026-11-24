/**
 * Three things Jorja's 25-Sep round asked for, as a person meets them.
 *
 * An approver opens what they decided, from Decided, and reads the decision stamped on the
 * request it was about. Our locations names the office and the "Issuer of Delivery Challan",
 * both editable (nothing is saved here). And a DIMS address pasted into Teams shows the logo
 * and a line, because the page carries whole URLs for them.
 */

import { expect, test } from '@playwright/test'
import { visit } from '../fixtures/personas'

test.describe('what an approver decided', () => {
  test('opens as a record: the decision, stamped on the request it was about', async ({ page }) => {
    await visit(page, 'approver', '/approvals/decided')
    const decision = page.locator('main a.lrow[href^="/approvals/decided/"]').first()
    await expect(decision).toBeVisible()
    await decision.click()

    await expect(page).toHaveURL(/\/approvals\/decided\/[0-9a-f-]{36}$/)
    await expect(page.locator('.reveal').first()).toContainText(/(Approved|Passed on|Sent back|Declined) by .+ on \d{2}-[A-Z][a-z]{2}-\d{4}\./)
    // The request itself, as the decision page showed it.
    await expect(page.locator('.trip').first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Back to what you decided' })).toBeVisible()
  })
})

test.describe('our locations', () => {
  test('name the office and the issuer of the delivery challan, and offer both to change', async ({ page }) => {
    await visit(page, 'desk', '/master-data?tab=locations')
    await expect(page.getByText('Office name').first()).toBeVisible()
    await expect(page.getByText('Issuer of Delivery Challan').first()).toBeVisible()

    await page.getByRole('button', { name: 'Change' }).first().click()
    const sheet = page.locator('.sheet')
    await expect(sheet.getByLabel('Office name')).toBeVisible()
    await expect(sheet.getByLabel('Issuer of Delivery Challan')).not.toHaveValue('')
    await sheet.getByRole('button', { name: 'Leave it as it is' }).click()
    await expect(sheet).toHaveCount(0)
  })
})

test.describe('a DIMS link, pasted somewhere', () => {
  test('shows the logo and says what DIMS is, with whole URLs a preview can follow', async ({ page, baseURL }) => {
    const served = await page.request.get('/today')
    const html = await served.text()
    expect(html).toContain('<meta property="og:title" content="DIMS · Demo Inventory Movement System" />')
    expect(html).toContain(`<meta property="og:image" content="${baseURL}/brand/dims-logo-512.png" />`)
    expect(html).not.toContain('__DIMS_ORIGIN__')

    const logo = await page.request.get('/brand/dims-logo-512.png')
    expect(logo.status()).toBe(200)
    expect(logo.headers()['content-type']).toContain('image/png')
    expect((await page.request.get('/brand/dims-logo-240.png')).status()).toBe(200)
    expect((await page.request.get('/brand/dims-icon.svg')).status()).toBe(200)
  })
})
