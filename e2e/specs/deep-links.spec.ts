/**
 * Every address in the app, opened cold.
 *
 * Not clicked to — typed in, or followed out of an email, which is how an
 * approver arrives and how anybody arrives after a reload. A screen reached by
 * navigation has whatever the previous screen loaded already in hand; the same
 * screen opened first has nothing, and that is where a missing fetch, an
 * unguarded read of a list that has not arrived, or a route the server will
 * not serve turns into a blank page.
 *
 * The list is `ROUTES` itself rather than a copy, so a route added without a
 * thought for cold loading fails here on the day it is added. Two rules
 * `routes.test.ts` already holds — no dot in a path, static segments before
 * parameters — are about exactly this, and neither can be proved without a
 * browser: a dotted path 404s at the server, before any of the app runs.
 */

import { expect, test, type Page } from '@playwright/test'
import { ROUTES, type Persona as SidebarPersona, type RouteDef } from '../../src/Dims.Web/src/app/routes'
import { api, visit, type Persona } from '../fixtures/personas'
import { at, every, scenario } from '../fixtures/scenarios'

/** Who, of the four people the suite can be, is allowed to open this screen. */
function whoOpens(route: RouteDef): Persona {
  const wants = (who: SidebarPersona) => route.personas.includes(who)
  if (wants('admin') || wants('sysadmin') || wants('everything')) return 'desk'
  if (wants('approver')) return 'approver'
  return 'requestor'
}

/**
 * Values the catalogue does not carry, asked of the API as the person who would follow the
 * link. A decision's id is one: the seed records the step, not the decision taken on it.
 * Nothing found is a failure, as a missing seed value is.
 */
const LOOKED_UP: Record<string, (page: Page) => Promise<string | null>> = {
  '/approvals/decided/:decisionId': async (page) =>
    (await api<{ decisionId: string }[]>(page, 'approver', '/approvals/decided?take=1'))[0]?.decisionId ?? null,
}

/**
 * A real value for every parameter, out of the seeded cases.
 *
 * `null` means the suite has nothing to put there, which is a gap in the seed
 * and is reported as a failure rather than skipped over.
 */
function fill(route: RouteDef): { path: string; as: Persona } | null {
  const withRates = scenario('S19')
  const onTheRoad = at('ewayRecorded')
  const installed = at('installed')
  const released = at('released')
  const waiting = at('reviewed')
  const draft = at('draft')

  const values: Record<string, string | null> = {
    '/requests/:id/review': withRates.requestId,
    '/moves/:legId': onTheRoad.legId,
    '/cases/:id': installed.caseId,
    '/cases/:id/move': released.caseId,
    '/requests/new/:step': '1',
    '/requests/:id': at('inUse').requestId,
    '/approvals/:taskId': waiting.taskId,
    '/approvals/extensions/:extensionId': scenario('S26').extensionId,
  }

  if (route.pattern === '/requests/:id/edit/:step') {
    return { path: `/requests/${draft.requestId}/edit/1`, as: 'requestor' }
  }

  const params = route.pattern.match(/:[a-zA-Z]+/g)
  if (!params) return { path: route.pattern, as: whoOpens(route) }
  // Filled in the test itself, from the API.
  if (LOOKED_UP[route.pattern]) return { path: route.pattern, as: whoOpens(route) }

  const value = values[route.pattern]
  if (!value) return null
  return { path: route.pattern.replace(/:[a-zA-Z]+/, value), as: whoOpens(route) }
}

/** The screen rendered something of its own, and did not fall over doing it. */
async function opened(page: Page, route: RouteDef): Promise<void> {
  await expect(page).toHaveTitle(new RegExp(`${route.title}.*DIMS`, 'i'))
  const main = page.locator('main')
  await expect(main).toBeVisible()
  await expect(main).not.toContainText(/Something went wrong/i)
  await expect(main).not.toHaveText(/^\s*Loading\.?\s*$/)
}

test.describe('every route, opened cold', () => {
  // A seeded case behind every parameter. If the seed stops producing one the
  // loop below would quietly stop testing that route, so it is said here once.
  test('has a case to point every parameter at', () => {
    const missing = ROUTES.filter((route) => fill(route) === null).map((route) => route.pattern)
    expect(missing, `no seeded case fits these routes — see docs/scenarios.md`).toEqual([])
    expect(every().length).toBeGreaterThan(15)
  })

  for (const route of ROUTES) {
    test(`${route.pattern} renders for ${whoOpens(route)}`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))

      const target = fill(route)
      expect(target, `no value for the parameter in ${route.pattern}`).not.toBeNull()
      const lookUp = LOOKED_UP[route.pattern]
      if (lookUp) {
        const value = await lookUp(page)
        expect(value, `nothing in the database to put in ${route.pattern}`).toBeTruthy()
        target!.path = route.pattern.replace(/:[a-zA-Z]+/, value!)
      }
      await visit(page, target!.as, target!.path)

      await opened(page, route)
      expect(errors, `${route.pattern} threw on a cold load`).toEqual([])
    })
  }
})
