/**
 * What a landing grid does with a press, a pick and a word typed.
 *
 * Every choice lives in the address, so the assertions read the address as
 * well as the rows: a list that sorted on screen and forgot it on reload is
 * the list Jorja asked to replace.
 */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { RouterProvider, navigate } from '../app/router'
import { Grid, updatedWords, type GridColumn } from './Grid'

interface Thing {
  readonly id: string
  readonly name: string
  readonly city: string
  readonly n: number
  readonly kind: string
}

const THINGS: readonly Thing[] = [
  { id: 'a', name: 'Beta', city: 'Pune', n: 3, kind: 'x' },
  { id: 'b', name: 'Alpha', city: 'Delhi', n: 10, kind: 'y' },
  { id: 'c', name: 'Gamma', city: 'Chennai', n: 1, kind: 'x' },
]

const COLUMNS: readonly GridColumn<Thing>[] = [
  { key: 'name', label: 'Name', sortValue: (thing) => thing.name, render: (thing) => thing.name },
  { key: 'city', label: 'City', minor: true, render: (thing) => thing.city },
  { key: 'n', label: 'Count', end: true, sortValue: (thing) => thing.n, render: (thing) => String(thing.n) },
]

function List({ rows = THINGS }: { rows?: readonly Thing[] }) {
  return (
    <RouterProvider>
      <Grid
        name="test"
        label="Things"
        rows={rows}
        columns={COLUMNS}
        rowKey={(thing) => thing.id}
        rowHref={(thing) => `/things/${thing.id}`}
        searchText={(thing) => `${thing.name} ${thing.city}`}
        searchHint="Name or city"
        filters={[
          {
            key: 'kind',
            label: 'Kind',
            options: [
              { value: 'x', label: 'Ex' },
              { value: 'y', label: 'Why' },
            ],
            match: (thing, value) => thing.kind === value,
          },
        ]}
        order={(a, b) => a.id.localeCompare(b.id)}
        empty="Nothing yet."
      />
    </RouterProvider>
  )
}

const shown = (className = 'g-name') =>
  screen.getAllByRole('link').map((row) => row.querySelector(`.${className}`)?.textContent)

beforeEach(() => {
  // jsdom has no layout; the router's scroll to the top is a no-op here.
  window.scrollTo = () => {}
  navigate('/things', { replace: true })
  window.localStorage.clear()
})

describe('a grid, before anybody touches it', () => {
  it('lists in its own order and counts what it has', () => {
    render(<List />)
    expect(shown()).toEqual(['Beta', 'Alpha', 'Gamma'])
    expect(screen.getByRole('status')).toHaveTextContent('3 rows')
  })

  it('makes the whole row a link to where the thing is', () => {
    render(<List />)
    expect(screen.getAllByRole('link').map((row) => row.getAttribute('href'))).toEqual([
      '/things/a',
      '/things/b',
      '/things/c',
    ])
  })

  it('names every cell after its column, for the card a phone draws', () => {
    render(<List />)
    const first = screen.getAllByRole('link')[0]
    expect(first?.querySelector('.g-city')?.className).toContain('minor')
    expect(first?.querySelector('.g-n')?.className).toContain('end')
  })
})

describe('pressing a head', () => {
  it('sorts up, then down, then lets go — and keeps it in the address', async () => {
    render(<List />)
    const head = () => screen.getByRole('button', { name: /^Name,/ })

    await userEvent.click(head())
    expect(shown()).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(window.location.search).toBe('?by=name')
    expect(head()).toHaveAccessibleName('Name, sorted low to high')

    await userEvent.click(head())
    expect(shown()).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(window.location.search).toBe('?by=-name')

    await userEvent.click(head())
    expect(shown()).toEqual(['Beta', 'Alpha', 'Gamma'])
    expect(window.location.search).toBe('')
  })

  it('sorts numbers as numbers', async () => {
    render(<List />)
    await userEvent.click(screen.getByRole('button', { name: /^Count,/ }))
    expect(shown('g-n')).toEqual(['1', '3', '10'])
  })

  it('offers nothing to press on a column that does not sort', () => {
    render(<List />)
    expect(screen.queryByRole('button', { name: /^City/ })).toBeNull()
  })
})

describe('narrowing', () => {
  it('filters by a pick, says how many of how many, and writes it down', async () => {
    render(<List />)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), 'x')
    expect(shown()).toEqual(['Beta', 'Gamma'])
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3')
    expect(window.location.search).toBe('?kind=x')

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), '')
    expect(shown()).toHaveLength(3)
    expect(window.location.search).toBe('')
  })

  it('finds a row by any word it carries', async () => {
    render(<List />)
    await userEvent.type(screen.getByRole('searchbox'), 'del')
    expect(shown()).toEqual(['Alpha'])
    expect(window.location.search).toBe('?q=del')
  })

  it('opens where a shared link says', () => {
    navigate('/things?kind=y&by=-n', { replace: true })
    render(<List />)
    expect(shown()).toEqual(['Alpha'])
    expect(screen.getByRole('combobox', { name: 'Kind' })).toHaveValue('y')
  })

  it('ignores a value it does not offer rather than showing nothing', () => {
    navigate('/things?kind=zzz', { replace: true })
    render(<List />)
    expect(shown()).toHaveLength(3)
    expect(screen.getByRole('combobox', { name: 'Kind' })).toHaveValue('')
  })

  it('tells nothing matching apart from nothing at all', async () => {
    const { unmount } = render(<List />)
    await userEvent.type(screen.getByRole('searchbox'), 'nowhere')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(screen.getByText(/Nothing matches that/)).toBeInTheDocument()
    unmount()

    navigate('/things', { replace: true })
    render(<List rows={[]} />)
    expect(screen.getByText('Nothing yet.')).toBeInTheDocument()
  })
})

describe('the density', () => {
  it('is remembered in this browser, and the list is right without it', async () => {
    const { container } = render(<List />)
    expect(container.querySelector('.dgrid')?.className).not.toContain('dense')
    await userEvent.click(screen.getByRole('button', { name: 'Compact' }))
    expect(container.querySelector('.dgrid')?.className).toContain('dense')
    expect(window.localStorage.getItem('dims.density')).toBe('compact')
  })
})

/** The same grid with a List view: a row per thing that reads as a sentence. */
function Both() {
  return (
    <RouterProvider>
      <Grid
        name="both"
        label="Things"
        rows={THINGS}
        columns={COLUMNS}
        rowKey={(thing) => thing.id}
        rowHref={(thing) => `/things/${thing.id}`}
        renderRow={(thing) => (
          <a href={`/things/${thing.id}`} className="lrow">
            <span className="g-name">{thing.name}</span>
          </a>
        )}
        searchText={(thing) => thing.name}
        searchHint="Name"
        order={(a, b) => a.id.localeCompare(b.id)}
        orderLabel="The way they came"
        empty="Nothing yet."
      />
    </RouterProvider>
  )
}

describe('the two views', () => {
  /* Every grid opens on its table (28-Sep-2026: "default all grids to table view"); List is a press away. */
  it('opens on the table, and keeps a choice per grid', async () => {
    const { container, unmount } = render(<Both />)
    expect(container.querySelector('.dgrid')?.className).toContain('v-table')
    await userEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(container.querySelector('.dgrid')?.className).toContain('v-list')
    expect(window.localStorage.getItem('dims.layout:both')).toBe('list')
    unmount()
    const again = render(<Both />)
    expect(again.container.querySelector('.dgrid')?.className).toContain('v-list')
  })

  /*
   * The List view sorts too (28-Sep-2026): what by, in one select whose first
   * entry is the screen's own order, and which way round, a button beside it.
   */
  it('sorts the list by a column, either way round, and back to its own order', async () => {
    render(<Both />)
    await userEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(shown()).toEqual(['Beta', 'Alpha', 'Gamma'])
    const by = screen.getByRole('combobox', { name: 'Sort by' })
    expect(by).toHaveDisplayValue('The way they came')

    await userEvent.selectOptions(by, 'By name')
    expect(shown()).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(window.location.search).toContain('by=name')

    await userEvent.click(screen.getByRole('button', { name: /^Low to high, press to turn it over/ }))
    expect(shown()).toEqual(['Gamma', 'Beta', 'Alpha'])
    expect(window.location.search).toContain('by=-name')

    await userEvent.selectOptions(by, 'The way they came')
    expect(shown()).toEqual(['Beta', 'Alpha', 'Gamma'])
  })
})

describe('when a row last moved', () => {
  const now = Date.parse('2026-09-24T12:00:00Z')

  it('says it in hours, then days, then as a date', () => {
    expect(updatedWords('2026-09-24T11:50:00Z', now)).toBe('just now')
    expect(updatedWords('2026-09-24T09:00:00Z', now)).toBe('3h ago')
    expect(updatedWords('2026-09-22T12:00:00Z', now)).toBe('2d ago')
    expect(updatedWords('2026-08-01T12:00:00Z', now)).toBe('01-Aug-2026')
  })

  it('says nothing it does not know', () => {
    expect(updatedWords(null, now)).toBe('—')
    expect(updatedWords('not a date', now)).toBe('—')
  })
})
