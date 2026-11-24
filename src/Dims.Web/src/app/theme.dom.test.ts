/**
 * Light, dark, or the system's: what a choice comes to, and that it is remembered.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveTheme } from './theme'

/** The module holds the choice and its one listener, so each test starts from a fresh copy. */
const fresh = async () => {
  vi.resetModules()
  return import('./theme')
}

/** A system preference the test can flip, the way dusk flips a phone's. */
function systemPrefers(dark: boolean) {
  const listeners = new Set<() => void>()
  const query = {
    get matches() {
      return dark
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', () => query)
  return {
    flip(to: boolean) {
      dark = to
      for (const listener of listeners) listener()
    },
  }
}

const painted = () => document.documentElement.dataset.theme

describe('what a choice comes to', () => {
  it('is itself, unless it is the system, which answers for it', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })
})

describe('the choice, kept in this browser', () => {
  beforeEach(() => {
    localStorage.clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('reads anything it does not recognise as following the system', async () => {
    const { storedTheme } = await fresh()
    expect(storedTheme()).toBe('system')
    localStorage.setItem('dims.theme', 'purple')
    expect(storedTheme()).toBe('system')
    localStorage.setItem('dims.theme', 'dark')
    expect(storedTheme()).toBe('dark')
  })

  it('paints the root, remembers an explicit choice and forgets "system"', async () => {
    systemPrefers(false)
    const { setTheme, startTheme } = await fresh()
    startTheme()
    expect(painted()).toBe('light')

    setTheme('dark')
    expect(painted()).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')
    expect(localStorage.getItem('dims.theme')).toBe('dark')

    setTheme('system')
    expect(painted()).toBe('light')
    expect(localStorage.getItem('dims.theme')).toBeNull()
  })

  it('follows the system as it changes while the choice is the system, and not otherwise', async () => {
    const system = systemPrefers(false)
    const { setTheme, startTheme } = await fresh()
    startTheme()
    setTheme('system')
    system.flip(true)
    expect(painted()).toBe('dark')

    setTheme('light')
    system.flip(false)
    system.flip(true)
    expect(painted()).toBe('light')
  })
})
