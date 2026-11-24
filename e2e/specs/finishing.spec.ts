/**
 * One act, one sheet.
 *
 * Ending a demo used to be two decisions taken days apart: "Demo finished",
 * and then, later and somewhere else, "Send it home". From the requestor's
 * side it is one moment: the day it finished, whether the engineer has taken
 * it out, and whether it goes home or on to somebody else -- which is a note
 * for Sales Admin, never a routing decision (28-Sep-2026, the canvas).
 *
 * The old sheet also had two buttons reading **"Not yet"**: one meaning "the
 * engineer has not taken it out" and one meaning "I have changed my mind".
 * Same words, same sheet, opposite consequences, and no unit test can see it.
 *
 * Nothing here presses the verb. What happens afterwards is the API suite's
 * job, and a browser test that ends a seeded demo would end it for every run
 * after this one.
 */

import { expect, test } from '@playwright/test'
import { at, open, whose } from '../fixtures/scenarios'

const RUNNING = at('inUse')

/** The header's verb: "Finish the demo early" while the allowance has a way to run. */
const FINISH = /^Finish the demo( early)?$/

test.describe('finishing a demo', () => {
  test('asks the day it finished and where it goes next, home by default', async ({ page }) => {
    await open(page, whose(RUNNING), RUNNING, (one) => `/requests/${one.requestId}`)

    const finish = page.getByRole('button', { name: FINISH })
    await expect(finish).toBeVisible()
    await finish.click()

    const sheet = page.locator('.sheet')
    await expect(sheet).toContainText('Demo finished on')
    await expect(sheet).toContainText('Where should it go next?')
    for (const answer of ['Back to Chennai', 'On to another customer']) {
      await expect(sheet.getByRole('button', { name: new RegExp(`^${answer}`) })).toBeVisible()
    }
  })

  test('asks after the engineer in a date of its own, and never says the same words twice', async ({ page }) => {
    await open(page, whose(RUNNING), RUNNING, (one) => `/requests/${one.requestId}`)
    await page.getByRole('button', { name: FINISH }).click()

    const sheet = page.locator('.sheet')
    await expect(sheet).toBeVisible()
    // An installed unit: when the engineer took it out, left blank if they have not been.
    await expect(sheet.getByText('Engineer took it out on')).toBeVisible()

    const words = await sheet.locator('button').allInnerTexts()
    const trimmed = words.map((word) => word.split('\n')[0]?.trim() ?? '').filter(Boolean)
    expect(new Set(trimmed).size, `two buttons read the same: ${trimmed.join(' · ')}`).toBe(trimmed.length)
  })

  test('will not end a demo without the day it finished, and the way out changes nothing', async ({ page }) => {
    await open(page, whose(RUNNING), RUNNING, (one) => `/requests/${one.requestId}`)
    await page.getByRole('button', { name: FINISH }).click()

    const sheet = page.locator('.sheet')
    await sheet.locator('input[type="date"]').first().fill('')
    await sheet.getByRole('button', { name: 'Finish the demo' }).click()

    // Still open, and saying what is missing rather than closing on a guess.
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText('Say the day it finished.')

    // Leaving with the date changed asks first, and discarding records nothing.
    await sheet.getByRole('button', { name: 'Keep it on demo' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard it' }).click()
    await expect(page.locator('.sheet')).toHaveCount(0)
    await expect(page.getByRole('button', { name: FINISH })).toBeVisible()
  })
})
