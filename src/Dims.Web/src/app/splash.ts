/**
 * The splash, held long enough to be seen (24-Sep-2026: "ensure the splash screen persists for
 * a few seconds so the user gets to see the brand logo and system name").
 *
 * Once per tab: the first load holds until SPLASH_MIN_MS after the page began, then the truck
 * drives off into the app; a reload in the same tab gives way the moment DIMS is ready. The
 * splash lies over the app (App.tsx), so the first screen loads underneath the whole time and
 * the hold costs nothing but the wait itself.
 */

import { useEffect, useState } from 'react'

/** The brand is on show at least this long after the page began, the first time in a tab. */
export const SPLASH_MIN_MS = 2200
const SPLASH_EXIT_MS = 520
const SPLASH_QUICK_MS = 180
const SPLASHED = 'dims.splashed'

/** How much longer the splash holds once DIMS is ready. Pure, for the tests. */
export function splashHold(firstInTab: boolean, sincePageStart: number): number {
  return firstInTab ? Math.max(0, SPLASH_MIN_MS - sincePageStart) : 0
}

function firstInTab(): boolean {
  try {
    return sessionStorage.getItem(SPLASHED) !== '1'
  } catch {
    return true
  }
}

/** Where the splash is: on, on its way out, or gone. */
export function useSplash(loading: boolean): { phase: 'on' | 'leaving' | 'off'; first: boolean } {
  const [first] = useState(firstInTab)
  const [phase, setPhase] = useState<'on' | 'leaving' | 'off'>('on')
  useEffect(() => {
    if (loading || phase !== 'on') return
    const hold = setTimeout(() => {
      try {
        sessionStorage.setItem(SPLASHED, '1')
      } catch {
        // A private window shows the brand again next time, which is no great loss.
      }
      setPhase('leaving')
    }, splashHold(first, performance.now()))
    return () => clearTimeout(hold)
  }, [loading, phase, first])
  useEffect(() => {
    if (phase !== 'leaving') return
    const gone = setTimeout(() => setPhase('off'), first ? SPLASH_EXIT_MS : SPLASH_QUICK_MS)
    return () => clearTimeout(gone)
  }, [phase, first])
  return { phase, first }
}
