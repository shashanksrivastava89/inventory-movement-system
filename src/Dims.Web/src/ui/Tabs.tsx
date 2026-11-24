/**
 * Tabs, for a screen that is several screens.
 *
 * Used sparingly and only where the alternative is scrolling: the master data
 * console holds five separate things that have nothing to say to each other,
 * and stacking them made a page a metre tall in which the thing you came for
 * was always somewhere else.
 *
 * Which tab is open lives in the address, so a reload and a shared link agree
 * — the same rule the bucket tiles follow.
 */

import { useId, useRef } from 'react'
import { useRoute } from '../app/router'

export interface TabSpec {
  readonly key: string
  readonly label: string
  /** A number worth knowing before opening it. */
  readonly n?: number | null | undefined
}

/**
 * A tab list the arrow keys drive.
 *
 * `role="tablist"` promises a keyboard that behaves a particular way: one stop
 * in the tab order for the whole strip, and the arrows to move between tabs.
 * We had the role and none of the behaviour, which is worse than no role at
 * all — a screen reader announces "tab, 1 of 5" and the keys it then tells you
 * to press do nothing.
 *
 * `panelId` names the region a tab opens, so the two are joined; the screen
 * puts the same id on whatever it renders underneath.
 */
export function Tabs({
  tabs,
  open,
  onOpen,
  panelId,
}: {
  tabs: readonly TabSpec[]
  open: string
  onOpen: (key: string) => void
  panelId?: string | undefined
}) {
  const strip = useRef<HTMLDivElement>(null)
  const base = useId()

  const move = (from: number, to: number) => {
    const next = tabs[(to + tabs.length) % tabs.length]
    if (!next || next.key === tabs[from]?.key) return
    onOpen(next.key)
    // Focus follows selection, which is what a tablist is expected to do.
    requestAnimationFrame(() => {
      strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[(to + tabs.length) % tabs.length]?.focus()
    })
  }

  const onKey = (event: React.KeyboardEvent<HTMLButtonElement>, at: number) => {
    const keys: Record<string, number> = {
      ArrowRight: at + 1,
      ArrowLeft: at - 1,
      Home: 0,
      End: tabs.length - 1,
    }
    const to = keys[event.key]
    if (to === undefined) return
    event.preventDefault()
    move(at, to)
  }

  return (
    <div className="tabs" role="tablist" ref={strip}>
      {tabs.map((tab, at) => {
        const on = open === tab.key
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`${base}-${tab.key}`}
            aria-selected={on}
            // One stop for the strip: Tab reaches the open one, arrows do the rest.
            tabIndex={on ? 0 : -1}
            {...(panelId ? { 'aria-controls': panelId } : {})}
            className={`tab${on ? ' on' : ''}`}
            onKeyDown={(event) => onKey(event, at)}
            onClick={() => onOpen(tab.key)}
          >
            {tab.label}
            {tab.n !== null && tab.n !== undefined ? <span className="tn">{tab.n}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

/** Which tab is open, held in the address rather than in the component. */
export function useTab(fallback: string, name = 'tab'): [string, (key: string) => void] {
  const route = useRoute()
  const open = route.query.get(name) ?? fallback
  return [open, (key: string) => route.setQuery({ [name]: key === fallback ? null : key })]
}
