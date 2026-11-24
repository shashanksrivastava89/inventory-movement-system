/**
 * A small map that forgets.
 *
 * For facts that are read on every request and change about once a quarter.
 * The one that matters is identity: `IdentityGuard` runs before every handler
 * and resolved the signed-in person with a database round trip each time — on
 * a screen that makes six calls, six lookups of the same row, plus the poll
 * that does it again a minute later.
 *
 * Deliberately not a cache library. There is one behaviour here and it fits on
 * a screen: a value lives for `ttlMs`, a write says `forget`, and nothing is
 * evicted by size because the keys are people and there are sixty of them.
 *
 * **Misses are not cached.** A person who does not exist yet is the one case
 * where staleness would be felt immediately — somebody is added and cannot
 * sign in for half a minute — and it is also the cheap case to get wrong.
 */
export class TtlCache<T> {
  private readonly held = new Map<string, { value: T; until: number }>()

  constructor(private readonly ttlMs: number) {}

  get(key: string): T | undefined {
    const hit = this.held.get(key)
    if (!hit) return undefined
    if (hit.until <= Date.now()) {
      this.held.delete(key)
      return undefined
    }
    return hit.value
  }

  set(key: string, value: T): T {
    this.held.set(key, { value, until: Date.now() + this.ttlMs })
    return value
  }

  forget(key: string): void {
    this.held.delete(key)
  }

  clear(): void {
    this.held.clear()
  }

  /** What is being held, for a test that wants to prove the second call is free. */
  get size(): number {
    return this.held.size
  }
}
