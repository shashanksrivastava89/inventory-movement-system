/**
 * The map that forgets, and the one thing it must not do.
 *
 * Identity is read before every handler — six times on a cold screen, and
 * again on every poll — so it is held for thirty seconds. What that buys is
 * five fewer round trips per screen; what it costs is that a role granted or a
 * person deactivated takes up to half a minute to bite. The tests below are
 * the shape of that bargain.
 */

import { describe, expect, it, vi } from 'vitest'
import { TtlCache } from './ttl-cache'

describe('a map that forgets', () => {
  it('answers with what it was given, until it does not', () => {
    vi.useFakeTimers()
    try {
      const held = new TtlCache<string>(30_000)
      held.set('arjun@example.com', 'Arjun Pike')
      expect(held.get('arjun@example.com')).toBe('Arjun Pike')

      vi.advanceTimersByTime(29_000)
      expect(held.get('arjun@example.com')).toBe('Arjun Pike')

      vi.advanceTimersByTime(2_000)
      expect(held.get('arjun@example.com')).toBeUndefined()
      // And it lets go of the row rather than holding a dead one.
      expect(held.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('forgets one thing when asked, and everything when told', () => {
    const held = new TtlCache<number>(30_000)
    held.set('a', 1)
    held.set('b', 2)
    held.forget('a')
    expect(held.get('a')).toBeUndefined()
    expect(held.get('b')).toBe(2)

    held.clear()
    expect(held.size).toBe(0)
  })

  /**
   * Nothing here stores a miss, and the identity path relies on that: a person
   * added to the directory can sign in at once rather than half a minute
   * later. Said as a test because it is a property of the caller that only
   * this shape makes possible.
   */
  it('has no way to remember that something was absent', () => {
    const held = new TtlCache<string | null>(30_000)
    expect(held.get('nobody@example.com')).toBeUndefined()
    expect(held.size).toBe(0)
  })
})
