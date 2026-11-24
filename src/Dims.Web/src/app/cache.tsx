/**
 * One copy of the lists, shared.
 *
 * Five screens each asked the API for the whole case list on mount, so moving
 * between them refetched the same rows four times and a screen could show a
 * different world from the one beside it. This keeps one copy per key, hands
 * it to everyone who asks, and refreshes it when something is written.
 *
 * Deliberately small — a Map, a version counter and `useSyncExternalStore`.
 * The rule that makes it safe is that nothing here is written except through
 * `useAction`, which names what it invalidates.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  ApiError,
  dims,
  type ApprovalRow,
  type CaseSummary,
  type Category,
  type ChaseBoard,
  type DocketPapers,
  type LegAction,
  type RequestSummary,
} from '../api/client'
import { KEYS, type CaseLife, type RequestLife } from './store/keys'
import { useToast } from '../ui/Toast'

interface Entry {
  data: unknown
  at: number
  error: ApiError | null
  loading: boolean
  promise: Promise<unknown> | null
  /**
   * Bumped every time the row is marked stale. An answer that comes back
   * under an older number is thrown away: it was asked for before the write
   * that invalidated it, so it would put the old world back on the screen.
   */
  gen: number
}

const store = new Map<string, Entry>()
const listeners = new Set<() => void>()
let version = 0

function bump(): void {
  version += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function read(): number {
  return version
}

const DEFAULT_MAX_AGE = 15_000

function load(key: string, fetcher: () => Promise<unknown>, maxAge: number): void {
  const entry = store.get(key)
  /**
   * A failure is a result, and it has an age like any other.
   *
   * This used to read `!entry.error`, so an entry that had failed was never
   * fresh and every pass through `load` fetched again. With the effect below
   * running on every store change, and every fetch bumping the store, that is
   * a hot loop: one 404 on a deep link produced four thousand requests in
   * about a minute, and the screen sat on "Loading." throughout.
   *
   * Nothing is lost by letting a failure settle. An explicit retry — the
   * "Try again" on the error card — goes through `refresh()`, which sets the
   * age to zero and fetches immediately.
   */
  const fresh = entry && Date.now() - entry.at < maxAge
  if (fresh || entry?.promise) return

  const gen = entry?.gen ?? 0
  const next: Entry = {
    data: entry?.data ?? null,
    at: entry?.at ?? 0,
    error: null,
    loading: true,
    promise: null,
    gen,
  }
  const stale = (): boolean => (store.get(key)?.gen ?? gen) !== gen
  const promise = fetcher()
    .then((data) => {
      if (stale()) return
      store.set(key, { data, at: Date.now(), error: null, loading: false, promise: null, gen })
    })
    .catch((error: unknown) => {
      if (stale()) return
      const current = store.get(key)
      store.set(key, {
        data: current?.data ?? null,
        at: Date.now(),
        error:
          error instanceof ApiError
            ? error
            : new ApiError(0, 'NETWORK', 'Could not reach DIMS. Check your connection and try again.'),
        loading: false,
        promise: null,
        gen,
      })
    })
    .finally(bump)
  next.promise = promise
  store.set(key, next)
  bump()
}

/**
 * Start a load before any screen asks for it: `app/prefetch.ts`, while the app
 * asks who you are. The screen's own `useResource` with the same key finds the
 * answer, or its promise, and asks for nothing again.
 */
export function prefetch(key: string, fetcher: () => Promise<unknown>, maxAge = DEFAULT_MAX_AGE): void {
  load(key, fetcher, maxAge)
}

/**
 * Mark everything under these prefixes stale, and let it reload underneath
 * whatever is on screen.
 *
 * This used to delete the rows. Deleting them meant the screen lost its data
 * for as long as the round trip took, so attaching a paper — or recording any
 * step at all — blanked the whole page to "Loading." and put it back. The rows
 * are still true until the answer arrives; only their age is wrong.
 */
export function invalidate(...prefixes: readonly string[]): void {
  for (const [key, entry] of [...store.entries()]) {
    if (!prefixes.some((prefix) => key.startsWith(prefix))) continue
    store.set(key, { ...entry, at: 0, loading: true, promise: null, gen: entry.gen + 1 })
  }
  bump()
}

/** Everything, when the person acting changes. */
export function clearCache(): void {
  store.clear()
  bump()
}

export interface Resource<T> {
  readonly data: T | null
  readonly loading: boolean
  readonly error: ApiError | null
  refresh(): void
}

export function useResource<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options?: { maxAge?: number | undefined },
): Resource<T> {
  const maxAge = options?.maxAge ?? DEFAULT_MAX_AGE
  const fetchRef = useRef(fetcher)
  fetchRef.current = fetcher

  const written = useSyncExternalStore(subscribe, read, read)

  /**
   * Re-runs when the key changes, and when anything in the store is written.
   *
   * The second is what makes `invalidate()` work — this hook has no way to be
   * told that its own key went stale, so it watches the whole store and asks
   * `load` whether there is anything to do. That is the design `app/store/`
   * replaces with per-key listeners; until then, naming the dependency is
   * still better than the bare effect this had, which re-ran on every render
   * of every parent.
   */
  useEffect(() => {
    if (key) load(key, () => fetchRef.current(), maxAge)
  }, [key, maxAge, written])

  const entry = key ? store.get(key) : undefined

  const refresh = useCallback(() => {
    if (!key) return
    const entry = store.get(key)
    if (entry) store.set(key, { ...entry, at: 0, loading: true, promise: null, gen: entry.gen + 1 })
    bump()
  }, [key])

  return {
    data: (entry?.data as T | null) ?? null,
    loading: entry?.loading ?? key !== null,
    error: entry?.error ?? null,
    refresh,
  }
}

// ---- the lists every screen shares ----------------------------------------

/**
 * The shared lists. `when: false` means this caller does not need it — the
 * sidebar counts want the case list for two personas and not for the rest —
 * and because the key comes from `KEYS`, a conditional reader and an
 * unconditional one still share the single copy.
 */
export function useCases(scope?: 'mine', when = true, life: CaseLife = 'all'): Resource<CaseSummary[]> {
  return useResource(when ? KEYS.cases(scope, life) : null, () =>
    dims.cases(scope, life === 'all' ? undefined : life),
  )
}

export function useRequests(scope?: 'mine', when = true, life: RequestLife = 'all'): Resource<RequestSummary[]> {
  return useResource(when ? KEYS.requests(scope, life) : null, () =>
    dims.requests(scope, life === 'all' ? undefined : life),
  )
}

/**
 * Reading the notices about the thing you have just opened.
 *
 * A bell reaches 743 by keeping notices unread after the person has plainly
 * dealt with them. Landing on the case a notice is about is the clearest
 * signal there is, and nothing was acting on it -- only pressing the notice
 * itself in the panel marked it, which is one route in among several.
 *
 * Fire and forget: nothing on screen depends on the answer, and a failure
 * here must never be a failure of the page.
 */
export function useReadNoticesAbout(entityType: string, entityId: string | null): void {
  useEffect(() => {
    if (!entityId) return
    void dims.markNoticesAboutRead(entityType, entityId).catch(() => undefined)
  }, [entityType, entityId])
}

/** The bookings behind one case. Was the whole list, filtered in the browser. */
export function useRequestsForCase(caseId: string | null): Resource<RequestSummary[]> {
  return useResource(caseId ? KEYS.requestsForCase(caseId) : null, () => dims.requestsForCase(caseId ?? ''))
}

/** How many cases are open and how many shut. Two numbers, no rows. */
export function useCaseCount(scope?: 'mine'): Resource<{ open: number; shut: number }> {
  return useResource(KEYS.caseCount(scope), () => dims.caseCount(scope), { maxAge: 30_000 })
}

/**
 * What travelled with one shipment, asked for when its row is opened.
 *
 * Every paper's name, size, hash and upload date used to ride on every row of
 * the docket list - 40% of a 903 KB response for 583 shipments, none of it
 * drawn until somebody opened one. `null` while the row is shut, which is what
 * `useResource` takes to mean "do not ask".
 */
export function useDocketPapers(legId: string | null): Resource<DocketPapers> {
  return useResource(legId ? KEYS.docketPapers(legId) : null, () => dims.docketPapers(legId ?? ''))
}

export function useCaseActions(caseId: string | null): Resource<Record<string, LegAction[]>> {
  return useResource(caseId ? KEYS.caseActions(caseId) : null, () => dims.caseActions(caseId ?? ''), { maxAge: 5_000 })
}

/**
 * The chase board's flags, which the request lists and the case page read to
 * say a row is late. One reader, so four screens share one copy.
 */
export function useChaseBoard(): Resource<ChaseBoard> {
  return useResource(KEYS.chaseBoard(), () => dims.chaseBoard(), { maxAge: 30_000 })
}

/** One case's row of the chase board, without the rest of the board. */
export function useChaseFor(caseId: string | null): Resource<ChaseBoard> {
  return useResource(caseId ? KEYS.chaseFor(caseId) : null, () => dims.chaseFor(caseId ?? ''), { maxAge: 30_000 })
}

/** The purposes, with each one's allowance. Seldom changes, so five minutes. */
export function useCategories(): Resource<Category[]> {
  return useResource(KEYS.categories(), () => dims.categories(), { maxAge: 300_000 })
}

export function useApprovals(when = true): Resource<ApprovalRow[]> {
  return useResource(when ? KEYS.approvals() : null, () => dims.approvals())
}

/*
 * The sidebar counts used to live here, and they were the reason a cold load
 * asked for the two big lists six times each: the provider called `dims` past
 * this cache, inside an effect keyed on the version counter that every fetch
 * bumps. They are derived now, in `app/store/counts.ts`, from these same
 * cached lists — which also took two more leg-status sets out of circulation.
 */

// ---- writing ---------------------------------------------------------------

export interface Action<A extends unknown[], R> {
  run(...args: A): Promise<R | null>
  readonly running: boolean
  /** A refused action, for the screen to show beside the control that caused it. */
  readonly refusal: ApiError | null
  clear(): void
}

/**
 * Every mutation goes through here. A refusal (409, 422, 403) is the API's own
 * sentence and belongs beside the button that was pressed; anything else is a
 * toast. Nothing else in the app writes error copy.
 */
export function useAction<A extends unknown[], R>(
  action: (...args: A) => Promise<R>,
  options?: {
    invalidate?: readonly string[] | undefined
    done?: ((result: R) => void) | undefined
  },
): Action<A, R> {
  const [running, setRunning] = useState(false)
  const [refusal, setRefusal] = useState<ApiError | null>(null)
  const toast = useToast()
  const keep = useRef({ action, options })
  keep.current = { action, options }

  const run = useCallback(
    async (...args: A): Promise<R | null> => {
      setRunning(true)
      setRefusal(null)
      try {
        const result = await keep.current.action(...args)
        const prefixes = keep.current.options?.invalidate
        invalidate(...(prefixes ?? ['cases', 'requests', 'actions:', 'approvals']))
        keep.current.options?.done?.(result)
        return result
      } catch (error: unknown) {
        if (error instanceof ApiError && error.isRefusal) setRefusal(error)
        else toast.showError(error)
        return null
      } finally {
        setRunning(false)
      }
    },
    [toast],
  )

  return useMemo(
    () => ({ run, running, refusal, clear: () => setRefusal(null) }),
    [run, running, refusal],
  )
}
