/**
 * Light, dark, or whatever the system says (24-Sep-2026: "add dark mode").
 *
 * A person's choice, kept in their browser under `dims.theme` the way the grid's view is
 * (`dims.layout`): it is how they like to read, not a fact about DIMS, so it never goes to the
 * API. The page root carries the resolved answer as `data-theme`, and each stylesheet
 * redefines its tokens once under `:root[data-theme="dark"]`, for the screen only -- a printed
 * challan or review is always paper. "System" follows the operating system as it changes, the
 * way a phone's does at dusk.
 *
 * The first frame is the navy splash in either theme (`index.html`), so the answer is painted
 * before React draws anything and no screen ever flashes the other way.
 */

import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

export const THEME_CHOICES: readonly { readonly value: ThemeChoice; readonly label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

const KEY = 'dims.theme'
const QUERY = '(prefers-color-scheme: dark)'

/** What this browser was told, or "system" when it was told nothing it can read. */
export function storedTheme(): ThemeChoice {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

function systemIsDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia(QUERY).matches
}

/** The theme a choice comes to, given what the system prefers. Pure, for the tests. */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  return choice === 'system' ? (systemDark ? 'dark' : 'light') : choice
}

let current: ThemeChoice = 'system'
let shown: Theme = 'light'
const listeners = new Set<() => void>()

function paint(): void {
  shown = resolveTheme(current, systemIsDark())
  const root = document.documentElement
  root.dataset.theme = shown
  // Native controls and scrollbars follow: a date picker drawn light on a dark page glares.
  root.style.colorScheme = shown
  for (const listener of listeners) listener()
}

let started = false

/** Paint the stored choice, and follow the system from now on while the choice is "system". */
export function startTheme(): void {
  current = storedTheme()
  paint()
  if (started || typeof matchMedia !== 'function') return
  started = true
  matchMedia(QUERY).addEventListener('change', () => {
    if (current === 'system') paint()
  })
}

export function setTheme(choice: ThemeChoice): void {
  current = choice
  try {
    if (choice === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    // A private window keeps the choice for this visit, which is all it can.
  }
  paint()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The choice, what it came to, and the way to change it. */
export function useTheme(): { choice: ThemeChoice; shown: Theme; set: (choice: ThemeChoice) => void } {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => `${current}:${shown}`,
    () => 'system:light',
  )
  const [choice, theme] = snapshot.split(':') as [ThemeChoice, Theme]
  return { choice, shown: theme, set: setTheme }
}
