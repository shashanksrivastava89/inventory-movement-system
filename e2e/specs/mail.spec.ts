/**
 * Every mail DIMS composes can leave by being pasted into Outlook.
 *
 * Until DIMS sends through Graph, that is how they all leave — Jorja's notes
 * from UAT: the docket for Murugan, who is not at Acme and could not be
 * named; the pickup request, which only printed. What a copy puts on the
 * clipboard is `ui/CopyMail.dom.test.tsx`'s to check, because the HTML goes
 * to Outlook and never to the page; this checks that the sheets which compose
 * a mail offer the copies, and that the docket takes anybody. Nothing is sent.
 */

import { expect, test } from '@playwright/test'
import { visit } from '../fixtures/personas'
import { at, open } from '../fixtures/scenarios'

/** Pickup booked, docket not sent: S05. */
const BOOKED = at('pickupBooked')

test.describe('a composed mail', () => {
  test('the docket goes to anybody, says who is outside Acme, and copies', async ({ page }) => {
    await open(page, 'desk', BOOKED, (row) => `/moves/${row.legId}`)
    // The docket's line on the worksheet (28-Sep-2026).
    await page.locator('.wline', { hasText: 'Docket' }).getByRole('button', { name: 'Compose and send' }).click()

    const sheet = page.getByRole('dialog')
    const to = sheet.getByRole('textbox', { name: 'To' })
    // DIMS's own choice first: whoever stands next to the box.
    await expect(to).toHaveValue(/@example\.com$/)

    await to.fill('murugan@carrier-desk.example')
    await expect(sheet.getByText('Outside Acme: murugan@carrier-desk.example')).toBeVisible()
    for (const name of ['Copy To', 'Copy the subject', 'Copy the message']) {
      await expect(sheet.getByRole('button', { name })).toBeVisible()
    }

    // What is not an address is refused beside the box, and Send waits for it.
    await to.fill('murugan at the carrier')
    // Under the box and beside the button, which is where a sheet says it.
    await expect(sheet.getByText('murugan is not an email address.').first()).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Send the docket' })).toBeDisabled()
  })

  test('a chase shows who it goes to, and copies each line', async ({ page }) => {
    await visit(page, 'desk', '/chase')
    const row = page.locator('.lrow').first()
    await expect(row).toBeVisible()
    await row.click()

    await page.getByRole('button', { name: /^(Chase|Ask)/ }).first().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('.copyline').first()).toContainText('To')
    for (const name of ['Copy the To line', 'Copy the subject', 'Copy the message']) {
      await expect(sheet.getByRole('button', { name })).toBeVisible()
    }
  })

  test('a message in the mailbox copies as it was composed', async ({ page }) => {
    await visit(page, 'desk', '/mailbox')
    const row = page.locator('.lrow').first()
    await expect(row).toBeVisible()
    await row.click()
    await expect(page.getByRole('button', { name: 'Copy the message' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copy the subject' })).toBeVisible()
  })
})
