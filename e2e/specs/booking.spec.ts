/**
 * The booking, from the desk's side — Jorja's round, then the worksheet.
 *
 * The movement page is a worksheet (28-Sep-2026): a line for each piece of
 * work in the order it happens, each with its state in words and its one
 * verb. The pickup request is asked for in a sheet that composes its mail in
 * place; the booking can be changed until the docket goes; the docket carries
 * its facts as a table under the message; the latest stop on the rail can be
 * undone from itself; a box that left before DIMS was told is recorded after
 * the event; and a journey that went on names each hop. Nothing is sent, saved
 * or rolled back here — each sheet is opened, read and left, because the
 * scenario world is shared.
 */

import { expect, test, type Page } from '@playwright/test'
import { at, open, scenario } from '../fixtures/scenarios'

/** Approved, challan drawn, no pickup asked for: S04. */
const APPROVED = at('approved')
/** Pickup booked, docket not sent: S05. */
const BOOKED = at('pickupBooked')
/** Arrived, not yet installed: S09. */
const ARRIVED = at('delivered')
/** Going on to a second customer: S22. */
const ONWARD = scenario('S22')

/** One line of the worksheet, by its label. */
const line = (page: Page, label: string) => page.locator('.wline', { has: page.locator('.wl-label', { hasText: label }) })

test.describe('the worksheet', () => {
  test('asks for the pickup in a sheet that composes the mail where it is', async ({ page }) => {
    await open(page, 'desk', APPROVED, (row) => `/moves/${row.legId}`)
    await expect(line(page, 'Pickup request')).toContainText('Next step')
    await line(page, 'Pickup request').getByRole('button', { name: 'Compose and copy' }).click()

    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText('Who hands it over')).toBeVisible()
    await expect(sheet.getByPlaceholder('Email, for the docket')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Compose the mail' })).toBeEnabled()
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('says what each later line waits on, in words, rather than refusing on a button', async ({ page }) => {
    await open(page, 'desk', APPROVED, (row) => `/moves/${row.legId}`)
    await expect(line(page, 'Booking')).toContainText('After the pickup request')
    await expect(line(page, 'Docket')).toContainText('After the booking')
    await expect(line(page, 'Dispatch')).toContainText('After the docket')
  })

  test('offers the booking a change until the docket goes', async ({ page }) => {
    await open(page, 'desk', BOOKED, (row) => `/moves/${row.legId}`)
    await line(page, 'Booking').getByRole('button', { name: 'Change it' }).click()

    const sheet = page.getByRole('dialog')
    await expect(sheet.getByPlaceholder('Booking token')).toHaveValue(/^BD-/)
    await sheet.getByRole('button', { name: 'Keep it' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('puts the facts in a table under the message, and opens the challan beside it', async ({ page }) => {
    await open(page, 'desk', BOOKED, (row) => `/moves/${row.legId}`)
    await line(page, 'Docket').getByRole('button', { name: 'Compose and send' }).click()

    const sheet = page.getByRole('dialog')
    const facts = sheet.locator('.facts')
    await expect(facts).toContainText('Collect from')
    await expect(facts).toContainText('Deliver to')
    await expect(facts).toContainText('In the envelope')
    // The message is the sender's; the list of papers lives in the table.
    await expect(sheet.getByRole('textbox', { name: 'Message' })).not.toHaveValue(/Delivery challan/)

    await sheet.locator('.envrow', { hasText: 'The challan' }).getByRole('button', { name: 'Open it' }).click()
    await expect(page.locator('.viewer')).toBeVisible()
  })

  test('records a box that left before DIMS was told, and says nothing is refused', async ({ page }) => {
    await open(page, 'desk', APPROVED, (row) => `/moves/${row.legId}`)
    await page.getByRole('button', { name: 'It has already gone — record it after the event' }).click()
    await expect(page).toHaveURL(/gone=1/)

    await expect(line(page, 'Booking').getByPlaceholder('Booking token')).toBeVisible()
    await expect(line(page, 'Dispatch').getByPlaceholder('From the slip')).toBeVisible()
    await expect(page.locator('.gone-flag')).toContainText('Nothing is refused')
    await expect(page.getByRole('button', { name: 'Record it all' })).toBeVisible()

    await page.getByRole('button', { name: 'Back to the worksheet' }).click()
    await expect(page).not.toHaveURL(/gone=1/)
  })
})

test.describe('the rail', () => {
  test('undoes the latest stop from the stop itself, losses first', async ({ page }) => {
    await open(page, 'desk', ARRIVED, (row) => `/moves/${row.legId}`)
    await page.getByRole('button', { name: 'Every stop' }).click()
    await page.locator('.rail .node', { hasText: 'Delivered' }).click()

    const sheet = page.getByRole('dialog')
    await sheet.getByRole('button', { name: 'Undo this' }).click()
    await expect(sheet.getByText(/The arrival on \d{2}-[A-Z][a-z]{2}-\d{4}\./)).toBeVisible()
    await sheet.getByRole('button', { name: 'Keep it as it is' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('names each hop of a journey that went on', async ({ page }) => {
    await open(page, 'desk', ONWARD, (row) => `/cases/${row.caseId}`)
    await expect(page.getByText(/Leg 2 of 2 · Onward to /).first()).toBeVisible()
  })
})
