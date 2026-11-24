/**
 * The bell, which for a whole release was a wall with invisible writing on it.
 *
 * Two faults, both found by looking: the badge counted every notice ever sent
 * — 743 over the desk's bell, eleven of them somebody's next move — and the
 * panel's titles rendered **white on white**, because it lives inside the dark
 * header and inherited its ink. Neither can fail a unit test: one is a number
 * that is true and useless, the other is a colour.
 */

import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { settled, visit } from '../fixtures/personas'

async function openIt(page: Page) {
  await visit(page, 'desk', '/today')
  const bell = page.getByRole('button', { name: /Notices/ })
  await expect(bell).toBeVisible()
  await bell.click()
  const panel = page.locator('.res.notices')
  await expect(panel).toBeVisible()
  await settled(page)
  return { bell, panel }
}

test.describe('the notices panel', () => {
  test('puts what needs somebody above what merely happened', async ({ page }) => {
    const { panel } = await openIt(page)
    await expect(panel.locator('.notice-sect').first()).toHaveText(/Needs you/i)
    await expect(panel.locator('.lrow.notice').first()).toBeVisible()
  })

  /**
   * The titles were `#FFFFFF` on `#FFFFFF`: every one invisible, the bodies
   * legible, which is why it survived a look. Read as a contrast ratio rather
   * than as two hex values, because a later theme could break it differently.
   */
  test('has titles somebody can read', async ({ page }) => {
    const { panel } = await openIt(page)
    const title = panel.locator('.lrow.notice .ttl').first()
    await expect(title).toBeVisible()

    const ratio = await title.evaluate((node) => {
      const luminance = (colour: string) => {
        const [r = 0, g = 0, b = 0] = (colour.match(/\d+(\.\d+)?/g) ?? []).map(Number)
        const channel = (value: number) => {
          const part = value / 255
          return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
        }
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
      }
      /** The first ancestor that actually paints something. */
      const behind = (from: Element): string => {
        for (let at: Element | null = from; at; at = at.parentElement) {
          const paint = getComputedStyle(at).backgroundColor
          if (paint && !/rgba\(0, 0, 0, 0\)|transparent/.test(paint)) return paint
        }
        return 'rgb(255, 255, 255)'
      }
      const ink = luminance(getComputedStyle(node).color)
      const ground = luminance(behind(node))
      return (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05)
    })

    // 4.5:1 is the AA line for body text. White on white is 1.
    expect(ratio).toBeGreaterThan(4.5)
  })

  test('closes on Escape and gives the bell its focus back', async ({ page }) => {
    const { bell, panel } = await openIt(page)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(bell).toBeFocused()
  })

  test('has nothing axe calls serious, with the panel open', async ({ page }) => {
    await openIt(page)
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    const serious = results.violations
      .filter((one) => ['serious', 'critical'].includes(one.impact ?? ''))
      .map((one) => `${one.id} (${one.impact}) x ${one.nodes.length}: ${one.nodes[0]?.target.join(' ')}`)
    expect(serious).toEqual([])
  })
})
