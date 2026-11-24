/**
 * The router. Hand-written, because the app needs four things — a path, a
 * query, a back button and a real <a href> — and none of them is worth a
 * dependency in an app whose entire runtime is react and react-dom.
 *
 * Two rules it keeps:
 *
 *  - A row is a link. Every navigable thing renders an <a href> that works
 *    with the middle mouse button, with ctrl held, and in a copied address.
 *    The click handler is an optimisation, not the mechanism.
 *  - Filters live in the query. Opening a bucket, typing in a search box or
 *    picking a status writes to the URL with replace, so Back leaves the page
 *    rather than undoing a click, and a shared link opens what the sender saw.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type ReactNode,
} from 'react'
import { match, type Match } from './routes'

// ---- the store ------------------------------------------------------------
// One subscription for the whole app: React 18's useSyncExternalStore reads it,
// so a navigation is one render rather than one per listener.

let current = locationKey()
const listeners = new Set<() => void>()

/**
 * Whether the last change of address was Back or Forward.
 *
 * It decides where the page starts: a new place starts at the top, and a place
 * you are returning to starts where you left it. Going Back from a case to a
 * list of eighteen and landing at the top, with no idea which row you had just
 * opened, is the thing this fixes.
 */
let wentBack = false

function locationKey(): string {
  return `${window.location.pathname}${window.location.search}`
}

function publish(): void {
  const next = locationKey()
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function snapshot(): string {
  return current
}

if (typeof window !== 'undefined') {
  // The browser's own restoration races an app that renders its content after
  // a fetch: it scrolls a page that is still one line tall, then gives up.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'
  window.addEventListener('popstate', () => {
    wentBack = true
    publish()
  })
}

export function navigate(to: string, options?: { replace?: boolean }): void {
  const url = new URL(to, window.location.origin)
  const next = `${url.pathname}${url.search}`
  if (next === current && !options?.replace) return
  // Where this page was, remembered on the entry being left rather than in a
  // map: the browser keeps it across a reload and throws it away with the
  // entry, which is exactly the lifetime it should have.
  window.history.replaceState({ ...(window.history.state ?? {}), y: window.scrollY }, '')
  if (options?.replace) window.history.replaceState(null, '', next)
  else window.history.pushState(null, '', next)
  publish()
}

// ---- the hook -------------------------------------------------------------

export interface RouteState {
  /** The path, without the query. */
  readonly path: string
  readonly query: URLSearchParams
  readonly params: Readonly<Record<string, string>>
  readonly match: Match | null
  /**
   * Change the query in place. Replaces by default and never scrolls, because
   * a filter is not a place you came from.
   */
  setQuery(patch: Record<string, string | null | undefined>, options?: { replace?: boolean }): void
}

const RouteContext = createContext<RouteState | null>(null)

export function RouterProvider({ children }: { children: ReactNode }) {
  const key = useSyncExternalStore(subscribe, snapshot, snapshot)

  const value = useMemo<RouteState>(() => {
    const [path = '/', search = ''] = key.split('?')
    const query = new URLSearchParams(search)
    const found = match(path)
    return {
      path,
      query,
      params: found?.params ?? {},
      match: found,
      setQuery(patch, options) {
        const next = new URLSearchParams(window.location.search)
        for (const [name, value] of Object.entries(patch)) {
          if (value === null || value === undefined || value === '') next.delete(name)
          else next.set(name, value)
        }
        const text = next.toString()
        navigate(`${window.location.pathname}${text ? `?${text}` : ''}`, { replace: options?.replace !== false })
      },
    }
  }, [key])

  /**
   * Where the page starts, and where the keyboard is.
   *
   * A new place starts at the top with focus on `<main>`, so the next Tab is
   * inside the page rather than back at the top of the sidebar and so a screen
   * reader announces where it has arrived. Back returns to where you were —
   * retried for a few frames, because the content usually arrives from a fetch
   * after this runs and you cannot scroll to 900px on a page 200px tall.
   *
   * A filter on the same page is neither: it does not move and does not steal
   * the keyboard from the control that set it.
   */
  const firstRender = useRef(true)
  useEffect(() => {
    const back = wentBack
    wentBack = false
    const y = back ? Number((window.history.state as { y?: number } | null)?.y ?? 0) : 0

    if (!firstRender.current) document.getElementById(MAIN_ID)?.focus({ preventScroll: true })
    firstRender.current = false

    if (y === 0) {
      window.scrollTo(0, 0)
      return
    }

    /*
     * Keep asking until it lands.
     *
     * The page is one heading tall when this runs — its rows arrive from a
     * fetch a few hundred milliseconds later — and you cannot scroll to 600px
     * on a page 200px high. A fixed number of frames was not enough: measured
     * on the case list, the content arrived after the twentieth and the
     * restore had already given up. So it retries until the scroll takes,
     * until the person scrolls themselves, or until a second has gone by, in
     * which case the page is genuinely shorter than it was and the top is the
     * honest answer.
     *
     * A timer rather than `requestAnimationFrame`, because rAF does not run in
     * a hidden tab — and a page restored in the background and correct when
     * somebody looks at it is the whole point.
     */
    const deadline = Date.now() + 1000
    let timer = 0
    let theirs = false
    const stop = () => {
      theirs = true
    }
    const settle = () => {
      if (theirs) return
      window.scrollTo(0, y)
      if (Math.abs(window.scrollY - y) > 2 && Date.now() < deadline) timer = window.setTimeout(settle, 24)
    }
    settle()
    window.addEventListener('wheel', stop, { passive: true, once: true })
    window.addEventListener('touchstart', stop, { passive: true, once: true })

    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('wheel', stop)
      window.removeEventListener('touchstart', stop)
    }
  }, [value.path])

  return <RouteContext.Provider value={value}>{children}</RouteContext.Provider>
}

export function useRoute(): RouteState {
  const value = useContext(RouteContext)
  if (!value) throw new Error('useRoute outside RouterProvider')
  return value
}

export function useParam(name: string): string {
  return useRoute().params[name] ?? ''
}

/** What `<main>` is called, so the skip link and the focus move agree. */
export const MAIN_ID = 'main'

/**
 * The same thing as a component.
 *
 * A deep screen returns early while it is loading, so the hook cannot be
 * called unconditionally at the top — and what it would say up there is
 * "Loading" anyway. Rendered next to the heading, it says what the heading
 * says.
 */
export function DocumentTitle({ detail }: { detail?: string | null | undefined }) {
  useDocumentTitle(detail)
  return null
}

/**
 * What the browser tab says.
 *
 * Every tab read "DIMS", so eleven of them were indistinguishable — and a
 * browser's own history and a bookmark are made of this string. The route's
 * title is the default; a deep screen passes what it is looking at, because
 * "Movement" is not a tab you can pick out of eleven either.
 */
export function useDocumentTitle(detail?: string | null | undefined): void {
  const route = useRoute()
  const base = route.match?.route.title ?? 'DIMS'
  useEffect(() => {
    const said = detail ? `${detail} · ${base}` : base
    document.title = said === 'DIMS' ? said : `${said} · DIMS`
  }, [base, detail])
}

// ---- links ----------------------------------------------------------------

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string
  replace?: boolean | undefined
}

/**
 * A real anchor. Only a plain left click is intercepted: a modified click, a
 * link with a target, and anything that leaves the app (the API's printable
 * challan, a stored file, the sign-out route) is left to the browser.
 */
export function Link({ href, replace, onClick, target, rel, children, ...rest }: LinkProps) {
  const handle = useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event)
      if (event.defaultPrevented) return
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (target && target !== '_self') return
      if (!href.startsWith('/') || href.startsWith('//')) return
      // A path with a dot is served by the API, not by the app.
      if (href.split('?')[0]?.includes('.')) return
      event.preventDefault()
      navigate(href, replace === undefined ? {} : { replace })
    },
    [href, replace, onClick, target],
  )

  return (
    <a href={href} onClick={handle} {...(target ? { target } : {})} {...(rel ? { rel } : {})} {...rest}>
      {children}
    </a>
  )
}
