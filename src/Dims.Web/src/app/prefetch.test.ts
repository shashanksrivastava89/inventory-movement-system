/**
 * The first screen's data starts beside "who you are" (28-Sep-2026) -- under
 * the very keys the screens read, or the screen asks again and the round trip
 * it was meant to save is spent twice.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const prefetch = vi.fn()
vi.mock('./cache', () => ({ prefetch: (...args: unknown[]) => prefetch(...args) }))
vi.mock('../api/client', () => ({
  dims: new Proxy({}, { get: () => () => Promise.resolve(null) }),
}))

const { prefetchFirstScreen } = await import('./prefetch')
const { KEYS } = await import('./store/keys')

const keys = () => prefetch.mock.calls.map((call) => call[0] as string)

beforeEach(() => prefetch.mockClear())

describe('the first screen, asked for early', () => {
  it('asks a case page for what the case page reads, by its own keys', () => {
    prefetchFirstScreen('/cases/abc', 'admin')
    expect(keys()).toEqual(
      expect.arrayContaining([
        KEYS.case('abc'),
        KEYS.caseActions('abc'),
        KEYS.caseHistory('abc'),
        'caseDocs:abc',
        KEYS.requestsForCase('abc'),
        KEYS.chaseFor('abc'),
        KEYS.categories(),
      ]),
    )
  })

  it('asks the desk landing for the two lists and the board it draws', () => {
    prefetchFirstScreen('/today', 'admin')
    expect(keys()).toEqual(
      expect.arrayContaining([KEYS.requests(undefined, 'live'), KEYS.cases(undefined, 'open'), KEYS.chaseBoard()]),
    )
  })

  it('asks a movement page for the movement, and waits for its case', () => {
    prefetchFirstScreen('/moves/leg-1', 'admin')
    expect(keys()).toEqual([KEYS.leg('leg-1'), KEYS.categories()])
  })

  it('asks for nothing on a screen it does not know', () => {
    prefetchFirstScreen('/settings', 'admin')
    prefetchFirstScreen('/no/such/place', 'admin')
    expect(prefetch).not.toHaveBeenCalled()
  })
})
