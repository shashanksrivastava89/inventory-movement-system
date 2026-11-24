/**
 * Searching without asking for every letter.
 *
 * Five screens fired a request per keystroke. Typing "gelimager" asked eight
 * times and threw seven answers away — and the catalogue one runs the whole
 * slot-ranking pipeline against 188 products each time.
 *
 * It also caused a flicker nobody could name: the reply to "gelima" sometimes
 * arrived after the reply to "gelimager" and put the shorter result back on
 * screen. Both are covered here, because both are the same bug wearing
 * different clothes, and neither can be seen outside a render loop.
 *
 * Typing goes through `user-event` rather than a dispatched Event: React
 * tracks an input's value itself and ignores a change it did not cause, so a
 * hand-made `new Event('input')` looks like typing and does nothing.
 *
 * The clock is real, with the debounce cut to 20ms. Fake timers and
 * user-event spend their time waiting for each other, and the property under
 * test is "one request per word rather than per letter" — not the exact
 * number of milliseconds, which is a judgement about human typing speed and
 * belongs in the hook's own comment.
 */

import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearCache } from '../cache'
import { useSearchResource } from './search'

const DEBOUNCE = 20

function Search({
  fetcher,
  keyName,
  minLength,
}: {
  fetcher: (term: string) => Promise<string>
  keyName: string
  minLength?: number
}) {
  const [typed, setTyped] = useState('')
  const found = useSearchResource(typed, {
    key: (term) => `${keyName}:${term}`,
    fetch: fetcher,
    debounceMs: DEBOUNCE,
    ...(minLength === undefined ? {} : { minLength }),
  })

  return (
    <div>
      <input aria-label="Search" value={typed} onChange={(event) => setTyped(event.target.value)} />
      {/* One text node each: React splits `a {b}` in two, and a query for the
          whole sentence then matches neither half. */}
      <p>{`settled: ${found.term || '(none)'}`}</p>
      <p>{`answer: ${found.data ?? '(none)'}`}</p>
    </div>
  )
}

/** Types the whole word with no gap, which is the worst case for a debounce. */
const typist = () => userEvent.setup({ delay: null })

/** Long enough for the debounce to settle and the fetch to be asked for. */
const pause = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE * 5))
  })
}

afterEach(clearCache)

describe('typing a search term', () => {
  it('asks once for a word, not once per letter', async () => {
    const user = typist()
    const fetcher = vi.fn().mockResolvedValue('found it')

    render(<Search fetcher={fetcher} keyName="per-word" />)
    await user.type(screen.getByLabelText('Search'), 'gelimager')

    expect(fetcher).not.toHaveBeenCalled()
    await pause()

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('gelimager')
  })

  it('asks again when the person pauses in the middle and then carries on', async () => {
    const user = typist()
    const fetcher = vi.fn().mockResolvedValue('found it')

    render(<Search fetcher={fetcher} keyName="two-pauses" />)
    const input = screen.getByLabelText('Search')

    await user.type(input, 'gelim')
    await pause()
    expect(fetcher).toHaveBeenCalledTimes(1)

    await user.type(input, 'ager')
    await pause()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher).toHaveBeenLastCalledWith('gelimager')
  })

  it('does not ask at all for a term too short to mean anything', async () => {
    const user = typist()
    const fetcher = vi.fn().mockResolvedValue('found it')

    render(<Search fetcher={fetcher} keyName="too-short" />)
    await user.type(screen.getByLabelText('Search'), 'c')
    await pause()

    expect(fetcher).not.toHaveBeenCalled()
  })

  it('asks for the empty term where a screen shows rows before anything is typed', async () => {
    const fetcher = vi.fn().mockResolvedValue('the whole table')

    render(<Search fetcher={fetcher} keyName="browsable" minLength={0} />)
    await pause()

    expect(fetcher).toHaveBeenCalledWith('')
  })
})

describe('an answer that arrives late', () => {
  /**
   * The reply to a term the person has already typed past must not reach the
   * screen. It lands in its own cache entry — keyed on the term it belongs
   * to — so nothing rendering the current term ever reads it.
   */
  it('never puts an abandoned search back on the screen', async () => {
    const answered: Record<string, (value: string) => void> = {}
    const fetcher = vi.fn(
      (term: string) =>
        new Promise<string>((resolve) => {
          answered[term] = resolve
        }),
    )

    const user = userEvent.setup()
    render(<Search fetcher={fetcher} keyName="out-of-order" />)
    const input = screen.getByLabelText('Search')

    await user.type(input, 'gelima')
    await waitFor(() => expect(screen.getByText('settled: gelima')).toBeInTheDocument())

    await user.type(input, 'ger')
    await waitFor(() => expect(screen.getByText('settled: gelimager')).toBeInTheDocument())
    await waitFor(() => expect(answered['gelimager']).toBeDefined())

    // The long one answers; then the short one answers after it.
    await act(async () => {
      answered['gelimager']!('the right answer')
      await Promise.resolve()
    })
    await act(async () => {
      answered['gelima']?.('the stale answer')
      await Promise.resolve()
    })

    expect(screen.getByText('answer: the right answer')).toBeInTheDocument()
  })
})
