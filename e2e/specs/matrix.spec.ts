/**
 * The business's approval matrix, on the screens of the people it names.
 *
 * Its own project, run after the main one: the switch is global, and a spec
 * that turned it on while others were submitting would send their bookings
 * down a road they were never written for. The scenario world rests with it
 * off — S23 to S27 were walked with it on, around exactly the acts that read
 * it — so everything here reads what those walks left, and the one test that
 * needs the switch turns it on for itself and off again.
 *
 * The people are the ones the business's file names for Jairaj Ware, taken
 * from the catalogue rather than written here: the reviewer, the desk, the
 * extension approver. Run at both widths, because a reviewer and an approver
 * do this from a phone.
 */

import { expect, test, type Page } from '@playwright/test'
import { settled, visitAs } from '../fixtures/personas'
import { scenario, seeded } from '../fixtures/scenarios'

const IT = 'shashank_srivastava@example.com'

/** Nothing pushes the page sideways — at 375 as much as at 1440. */
async function fitsTheScreen(page: Page): Promise<void> {
  await settled(page)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
}

/** The sidebar, opened where a phone keeps it behind a button. */
async function sidebar(page: Page) {
  const menu = page.getByRole('button', { name: 'Menu' })
  if (await menu.isVisible()) await menu.click()
  // A requester's first entry is "Your requests"; the desk's is "Active requests" (28-Sep-2026).
  return page.locator('nav, aside').filter({ hasText: /Your requests|Active requests/ }).first()
}

test.describe('the FAS reviewer', () => {
  const S23 = scenario('S23')

  test('finds the cross-check under their own requests, as a requester who reviews', async ({ page }) => {
    await seeded(page, S23)
    await visitAs(page, S23.openAs, '/approvals')
    await expect(page.locator('main')).toContainText(S23.instrument)
    await expect(page.locator('main')).toContainText(/cross-check/i)
    await expect(await sidebar(page)).toContainText('Your cross-checks')
    await fitsTheScreen(page)
  })

  test('is offered pass it on, correct it and send it back — and no declining it', async ({ page }) => {
    expect(S23.taskId, 'S23 rests on its review step').not.toBeNull()
    await visitAs(page, S23.openAs, `/approvals/${S23.taskId}`)
    await expect(page.getByRole('button', { name: 'Pass it on' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Correct it' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send it back' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Decline' })).toHaveCount(0)
    await fitsTheScreen(page)
  })
})

test.describe('a request sent back', () => {
  const S24 = scenario('S24')

  test('waits on its owner, with the reason and one way forward', async ({ page }) => {
    await seeded(page, S24)
    await visitAs(page, S24.openAs, `/requests/${S24.requestId}`)
    const main = page.locator('main')
    await expect(main).toContainText('Sent back to be changed')
    // The status in the one vocabulary (domain/stage.ts): A3.
    await expect(main).toContainText('Returned for changes')
    await expect(main).toContainText('Add the demo dates')
    await expect(page.getByRole('button', { name: 'Change it and send it again' })).toBeVisible()
    await fitsTheScreen(page)
  })
})

test.describe('the desk', () => {
  const S25 = scenario('S25')

  test('checks its own raise again once the reviewer changed it, and is shown what changed', async ({ page }) => {
    await seeded(page, S25)
    await visitAs(page, S25.openAs, `/requests/${S25.requestId}/review`)
    const main = page.locator('main')
    await expect(main).toContainText('corrected by the FAS reviewer')
    await expect(main).toContainText('FAS cross-check')
    await expect(main).toContainText('Passed on')
    await fitsTheScreen(page)
  })
})

test.describe('more time', () => {
  const S26 = scenario('S26')
  const S27 = scenario('S27')

  test('waits on the person the matrix names, with everything the decision needs', async ({ page }) => {
    expect(S26.extensionId, 'S26 carries the more time it asked for').not.toBeNull()
    const ask = await page.request.get(`/api/extensions/${S26.extensionId}`, {
      headers: { 'x-dims-dev-user': S26.openAs },
      failOnStatusCode: false,
    })
    expect(ask.status(), 'S26 is not in this database — reseed the scenarios').toBe(200)

    await visitAs(page, S26.openAs, '/approvals')
    await expect(page.locator('main')).toContainText(/More time, \+\d+d/)

    await visitAs(page, S26.openAs, `/approvals/extensions/${S26.extensionId}`)
    const main = page.locator('main')
    await expect(main).toContainText('The allowance ran out')
    await expect(main).toContainText('DIMS raises the return')
    await expect(page.getByRole('button', { name: 'Grant it' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Refuse it' })).toBeVisible()
    await fitsTheScreen(page)
  })

  test('says it was granted, on the page of the person it is for', async ({ page }) => {
    await seeded(page, S27)
    await visitAs(page, S27.openAs, `/requests/${S27.requestId}`)
    await expect(page.locator('main')).toContainText('More time granted')
    await fitsTheScreen(page)
  })

  test.describe('with the matrix switched on', () => {
    const S11 = scenario('S11')

    test.beforeAll(async ({ request }) => {
      const on = await request.post('/api/admin/settings', {
        headers: { 'x-dims-dev-user': IT },
        data: { key: 'APPROVAL_CHAIN', value: 'true' },
      })
      expect(on.ok()).toBe(true)
    })

    test.afterAll(async ({ request }) => {
      await request.post('/api/admin/settings', {
        headers: { 'x-dims-dev-user': IT },
        data: { key: 'APPROVAL_CHAIN', value: 'false' },
      })
    })

    test('keeps the ask on a running demo, greyed with the day it opens', async ({ page }) => {
      await seeded(page, S11)
      await visitAs(page, S11.openAs, `/requests/${S11.requestId}`)
      const blocked = page.locator('.blocked').filter({ hasText: 'Ask for more time' })
      // It opens fifteen days before the allowance ends (28-Sep-2026), and says the day.
      await expect(blocked).toContainText('from 15 days before the allowance ends, on')
      await fitsTheScreen(page)
    })
  })
})
