import { describe, expect, it } from 'vitest'
import { choicesOf, latestOf } from './sort'

describe('when a row last moved', () => {
  it('takes the later of two stamps, either of which may be missing', () => {
    expect(latestOf('2026-09-10T09:00:00Z', '2026-09-13T09:00:00Z')).toBe('2026-09-13T09:00:00Z')
    expect(latestOf(null, '2026-09-10T09:00:00Z', undefined)).toBe('2026-09-10T09:00:00Z')
    expect(latestOf(null, undefined)).toBeNull()
  })
})

describe("a filter's choices", () => {
  it('are the values the rows carry, each once, in order, with nothing blank', () => {
    expect(choicesOf(['LSG', 'CDG', null, 'LSG', '', undefined, 'Diagnostics'])).toEqual([
      { value: 'CDG', label: 'CDG' },
      { value: 'Diagnostics', label: 'Diagnostics' },
      { value: 'LSG', label: 'LSG' },
    ])
  })
})
