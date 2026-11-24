/**
 * What changes when the address does.
 *
 * Every browser tab read "DIMS", so eleven of them were indistinguishable —
 * and a bookmark, a history entry and an alt-tab are all made of that string.
 * Navigating also left the keyboard wherever it was, usually on a row that no
 * longer existed, so the next Tab started again at the top of the sidebar.
 *
 * Scroll restoration is not here: jsdom has no layout, so `scrollY` is always
 * zero and a test of it would pass whatever the code did. It is verified in a
 * real browser instead, and the retry loop it needs is why — the page is one
 * heading tall when the restore runs.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { DocumentTitle, Link, MAIN_ID, RouterProvider, navigate, useRoute } from './router'

function Page() {
  const route = useRoute()
  return (
    <div>
      <a href={`#${MAIN_ID}`} className="skip">
        Skip to the page
      </a>
      <nav>
        <Link href="/cases">Cases</Link>
        <Link href="/today">Today</Link>
      </nav>
      <main id={MAIN_ID} tabIndex={-1}>
        <h1>{route.path}</h1>
        {route.path === '/cases' ? <DocumentTitle detail="CASE-2026-0226" /> : <DocumentTitle />}
      </main>
    </div>
  )
}

beforeEach(() => {
  // Through `navigate`, not `pushState`: the store reads the address once at
  // import and is only told about a change by the two things that make one.
  navigate('/today', { replace: true })
  document.title = 'DIMS'
})

describe('the browser tab', () => {
  it('says which screen it is', async () => {
    render(
      <RouterProvider>
        <Page />
      </RouterProvider>,
    )
    await waitFor(() => expect(document.title).toBe('Active requests · DIMS'))
  })

  it('says what a deep screen is looking at, because "Movement" is eleven tabs', async () => {
    const user = userEvent.setup()
    render(
      <RouterProvider>
        <Page />
      </RouterProvider>,
    )
    await user.click(screen.getByRole('link', { name: 'Cases' }))
    await waitFor(() => expect(document.title).toBe('CASE-2026-0226 · Cases · DIMS'))
  })
})

describe('the keyboard when the page changes', () => {
  it('lands in the page rather than back at the top of the sidebar', async () => {
    const user = userEvent.setup()
    render(
      <RouterProvider>
        <Page />
      </RouterProvider>,
    )
    await user.click(screen.getByRole('link', { name: 'Cases' }))
    await waitFor(() => expect(document.getElementById(MAIN_ID)).toHaveFocus())
  })

  /**
   * Not on the first render, though: arriving at a page should leave the skip
   * link as the first thing Tab reaches, which is what it is for.
   */
  it('leaves the keyboard alone when the page first opens', () => {
    render(
      <RouterProvider>
        <Page />
      </RouterProvider>,
    )
    expect(document.getElementById(MAIN_ID)).not.toHaveFocus()
  })

  it('offers a way past the sidebar before anything else', async () => {
    const user = userEvent.setup()
    render(
      <RouterProvider>
        <Page />
      </RouterProvider>,
    )
    await user.tab()
    expect(screen.getByRole('link', { name: 'Skip to the page' })).toHaveFocus()
  })
})

describe('a filter is not a place', () => {
  it('does not take the keyboard when only the query changes', async () => {
    render(
      <RouterProvider>
        <Page />
      </RouterProvider>,
    )
    const main = document.getElementById(MAIN_ID)
    navigate('/today?open=needsYou', { replace: true })
    await waitFor(() => expect(window.location.search).toBe('?open=needsYou'))
    expect(main).not.toHaveFocus()
  })
})
