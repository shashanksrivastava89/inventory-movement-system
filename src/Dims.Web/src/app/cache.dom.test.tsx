/**
 * What the cache does when a fetch fails.
 *
 * This is the first DOM test in the suite and it earns its place: the bug it
 * pins cannot be reached without a React render loop. `useResource` had a bare
 * effect, so it ran on every render; `load` treated an entry carrying an error
 * as never fresh, so it fetched again; the fetch bumped the store, which
 * re-rendered, which ran the effect. One 404 on a deep link produced about
 * four thousand requests a minute while the screen said "Loading."
 *
 * It stayed hidden because nothing used to fail. Adding authorisation made a
 * stranger's deep link a 404 instead of a 200, and the loop appeared at once —
 * which is the useful thing about the whole class of bug: they are invisible
 * until the day something goes wrong, and then they go wrong loudly.
 */

import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearCache, useResource } from './cache'
import { ApiError } from '../api/client'

function Probe({ fetcher, keyName = 'probe' }: { fetcher: () => Promise<string>; keyName?: string }) {
  const resource = useResource(keyName, fetcher, { maxAge: 60_000 })
  if (resource.loading && !resource.data) return <p>Loading.</p>
  if (resource.error) return <p>Refused: {resource.error.code}</p>
  return <p>{resource.data}</p>
}

afterEach(() => {
  clearCache()
  vi.useRealTimers()
})

describe('a resource that fails', () => {
  it('asks once and then stops asking', async () => {
    const fetcher = vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'That request could not be found.'))

    render(<Probe fetcher={fetcher} keyName="fails-once" />)
    await screen.findByText('Refused: NOT_FOUND')

    // Give the store every chance to re-enter the loop: each of these is a
    // render the bare effect would have fetched on.
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        await Promise.resolve()
      })
    }

    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('shows the refusal rather than sitting on Loading', async () => {
    const fetcher = vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'That case could not be found.'))
    render(<Probe fetcher={fetcher} keyName="shows-refusal" />)

    await waitFor(() => expect(screen.queryByText('Loading.')).not.toBeInTheDocument())
    expect(screen.getByText('Refused: NOT_FOUND')).toBeInTheDocument()
  })

  /**
   * Two components on one key share one fetch. This is the property that makes
   * the counts provider's bypass such a waste — it went round the store, so
   * its two lists were fetched again rather than shared.
   */
  it('fetches once for two readers of the same key', async () => {
    const fetcher = vi.fn().mockResolvedValue('the answer')

    render(
      <>
        <Probe fetcher={fetcher} keyName="shared" />
        <Probe fetcher={fetcher} keyName="shared" />
      </>,
    )

    await waitFor(() => expect(screen.getAllByText('the answer')).toHaveLength(2))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('a resource that succeeds', () => {
  it('serves the second reader from the cache without fetching again', async () => {
    const fetcher = vi.fn().mockResolvedValue('cached')

    const first = render(<Probe fetcher={fetcher} keyName="warm" />)
    await screen.findByText('cached')
    first.unmount()

    render(<Probe fetcher={fetcher} keyName="warm" />)
    await screen.findByText('cached')

    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
