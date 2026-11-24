/**
 * The splash holds long enough to be seen, once per tab, and never longer than it must.
 */

import { describe, expect, it } from 'vitest'
import { SPLASH_MIN_MS, splashHold } from './splash'

describe('how long the brand stays up', () => {
  it('holds a fast first load until the minimum since the page began', () => {
    expect(SPLASH_MIN_MS).toBeGreaterThanOrEqual(2000)
    expect(splashHold(true, 400)).toBe(SPLASH_MIN_MS - 400)
  })

  it('adds nothing to a first load that was slow anyway', () => {
    expect(splashHold(true, SPLASH_MIN_MS + 900)).toBe(0)
  })

  it('gives way at once on a later load in the same tab: the brand has been seen', () => {
    expect(splashHold(false, 100)).toBe(0)
  })
})
