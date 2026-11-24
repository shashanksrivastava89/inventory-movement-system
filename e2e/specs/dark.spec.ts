/**
 * The dark theme, read by a machine (24-Sep-2026: "add dark mode -- check all corner cases
 * for readability").
 *
 * A dark theme fails one screen at a time: a rule that reached past a token for `#FFF`, a
 * colour that only works on paper. So every screen the desk, a requester and an approver
 * open is scanned by axe with the system set to dark -- serious and critical only, the same
 * bar as a11y.spec.ts sets for the light theme -- and so are the two panels the chrome opens.
 * Then the choice itself: it follows the system until somebody picks, remembers the pick, and
 * a printed page is paper whatever the screen was.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { settled, visit, type Persona } from '../fixtures/personas'
import { at } from '../fixtures/scenarios'

const SERIOUS = ['serious', 'critical']

async function scan(page: Page): Promise<string[]> {
  await settled(page)
  // Measure what stays, not what is arriving. A page whose data lands after the first wait
  // fades its rows in again, and a fade measured halfway reads as low contrast -- twenty-three
  // nodes of it, once, on a movement whose papers arrived late. So: the network quiet, then
  // every animation that ends, ended, until none is left running.
  await page.waitForLoadState('networkidle')
  for (let round = 0; round < 5; round += 1) {
    const running = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((one) => one.playState === 'running' && one.effect?.getTiming().iterations !== Infinity).length,
    )
    if (!running) break
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((one) => one.effect?.getTiming().iterations !== Infinity)
          .map((one) => one.finished.catch(() => undefined)),
      ),
    )
  }
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return results.violations
    .filter((one) => SERIOUS.includes(one.impact ?? ''))
    .map((one) => `${one.id} (${one.impact}) × ${one.nodes.length}: ${one.nodes[0]?.target.join(' ')}`)
}

async function inTheDark(page: Page, who: Persona, path: string): Promise<void> {
  await page.emulateMedia({ colorScheme: 'dark' })
  await visit(page, who, path)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
}

const SCREENS: readonly { readonly who: Persona; readonly path: () => string; readonly name: string }[] = [
  { who: 'desk', name: 'Active requests', path: () => '/today' },
  { who: 'desk', name: 'All requests', path: () => '/all-requests' },
  { who: 'desk', name: 'Cases', path: () => '/cases' },
  { who: 'desk', name: 'a case', path: () => `/cases/${at('inUse').caseId}` },
  { who: 'desk', name: 'a movement at the desk', path: () => `/moves/${at('pickupBooked').legId}` },
  { who: 'desk', name: 'a booking to review', path: () => `/requests/${at('submitted').requestId}/review` },
  { who: 'desk', name: 'the first question of a booking', path: () => '/requests/new/1' },
  { who: 'desk', name: 'Inventory', path: () => '/instruments' },
  { who: 'desk', name: 'Where things are', path: () => '/map' },
  { who: 'desk', name: 'Chase board', path: () => '/chase' },
  { who: 'desk', name: 'Bottlenecks', path: () => '/bottlenecks' },
  { who: 'desk', name: 'Docket history', path: () => '/dockets' },
  { who: 'desk', name: 'Mailbox', path: () => '/mailbox' },
  { who: 'desk', name: 'Master data', path: () => '/master-data' },
  { who: 'desk', name: 'Approval matrix', path: () => '/approval-matrix' },
  { who: 'desk', name: 'User Management', path: () => '/users' },
  { who: 'desk', name: 'Settings', path: () => '/settings' },
  { who: 'requestor', name: "a requester's Active requests", path: () => '/requests' },
  { who: 'requestor', name: "a requester's All requests", path: () => '/requests/all' },
  { who: 'requestor', name: 'a request at the customer', path: () => `/requests/${at('delivered').requestId}` },
  { who: 'approver', name: 'Waiting on you', path: () => '/approvals' },
  { who: 'approver', name: 'a decision to take', path: () => `/approvals/${at('reviewed').taskId}` },
  { who: 'approver', name: 'Decided', path: () => '/approvals/decided' },
]

test.describe('nothing serious in the dark', () => {
  for (const screen of SCREENS) {
    test(`on ${screen.name}`, async ({ page }) => {
      await inTheDark(page, screen.who, screen.path())
      expect(await scan(page)).toEqual([])
    })
  }

  test('in who you are, and in the bell', async ({ page }) => {
    await inTheDark(page, 'desk', '/today')
    await page.getByRole('button', { name: 'Who you are' }).click()
    await expect(page.getByRole('group', { name: 'Appearance' })).toBeVisible()
    expect(await scan(page)).toEqual([])
    await page.keyboard.press('Escape')

    await page.locator('.bar').getByRole('button', { name: /notice|bell|told/i }).first().click()
    expect(await scan(page)).toEqual([])
  })

  test('on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await inTheDark(page, 'desk', '/today')
    await expect(page.locator('.dgrid[data-ready="true"] .lrow').first()).toBeVisible()
    expect(await scan(page)).toEqual([])
  })
})

test.describe('the choice', () => {
  test('follows the system until somebody picks', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await visit(page, 'desk', '/today')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    // Dusk: the system turns, and a page left open turns with it.
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })

  test('is one press from the bar, remembered, and undone in who you are', async ({ page }) => {
    await inTheDark(page, 'desk', '/today')
    await page.getByRole('button', { name: 'Use the light theme' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.getByRole('button', { name: 'Who you are' }).click()
    const appearance = page.getByRole('group', { name: 'Appearance' })
    await expect(appearance.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
    await appearance.getByRole('button', { name: 'System' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })

  test('never reaches paper: a printed page is light whatever the screen was', async ({ page }) => {
    await inTheDark(page, 'desk', `/cases/${at('inUse').caseId}`)
    const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(await ground()).toBe('rgb(11, 18, 32)')
    await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
    expect(await ground()).not.toBe('rgb(11, 18, 32)')
  })
})
