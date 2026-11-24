/**
 * The landings, and whose move a booked pickup is.
 *
 * Jorja's notes from UAT, round after round: the lists opened on one pile in
 * urgency order; then he asked for Sample Ordering's My Requests -- search,
 * filters, sort; then for tiles over the list, then fewer of them. After the
 * 25-Sep review the canvas answered all of it at once (28-Sep-2026): the
 * desk's Active requests is seven tabs named after the journey -- New
 * requests, Ready to dispatch, In transit, On demo, Returns, Delayed, All --
 * one always open, over a table whose one filter is the status. A requester's
 * home is six tiles over a card per booking that reads like an order, each
 * button opening the booking with its sheet already up. Cases is one table
 * with Open and Closed as a switch.
 *
 * And a return booked and papered sat under With others for the holder whose
 * move it was -- while his page did not offer the dispatch at all, so the desk
 * recorded it for him.
 */

import { expect, test, type Page } from '@playwright/test'
import { visit } from '../fixtures/personas'
import { at, open, whose } from '../fixtures/scenarios'

/** Booked, papered, and waiting on the person next to the box: S28. */
const HOME = at('returnDocketSent')

/** A list, once it says it is drawn and its first row is there. Counting is not waiting. */
async function listed(page: Page) {
  const grid = page.locator('.dgrid[data-ready="true"]')
  await expect(grid.locator('.lrow').first()).toBeVisible()
  return grid
}

/** A requester's home table, once it has arrived: every grid opens on its table (28-Sep-2026). */
async function tabled(page: Page) {
  const home = page.locator('.dgrid.homeorders[data-ready="true"]')
  await expect(home.locator('.dgrid-box .lrow').first()).toBeVisible()
  return home
}

/** A requester's cards: the home grid's List view, a press away from its table. */
async function carded(page: Page) {
  const home = await tabled(page)
  await home.getByRole('button', { name: 'List', exact: true }).click()
  const orders = home.locator('.dgrid-list')
  await expect(orders.locator('.order').first()).toBeVisible()
  return orders
}

/** The first number in a piece of text: "82 rows" is 82, "To ship, 45" is 45. */
function numberIn(text: string | null, pattern = /(\d+)/): number {
  return Number(text?.match(pattern)?.[1] ?? Number.NaN)
}

/** A tab or a tile: a button named for its label, then its count. */
const tile = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^${title},`) })

test.describe('the desk’s Active requests', () => {
  test('opens on the journey’s tabs, one always open, each narrowing the table', async ({ page }) => {
    await visit(page, 'desk', '/today')
    const grid = await listed(page)
    await expect(page.locator('.jobtiles .jt-label')).toHaveText([
      'New requests',
      'Ready to dispatch',
      'In transit',
      'On demo',
      'Returns',
      'Delayed',
      'All',
    ])
    await expect(tile(page, 'New requests')).toHaveAttribute('aria-pressed', 'true')

    await tile(page, 'All').click()
    await expect(page).toHaveURL(/tab=all/)
    const count = grid.locator('.count')
    await expect(count).toHaveText(/^\d+ rows?$/)
    const all = numberIn(await count.textContent())
    expect(numberIn(await tile(page, 'All').getAttribute('aria-label'), /,\s*(\d+)/)).toBe(all)

    await tile(page, 'Ready to dispatch').click()
    await expect(page).toHaveURL(/tab=ship/)
    await expect(tile(page, 'Ready to dispatch')).toHaveAttribute('aria-pressed', 'true')
    await expect(tile(page, 'All')).toHaveAttribute('aria-pressed', 'false')
    await expect(count).toHaveText(/^\d+ rows?$/)
    expect(numberIn(await count.textContent())).toBeLessThan(all)
  })

  test('answers the links the old tiles wrote', async ({ page }) => {
    await visit(page, 'desk', '/today?open=toShip')
    await listed(page)
    await expect(tile(page, 'Ready to dispatch')).toHaveAttribute('aria-pressed', 'true')
    await visit(page, 'desk', '/today?open=late')
    await expect(tile(page, 'Delayed')).toHaveAttribute('aria-pressed', 'true')
  })

  test('has New request at its head, and no second way to it in the sidebar', async ({ page }) => {
    await visit(page, 'desk', '/today')
    await listed(page)
    await expect(page.locator('.dec-head').getByRole('link', { name: 'New request' })).toBeVisible()
    await expect(page.locator('.side .nav').getByText('Raise a request')).toHaveCount(0)
    await expect(page.locator('.side a[aria-current="page"]')).toHaveText(/Active requests/)
  })

  test('narrows a tab by status, from the statuses that tab has', async ({ page }) => {
    await visit(page, 'desk', '/today?tab=ship')
    const grid = await listed(page)
    const all = numberIn(await grid.locator('.count').textContent())
    const status = grid.getByRole('combobox', { name: 'Status' })
    const offered = (await status.locator('option').allTextContents()).slice(1)
    expect(offered.length).toBeGreaterThan(0)
    // Only the steps of getting it out: nothing a booking waits on before it is approved.
    expect(offered.join(' ')).not.toMatch(/Awaiting approval|With Sales Admin/)

    const first = offered[0] ?? ''
    await status.selectOption({ label: first })
    await expect(page).toHaveURL(/step=/)
    await expect(grid.locator('.count')).toHaveText(new RegExp(`^${numberIn(first, /\((\d+)\)/)} (of ${all}|rows?)$`))

    // Another tab starts from all of its own statuses.
    await tile(page, 'New requests').click()
    await expect(page).not.toHaveURL(/step=/)
  })

  /* 29-Sep-2026: "don't hide the items ... instead show them by default - keep the tile as it was before". */
  test('lists everything out on demo, its tile counting the returns to arrange as before', async ({ page }) => {
    await visit(page, 'desk', '/today?tab=demo')
    const grid = await listed(page)
    const demo = tile(page, 'On demo')
    await expect(demo).toHaveAttribute('aria-pressed', 'true')
    await expect(demo).toHaveAttribute('aria-label', /^On demo, \d+ returns to arrange$/)
    await expect(demo.locator('.jt-count')).toBeVisible()
    // Its sentence says how many are out, and the table holds every one of them: nothing is folded away.
    const out = numberIn(await demo.locator('.jt-sentence').textContent(), /(\d+) with customers/)
    expect(out).toBeGreaterThan(0)
    await expect(grid.locator('.count')).toHaveText(new RegExp(`^${out} rows?$`))
    await expect(page.getByText(/^Show the other \d+/)).toHaveCount(0)
  })

  test('sends an old link to the Done tile to All requests, where Done is now', async ({ page }) => {
    await visit(page, 'desk', '/today?open=done')
    await expect(page).toHaveURL(/\/all-requests\?open=done/)
    await expect(tile(page, 'Done')).toHaveAttribute('aria-pressed', 'true')
  })

  test('finds a row by what somebody types, and says when nothing matches', async ({ page }) => {
    await visit(page, 'desk', '/today?tab=all')
    const grid = await listed(page)
    const ref = ((await grid.locator('.lrow .g-ref .ref').first().textContent()) ?? '').trim()
    expect(ref.length).toBeGreaterThan(6)

    await grid.getByRole('searchbox').fill(ref)
    await expect(page).toHaveURL(/q=/)
    await expect(grid.locator('.lrow').first()).toContainText(ref)

    await grid.getByRole('searchbox').fill('no such thing anywhere')
    await expect(grid.locator('.lrow')).toHaveCount(0)
    // Nothing in flight: the finished ones are a press away, with the search carried over.
    const empty = grid.locator('.dgrid-empty')
    await expect(empty).toContainText('Nothing in this tab matches that')
    await expect(empty.getByRole('link', { name: 'Look in All requests' })).toHaveAttribute(
      'href',
      /\/all-requests\?q=no\+such\+thing\+anywhere/,
    )
  })

  test('is a table in its own order, says which, and is a list a press away that sorts too', async ({ page }) => {
    await visit(page, 'desk', '/today')
    const grid = await listed(page)
    await expect(grid.locator('.order-note')).toHaveText('Your next steps first, then whatever moved last')

    // List and Table in every grid (28-Sep-2026), and the List view sorts with one select.
    await grid.getByRole('button', { name: 'List' }).click()
    const by = grid.getByRole('combobox', { name: 'Sort by' })
    await expect(by).toHaveValue('')
    await by.selectOption({ label: 'By reference' })
    await expect(page).toHaveURL(/by=ref/)
    await grid.getByRole('button', { name: /^A to Z, press to turn it over/ }).click()
    await expect(page).toHaveURL(/by=-ref/)
    await grid.getByRole('button', { name: 'Table' }).click()
    await expect(grid.locator('.gh')).toBeVisible()
  })
})

test.describe('the desk’s All requests', () => {
  test('leads with how things ended, then the active ones, over a table', async ({ page }) => {
    await visit(page, 'desk', '/all-requests')
    const grid = page.locator('.dgrid[data-ready="true"]')
    await expect(grid.locator('.lrow').first()).toBeVisible()
    // The stage table's words since 28-Sep-2026: a tile says what the rows under it say.
    await expect(page.locator('.buckets .bucket .t')).toHaveText(['Done', 'Cancelled', 'Declined', 'Active'])
    await expect(grid.locator('.gh')).toBeVisible()

    // The scenarios end one of each way: S18 closed, S20 taken back, S21 declined.
    for (const title of ['Done', 'Cancelled', 'Declined']) {
      const n = numberIn(await tile(page, title).getAttribute('aria-label'), /,\s*(\d+)/)
      expect(n, `${title} has a row`).toBeGreaterThan(0)
    }
    await tile(page, 'Declined').click()
    await expect(page).toHaveURL(/open=turnedDown/)
    await expect(grid.locator('.lrow').first()).toContainText('Declined')
  })

  test('sorts by a column, keeps the order in the address, and turns it over', async ({ page }) => {
    await visit(page, 'desk', '/all-requests')
    const grid = page.locator('.dgrid[data-ready="true"]')
    await expect(grid.locator('.lrow').first()).toBeVisible()
    await grid.getByRole('button', { name: /^Requestor, press to sort/ }).click()
    await expect(page).toHaveURL(/by=requestor/)
    const names = await grid.locator('.lrow .g-requestor .gmain').allTextContents()
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))

    await grid.getByRole('button', { name: /^Requestor, sorted low to high/ }).click()
    await expect(page).toHaveURL(/by=-requestor/)
    const turned = await grid.locator('.lrow .g-requestor .gmain').allTextContents()
    expect(turned).toEqual([...turned].sort((a, b) => b.localeCompare(a)))
  })

  /* 29-Sep-2026: "Add Requester filter instead of courier". */
  test('filters by who asked, where it filtered by courier', async ({ page }) => {
    await visit(page, 'desk', '/all-requests')
    const grid = page.locator('.dgrid[data-ready="true"]')
    await expect(grid.locator('.lrow').first()).toBeVisible()
    await expect(grid.getByRole('combobox', { name: 'Courier' })).toHaveCount(0)
    const who = grid.getByRole('combobox', { name: 'Requester' })
    const first = (await who.locator('option').allTextContents())[1] ?? ''
    expect(first.length).toBeGreaterThan(0)
    await who.selectOption({ label: first })
    await expect(page).toHaveURL(/requester=/)
    await expect(grid.locator('.lrow').first()).toBeVisible()
    const names = await grid.locator('.lrow .g-requestor .gmain').allTextContents()
    expect(new Set(names.map((name) => name.trim()))).toEqual(new Set([first]))
  })

  test('exports what is on screen', async ({ page }) => {
    await visit(page, 'desk', '/all-requests?open=done')
    const grid = page.locator('.dgrid[data-ready="true"]')
    await expect(grid.locator('.lrow').first()).toBeVisible()
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      grid.getByRole('button', { name: 'Export CSV' }).click(),
    ])
    expect(file.suggestedFilename()).toBe('dims-requests.csv')
  })
})

test.describe("the requester's home", () => {
  test('opens on six tiles over its table, the cards a press away, and a tile narrows them', async ({ page }) => {
    await visit(page, 'requestor', '/requests')
    await carded(page)
    await expect(page.locator('.jobtiles .jt-label')).toHaveText([
      'Action needed',
      'Awaiting approval',
      'Arriving',
      'On demo',
      'Returning',
      'Completed',
    ])
    await expect(page.locator('.side a[aria-current="page"]')).toHaveText(/Your requests/)
    const line = page.locator('.homecount')
    await expect(line).toContainText(/\d+ requests? on the go/)
    const all = numberIn(await line.textContent())

    const approval = tile(page, 'Awaiting approval')
    const n = numberIn(await approval.getAttribute('aria-label'), /,\s*(\d+)/)
    await approval.click()
    await expect(page).toHaveURL(/tile=approval/)
    await expect(line).toContainText(`${n} · Awaiting approval`)
    await expect(page.locator('.dgrid.homeorders .order')).toHaveCount(n)

    // Pressed again, it lets go.
    await approval.click()
    await expect(page).not.toHaveURL(/tile=/)
    await expect(line).toContainText(`${all} request`)
  })

  test('speaks their words only: no case reference and no challan anywhere on it', async ({ page }) => {
    await visit(page, 'requestor', '/requests')
    // The table they open on, then the cards: neither says a word of the desk's.
    for (const view of [await tabled(page), await carded(page)]) {
      const text = (await view.textContent()) ?? ''
      expect(text).not.toMatch(/CASE-\d{4}-\d+/)
      expect(text).not.toMatch(/(TST)?DEMO\/\d+|(TST)?RET\/\d+/)
    }
  })

  test('sends a link to an ending to All requests, where the endings are', async ({ page }) => {
    await visit(page, 'requestor', '/requests?open=done')
    await expect(page).toHaveURL(/\/requests\/all\?open=done/)
    await expect(tile(page, 'Done')).toHaveAttribute('aria-pressed', 'true')
  })
})

test.describe("the requester's All requests", () => {
  test('leads with how each ended, over a table that sorts, in their words', async ({ page }) => {
    await visit(page, 'requestor', '/requests/all')
    const grid = page.locator('.dgrid[data-ready="true"]')
    await expect(grid.locator('.lrow').first()).toBeVisible()
    await expect(page.locator('.buckets .bucket .t')).toHaveText(['Done', 'Not going ahead', 'Declined', 'Active'])
    await expect(page.locator('.side a[aria-current="page"]')).toHaveText(/All your requests/)

    // A reference is issued in order, so turning it over is "newest raised first".
    await grid.getByRole('button', { name: /^Reference, press to sort/ }).click()
    await grid.getByRole('button', { name: /^Reference, sorted low to high/ }).click()
    await expect(page).toHaveURL(/by=-ref/)
    const refs = (await grid.locator('.lrow .g-ref .gmain').allTextContents()).map((one) => one.trim())
    expect(refs).toEqual([...refs].sort((a, b) => b.localeCompare(a)))

    const text = (await grid.locator('.dgrid-box').textContent()) ?? ''
    expect(text).not.toMatch(/CASE-\d{4}-\d+/)
    expect(text).not.toMatch(/(TST)?DEMO\/\d+|(TST)?RET\/\d+/)
  })
})

/*
 * 29-Sep-2026: "yes, same treatment for the requester's lists" -- their home
 * and All your requests are one table, as the desk's two are.
 */
test.describe("a requester's two tables", () => {
  const HEADS = /Reference.*Instrument.*Customer.*Status.*Next step.*Updated/

  test('are one table: the same six headers, and the same Status filter', async ({ page }) => {
    await visit(page, 'requestor', '/requests')
    const home = await tabled(page)
    await expect(home.locator('.gh')).toHaveText(HEADS)
    await expect(home.getByRole('combobox', { name: 'Status' })).toBeVisible()

    await visit(page, 'requestor', '/requests/all')
    const all = page.locator('.dgrid.mineall[data-ready="true"]')
    await expect(all.locator('.lrow').first()).toBeVisible()
    await expect(all.locator('.gh')).toHaveText(HEADS)
    const status = all.getByRole('combobox', { name: 'Status' })
    // The stage table's words, the same the home says: never the words from before it.
    const offered = (await status.locator('option').allTextContents()).join(' ')
    expect(offered).not.toMatch(/Being packed at Chennai|Half-written/)

    // Its List view is the order card, as the home's is.
    await all.getByRole('button', { name: 'List', exact: true }).click()
    await expect(all.locator('.dgrid-list .order').first()).toBeVisible()
  })
})

test.describe('every case', () => {
  const CLOSED = at('closed')
  /** The whole row is the case's link, carried by its reference cell. */
  const row = (page: Page) => page.locator(`.dgrid .lrow:has(a.stretch[href$="${CLOSED.caseId}"])`)

  test('opens on the open cases, and reaches into the closed ones when they are asked for', async ({ page }) => {
    await open(page, 'desk', CLOSED, () => '/cases')
    await listed(page)
    await expect(row(page)).toHaveCount(0)

    await page.getByRole('button', { name: /^Closed · \d+$/ }).click()
    await expect(page).toHaveURL(/life=closed/)
    // Fifty rows are drawn at a time, so the one we want is found rather than scrolled to.
    const grid = await listed(page)
    await grid.getByRole('searchbox').fill(CLOSED.caseRef ?? '')
    await expect(row(page)).toBeVisible()
  })

  test('finds a closed case by its challan, without the switch being pressed', async ({ page }) => {
    expect(CLOSED.challanNumber, 'the closed scenario carries its forward challan').toBeTruthy()
    await open(page, 'desk', CLOSED, () => '/cases')
    const grid = await listed(page)
    await grid.getByRole('searchbox').fill(CLOSED.challanNumber ?? '')
    await expect(row(page)).toBeVisible()
  })

  test('opens a case from anywhere on its row', async ({ page }) => {
    await open(page, 'desk', CLOSED, () => `/cases?q=${encodeURIComponent(CLOSED.caseRef ?? '')}`)
    await listed(page)
    // The reference cell's link is stretched over the row: a press anywhere lands on it.
    await row(page).click()
    await expect(page).toHaveURL(new RegExp(`/cases/${CLOSED.caseId}`))
  })

  test('exports what is on screen', async ({ page }) => {
    await visit(page, 'desk', '/cases')
    const grid = await listed(page)
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      grid.getByRole('button', { name: 'Export · CSV' }).click(),
    ])
    expect(file.suggestedFilename()).toBe('dims-cases.csv')
  })
})

test.describe('what an approver decided', () => {
  test('answers the lens the old chips wrote, lights its own entry, and opens each decision as its record', async ({ page }) => {
    await visit(page, 'approver', '/approvals/decided?lens=approved')
    const grid = await listed(page)
    await expect(tile(page, 'Approved')).toHaveAttribute('aria-pressed', 'true')
    await expect(grid.locator('.count')).toHaveText(/^\d+ of \d+$/)
    // A decision cannot be changed, so it opens as a record of what was decided (25-Sep-2026).
    await expect(grid.locator('a.lrow[href^="/approvals/decided/"]').first()).toBeVisible()
    await expect(page.locator('.side a[aria-current="page"]')).toHaveText(/Decided/)
  })
})

test.describe('a return booked and papered', () => {
  test('needs the holder, whose row and card each open the dispatch in one tap', async ({ page }) => {
    await open(page, whose(HOME), HOME, () => '/requests')
    const home = await tabled(page)
    await tile(page, 'Action needed').click()
    await expect(page).toHaveURL(/tile=action/)

    // The table's row opens where their next step is taken, as a desk row does (28-Sep-2026).
    const row = home.locator(`a.lrow[href*="${HOME.requestId}"]`)
    await expect(row).toHaveAttribute('href', new RegExp(`/requests/${HOME.requestId}\\?do=handover`))
    await expect(row.locator('.ns-act')).toHaveText('It has gone')
    await row.click()
    await expect(page.getByRole('dialog')).toContainText('When did the carrier take it?')

    await open(page, whose(HOME), HOME, () => '/requests?tile=action')
    await carded(page)
    const card = page.locator('.dgrid.homeorders .order').filter({ has: page.locator(`a[href*="${HOME.requestId}"]`) })
    await expect(card).toContainText('Pickup scheduled — hand the box over')
    await card.getByRole('link', { name: 'It has gone' }).click()
    await expect(page).toHaveURL(new RegExp(`/requests/${HOME.requestId}\\?do=handover`))
    await expect(page.getByRole('dialog')).toContainText('When did the carrier take it?')
  })

  test('is with the holder on the desk, and not Ready to dispatch', async ({ page }) => {
    const q = encodeURIComponent(HOME.returnChallanNumber ?? '')
    await open(page, 'desk', HOME, () => `/today?open=withOthers&q=${q}`)
    await listed(page)
    const theReturn = page.locator(`.lrow[href$="${HOME.returnLegId}"]`)
    await expect(theReturn).toContainText('to hand over')

    await visit(page, 'desk', `/today?tab=ship&q=${q}`)
    await expect(page.locator('.dgrid[data-ready="true"] .dgrid-empty')).toBeVisible()
    await expect(page.locator(`.lrow[href$="${HOME.returnLegId}"]`)).toHaveCount(0)
  })
})
