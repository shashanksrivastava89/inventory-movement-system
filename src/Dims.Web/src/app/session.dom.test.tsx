/**
 * Switching person, and what happens when the switch lands on nobody.
 *
 * Both faults here were reported from a UAT round, and neither is visible
 * outside a render loop.
 *
 * The first: the address went into a module variable, so it lasted exactly as
 * long as the document. F5, a restored tab, or any link that reloaded the page
 * put you back to whoever `DEV_USER_EMAIL` names — Jorja, on UAT — while the
 * screens carried on showing the name you had chosen.
 *
 * The second: two of the switcher's entries name an account that environment
 * did not hold. The shell drew the new persona's screens over the old person's
 * identity and every request behind them answered 401, so the switcher looked
 * like it had silently gone back to Jorja.
 */

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dims, getActingAs, setActingAs } from '../api/client'
import { SessionProvider, useSession } from './session'

const JORJA = {
  signedIn: true,
  id: 'a',
  email: 'jorja_dornan@example.com',
  displayName: 'Jorja Dornan',
  division: null,
  roles: ['SALES_ADMIN', 'SYS_ADMIN', 'APPROVER', 'FINANCE_ASSETS', 'REQUESTOR'],
  authMode: 'open',
}

const FEARGAL = {
  signedIn: true,
  id: 'n',
  email: 'feargal_butala@example.com',
  displayName: 'Feargal Butala',
  division: 'LSG',
  roles: ['APPROVER'],
  authMode: 'open',
}

/** What the API answers with when the address resolves to nobody. */
class NoSuchPerson extends Error {
  readonly code = 'SIGN_IN_REQUIRED'
  constructor() {
    super('Sign-in required.')
  }
}

/** Whoever `x-dims-dev-user` names, or the environment's default. */
function whoever(): Promise<unknown> {
  const acting = getActingAs()
  if (!acting) return Promise.resolve(JORJA)
  if (acting === FEARGAL.email) return Promise.resolve(FEARGAL)
  if (acting === JORJA.email) return Promise.resolve(JORJA)
  return Promise.reject(new NoSuchPerson())
}

function Who() {
  const session = useSession()
  if (session.loading) return <p>Checking.</p>
  return (
    <>
      <p data-testid="who">{session.me?.displayName ?? 'nobody'}</p>
      <p data-testid="persona">{session.persona}</p>
      <p data-testid="failed">{session.switchFailed ?? ''}</p>
      <button type="button" onClick={() => session.switchPersona('approver', FEARGAL.email)}>
        Be Feargal
      </button>
      <button type="button" onClick={() => session.switchPersona('sysadmin', 'nobody@example.com')}>
        Be nobody
      </button>
    </>
  )
}

beforeEach(() => {
  setActingAs(null)
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.spyOn(dims, 'me').mockImplementation(whoever as typeof dims.me)
  vi.spyOn(dims, 'settings').mockResolvedValue({ hiddenScreens: [] } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
  setActingAs(null)
  window.sessionStorage.clear()
})

describe('switching to somebody this environment has', () => {
  it('takes their identity and their screens', async () => {
    render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await screen.findByText('Jorja Dornan')

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Be Feargal' }))
    })
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Feargal Butala'))
    expect(screen.getByTestId('persona').textContent).toBe('approver')
  })

  /**
   * The reload. A fresh provider, as a new document would build, with nothing
   * carried over but what the tab itself remembers.
   */
  it('is still them after the page is loaded again', async () => {
    const first = render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await screen.findByText('Jorja Dornan')
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Be Feargal' }))
    })
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Feargal Butala'))

    first.unmount()
    setActingAs(null)

    render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Feargal Butala'))
    expect(screen.getByTestId('persona').textContent).toBe('approver')
  })
})

describe('switching to somebody this environment does not have', () => {
  it('stays as who you were, and says so', async () => {
    render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await screen.findByText('Jorja Dornan')

    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Be nobody' }))
    })

    await waitFor(() => expect(screen.getByTestId('failed').textContent).toContain('nobody@example.com'))
    // The identity, the persona and the header all go back together; a shell
    // drawing one person's screens over another person's data is the fault.
    expect(screen.getByTestId('who').textContent).toBe('Jorja Dornan')
    expect(screen.getByTestId('persona').textContent).toBe('admin')
    expect(getActingAs()).toBe(null)
  })

  /**
   * A tab restored into an environment that has been reseeded since. Dropping
   * the remembered address and asking again is the difference between a
   * working app and a tab that has to be closed.
   */
  it('forgets a remembered address that no longer resolves', async () => {
    window.sessionStorage.setItem(
      'dims.actingAs',
      JSON.stringify({ email: 'gone@example.com', persona: 'finance' }),
    )
    render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Jorja Dornan'))
    expect(window.sessionStorage.getItem('dims.actingAs')).toBe(null)
  })
})

describe('a link that opens as somebody', () => {
  /**
   * `?devUser=` exists so a person can open UAT already as themselves rather
   * than hunting for their name in a list of sixty-eight. It used to last
   * exactly one page load: press a nav entry and you were whoever the tab had
   * been before, which is the fault the remembering was added to fix arriving
   * by a different door.
   */
  it('is remembered, so the next page load is still them', async () => {
    window.history.replaceState({}, '', `/today?devUser=${FEARGAL.email}`)
    const first = render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Feargal Butala'))
    // And it takes itself off the address, so a copied link carries nobody.
    expect(window.location.search).toBe('')

    first.unmount()
    setActingAs(null)

    render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Feargal Butala'))
    expect(screen.getByTestId('persona').textContent).toBe('approver')
  })
})

describe('a persona the account cannot wear', () => {
  /**
   * Remembered from before a reseed. The shell would bounce it anyway, and a
   * bounce with no explanation reads as a broken link.
   */
  it('falls back to the one their roles give them', async () => {
    window.sessionStorage.setItem('dims.actingAs', JSON.stringify({ email: FEARGAL.email, persona: 'sysadmin' }))
    render(
      <SessionProvider>
        <Who />
      </SessionProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('who').textContent).toBe('Feargal Butala'))
    expect(screen.getByTestId('persona').textContent).toBe('approver')
  })
})
