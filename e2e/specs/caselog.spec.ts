/**
 * The case log, on the screens that ask for it.
 *
 * Jorja's notes from UAT: the call is for an evaluation, either stand-by and a
 * tender; it can go as soon as the instrument leaves; the arrival should ask
 * for its number, as optional; and the desk's own buttons for it pressed
 * nothing. Every scenario here is Sales — Evaluation, which has one. Nothing
 * is recorded: each sheet is opened, read and left.
 */

import { expect, test } from '@playwright/test'
import { at, open } from '../fixtures/scenarios'

/** On the road, nobody has confirmed the arrival: S08. */
const AWAY = at('dispatched')
/** Arrived, not yet installed, no call logged: S09. */
const ARRIVED = at('delivered')
/** Coming home, booked and papered: S28. */
const HOME = at('returnDocketSent')

test.describe('the case log', () => {
  test('can be logged once the instrument is on its way, and the arrival asks for its number', async ({ page }) => {
    await open(page, 'requestor', AWAY, (row) => `/requests/${row.requestId}`)
    await expect(page.getByRole('button', { name: 'Log the installation call' })).toBeVisible()

    await page.getByRole('button', { name: 'Yes, it arrived' }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText('Case log number')).toBeVisible()
    // The installation is asked for in the same sheet (28-Sep-2026); both are optional.
    await expect(sheet.getByText('Installed on')).toBeVisible()
    await expect(sheet.getByText('(optional)')).toHaveCount(2)
    await sheet.getByRole('button', { name: 'Not yet' }).click()
  })

  test('is not offered on the way home', async ({ page }) => {
    await open(page, 'requestor', HOME, (row) => `/requests/${row.requestId}`)
    await expect(page.getByRole('button', { name: 'Record the dispatch' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Log the installation call' })).toHaveCount(0)
  })

  test('opens the same composed mail from the desk, with the copies', async ({ page }) => {
    await open(page, 'desk', ARRIVED, (row) => `/moves/${row.legId}`)
    await page.getByRole('button', { name: 'Log the installation call' }).click()

    const sheet = page.getByRole('dialog')
    await expect(sheet.locator('.copyline').first()).toContainText('caselog')
    for (const name of ['Copy the To line', 'Copy the subject', 'Copy the message']) {
      await expect(sheet.getByRole('button', { name })).toBeVisible()
    }
    await expect(sheet.getByRole('button', { name: 'Record it as logged' })).toBeVisible()
    await sheet.getByRole('button', { name: 'Not now' }).click()
  })
})
