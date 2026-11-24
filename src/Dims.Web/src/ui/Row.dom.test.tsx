/**
 * A row that opens nothing does not look like it does.
 *
 * `Row` drew a button with a chevron whenever it had no link, and with no `onClick` that
 * button did nothing: every instrument on Bottlenecks, and any stage nothing had reached yet,
 * was a dead click dressed as a live one (24-Sep-2026). A row with nowhere to go is still now:
 * no button, no link, no chevron -- and the same six slots, so its columns stay in line.
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RouterProvider } from '../app/router'
import { Row } from './Row'

describe('a row', () => {
  it('with nowhere to go is still: nothing to press, and no chevron promising otherwise', () => {
    const { container } = render(<Row title="S3 CELL SORTER" identity="DIMS-00042" aside="12%" />)
    const row = container.querySelector('.lrow') as HTMLElement
    expect(row.classList.contains('still')).toBe(true)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
    expect(row.querySelector('.chev svg')).toBeNull()
    expect(row.children).toHaveLength(6)
  })

  it('with something to do is a button, and one with somewhere to go is a link', () => {
    const act = vi.fn()
    const { rerender } = render(<Row title="A" identity="B" onClick={act} />)
    screen.getByRole('button').click()
    expect(act).toHaveBeenCalledOnce()

    rerender(
      <RouterProvider>
        <Row title="A" identity="B" href="/instruments?q=DIMS-00042" />
      </RouterProvider>,
    )
    expect(screen.getByRole('link').getAttribute('href')).toBe('/instruments?q=DIMS-00042')
  })
})
