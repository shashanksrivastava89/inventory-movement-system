/**
 * Keeping the keyboard inside the thing that is open, and giving it back.
 *
 * A sheet and the paper viewer are modal: everything behind them is inert to
 * the mouse and was not inert to Tab. Pressing Tab six times in a sheet walked
 * out of it into the page underneath, where the focus ring is invisible
 * because the backdrop is over it — so a keyboard user typed into a form they
 * could no longer see. Closing then dropped focus on `<body>`, which is where
 * a screen reader loses its place and a keyboard user starts again from the
 * top of the page.
 *
 * ## Layers
 *
 * A rail stop opens a sheet; a paper inside it opens the viewer. Two traps at
 * once fight over Tab, so only the newest one is live. The stack is a
 * module-level array rather than context because the viewer and the sheet are
 * separate providers that know nothing about each other — which is right, and
 * is exactly why the ordering has to live outside both.
 */

import { useEffect, useRef, type RefObject } from 'react'

/** Newest last. Only the last one answers Tab. */
const layers: symbol[] = []

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function focusableIn(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (node) => node.offsetWidth > 0 || node.offsetHeight > 0 || node === document.activeElement,
  )
}

/**
 * Hold Tab inside `box` while this layer is the newest one open.
 *
 * What gets focus when it opens: whatever carries `data-autofocus`, else the
 * first field, else the first control there is. The viewer marks its Close
 * button, because the alternative is focus landing in an iframe that swallows
 * every key the parent was listening for.
 */
export function useFocusTrap(box: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const mine = Symbol('layer')
    layers.push(mine)
    const onTop = () => layers[layers.length - 1] === mine

    const panel = box.current
    if (panel) {
      const target =
        panel.querySelector<HTMLElement>('[data-autofocus]') ??
        panel.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, select') ??
        focusableIn(panel)[0]
      target?.focus()
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !onTop()) return
      const panelNow = box.current
      if (!panelNow) return
      const inside = focusableIn(panelNow)
      if (inside.length === 0) {
        event.preventDefault()
        return
      }
      const first = inside[0] as HTMLElement
      const last = inside[inside.length - 1] as HTMLElement
      const here = document.activeElement

      // Outside entirely — a click on the backdrop, or focus dropped to body.
      if (!here || !panelNow.contains(here)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (!event.shiftKey && here === last) {
        event.preventDefault()
        first.focus()
      } else if (event.shiftKey && here === first) {
        event.preventDefault()
        last.focus()
      }
    }

    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      const at = layers.indexOf(mine)
      if (at >= 0) layers.splice(at, 1)
    }
  }, [box])
}

/**
 * Give the keyboard back to whatever opened this.
 *
 * Re-read at unmount rather than trusted from mount: the element may have been
 * removed while the sheet was open — a row that the act itself deleted — and
 * focusing a detached node silently does nothing, which leaves focus on
 * `<body>` exactly as before.
 */
export function useRestoreFocus(): void {
  const from = useRef<HTMLElement | null>(null)
  if (from.current === null && typeof document !== 'undefined') {
    const active = document.activeElement
    from.current = active instanceof HTMLElement ? active : null
  }

  useEffect(
    () => () => {
      const back = from.current
      if (back && back.isConnected) back.focus()
    },
    [],
  )
}

/** True while `layer` is the newest one open. Exported for the Escape handlers. */
export function isTopLayer(box: HTMLElement | null): boolean {
  if (!box) return false
  const open = document.querySelectorAll('.backdrop')
  return open.length === 0 || open[open.length - 1]?.contains(box) === true
}
