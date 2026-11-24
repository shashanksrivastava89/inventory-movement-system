/**
 * Searching as somebody types, without asking the server for every letter.
 *
 * Five screens fired a request per keystroke. Typing "gelimager" asked eight
 * times and threw seven answers away, and one of those — the product
 * catalogue — runs the whole slot-ranking pipeline per call. It also produced
 * a flicker nobody could name: the answer to "chemid" sometimes arrived after
 * the answer to "gelimager" and put the shorter result back on the screen.
 *
 * Both problems are the same fix. Waiting for a pause before asking means one
 * request per word rather than one per letter, and because the cache is keyed
 * on the settled term, a late answer to an abandoned query lands in its own
 * entry and nothing on screen reads it.
 *
 * 250ms is a deliberate number: slower than a fast typist's gap between
 * letters, faster than the pause before someone looks up at the screen.
 */

import { useEffect, useState } from 'react'
import { useResource, type Resource } from '../cache'

/**
 * A value that settles after a pause.
 *
 * Exported because some screens need the settled term itself — to decide
 * whether to show "no matches" or nothing at all, which are different
 * sentences and only one of them is true while a search is still being typed.
 */
export function useSettled<T>(value: T, ms = 250): T {
  const [settled, setSettled] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])

  return settled
}

export interface SearchOptions<T> {
  /** Builds the cache key from the settled term. Must come from `KEYS`. */
  readonly key: (term: string) => string
  readonly fetch: (term: string) => Promise<T>
  /** Below this, nothing is asked: a one-letter search matches half the master. */
  readonly minLength?: number
  readonly debounceMs?: number
  readonly maxAge?: number
}

export interface SearchResource<T> extends Resource<T> {
  /** The term the answer belongs to, which is not always the one on screen. */
  readonly term: string
  /** True while the person is still typing and the answer is for an older term. */
  readonly settling: boolean
}

/**
 * One search, asked once the typing stops.
 */
export function useSearchResource<T>(typed: string, options: SearchOptions<T>): SearchResource<T> {
  const term = useSettled(typed.trim(), options.debounceMs ?? 250)
  const longEnough = term.length >= (options.minLength ?? 2)

  const resource = useResource<T>(longEnough ? options.key(term) : null, () => options.fetch(term), {
    maxAge: options.maxAge ?? 30_000,
  })

  return { ...resource, term, settling: term !== typed.trim() }
}
