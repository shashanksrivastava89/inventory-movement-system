import { useEffect } from 'react'

/**
 * Hold the page still while something is open over it.
 *
 * Both the sheet and the viewer sit on `.backdrop`, and both had the page
 * sliding underneath them: a scroll meant for a zoomed scan moved the list
 * behind it instead, and closing left you somewhere you had not chosen to be.
 *
 * ## Why this counts rather than saves and restores
 *
 * It used to capture `body.style.overflow` on mount and put it back on
 * unmount. With one layer that is fine. With two it depends on the order they
 * are cleaned up in, and React does not promise the order you want:
 *
 *   open a rail stop   lock A captures ''        sets hidden
 *   open a paper       lock B captures 'hidden'  sets hidden
 *   both close         A restores ''  ...then B restores 'hidden'
 *
 * and the page is frozen, permanently, with no dialog on screen to explain
 * it. Which is exactly what happened: open a stop on The route, open the
 * paper inside it, close them, and the page would not scroll again until it
 * was reloaded.
 *
 * A count has no order to get wrong. The last layer out is the one that
 * clears, whichever order they leave in.
 *
 * The scrollbar's width is given back as padding, or the page jumps sideways
 * by however wide the bar is at the moment it disappears.
 */
let held = 0

function lock(): void {
  held += 1
  if (held > 1) return
  const { body } = document
  const gap = window.innerWidth - document.documentElement.clientWidth
  body.style.overflow = 'hidden'
  if (gap > 0) body.style.paddingRight = `${gap}px`
}

function release(): void {
  held = Math.max(0, held - 1)
  if (held > 0) return
  const { body } = document
  body.style.overflow = ''
  body.style.paddingRight = ''
}

export function useLockScroll(active: boolean): void {
  useEffect(() => {
    if (!active) return
    lock()
    return release
  }, [active])
}

/**
 * Let the page go, whatever is still counting.
 *
 * A safety valve for the one case a count cannot catch: a layer whose effect
 * never cleaned up because the tree it was in was thrown away by an error
 * boundary. Called when the shell recovers.
 */
export function releaseScrollLock(): void {
  held = 0
  release()
}
