/**
 * A list, the way Sample Ordering lists requests (note 3: "sortable,
 * searchable, filterable") -- and, since the next round, a cleaner one.
 *
 * A search box, a select per filter, a count, and the rows. Two ways to draw
 * the rows: **Table**, Sample Ordering's dense table with headers that sort,
 * and **List**, a row per thing that reads as a sentence (the landings' own
 * row). Jorja asked for the table and then found it "a little cluttered", so
 * every grid gives both (28-Sep-2026: "List and Table in all grids, just like
 * the approver's") and each viewer chooses, kept in their own browser per
 * grid. **Every grid opens on its table** (28-Sep-2026, Shashank: "default all
 * grids to table view -- ALL"): the column headers say what each cell holds,
 * so a row is read by them rather than on its own terms. It used to be a
 * screen's choice (`initialView`), and six screens opened on the list.
 *
 * The List view sorts too, with one select and one button. It once had a
 * select of eleven entries, two column names and a direction each
 * ("Customer · city, Z to A"), which read as a filter nobody could make
 * sense of. Now the select names what to sort by -- its first entry the
 * screen's own order, in words -- and the direction is a button beside it.
 *
 * Client-side over the list the screen has already loaded, and every choice
 * lives in the address -- `?q=` for the search, each filter under its own key,
 * `?by=` for the order -- so a reload and a shared link agree. A `prefix`
 * keeps two lists on one page apart (`w-q`, `w-by`). A filter keyed `open` is
 * what the landing tiles press; marked `hidden`, it filters without drawing a
 * second control for the same thing.
 *
 * A long list is drawn fifty rows at a time: the next fifty arrive as the last
 * row scrolls into view, and a button says how many are left for anybody who
 * would rather press. Rows keep `.lrow`, so every spec and style that knows a
 * list row knows these; `data-ready` says the list is drawn.
 *
 * The table's widths are the preset's, in CSS (`.dgrid.<name>`), never a prop:
 * a column list passed in is how a short one silently shifted every slot after
 * it (copy.test's rule on `cols`).
 */

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useRoute } from '../app/router'
import { formatDate } from '../lib/format'
import { Icon } from './Icon'
import { Toggle } from './Form'
import { TruckLoader } from './Truck'

export interface GridColumn<T> {
  readonly key: string
  readonly label: string
  readonly render: (row: T) => ReactNode
  /** What a press on the header sorts by. Absent, the header is only a label. */
  readonly sortValue?: ((row: T) => string | number | null | undefined) | undefined
  /** How the two directions read in the List view's sort: "oldest first", "newest first". */
  readonly sortWords?: readonly [string, string] | undefined
  /** A figure, set to the right. */
  readonly end?: boolean | undefined
  /** A small fact: on a phone it shares one line with the other small facts. */
  readonly minor?: boolean | undefined
}

export interface GridFilter<T> {
  /** Its own key in the address: `open`, `purpose`, `division`. */
  readonly key: string
  readonly label: string
  /** A `group` puts the option under a heading in the select, in the order the groups first appear. */
  readonly options: readonly { readonly value: string; readonly label: string; readonly group?: string | undefined }[]
  readonly match: (row: T, value: string) => boolean
  /** Applied, and not drawn: the tiles above the list are its control. */
  readonly hidden?: boolean | undefined
}

type Density = 'comfortable' | 'compact'
type View = 'list' | 'table'

const DENSITY: readonly { value: Density; label: string }[] = [
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'compact', label: 'Compact' },
]

const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'list', label: 'List' },
  { value: 'table', label: 'Table' },
]

/** How many rows are drawn before the list asks for more. */
export const PAGE_SIZE = 50

/** One viewer's preferences, kept in their own browser; the list is right without them. */
const DENSITY_KEY = 'dims.density'
/**
 * Per grid: somebody who likes the desk's table may still read the approver's
 * list. It was `dims.view:<name>` while grids opened on the list; the new name
 * (28-Sep-2026) starts everybody on the table once, so a List pressed under the
 * old default does not hide the new one. A List pressed now is kept.
 */
export const viewKey = (name: string) => `dims.layout:${name}`

export function read<V extends string>(key: string, allowed: readonly V[], fallback: V): V {
  try {
    const held = window.localStorage.getItem(key)
    return allowed.includes(held as V) ? (held as V) : fallback
  } catch {
    return fallback
  }
}

export function keep(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // A private window: the choice lasts as long as the page.
  }
}

export function Grid<T>({
  name,
  label,
  rows,
  columns,
  rowKey,
  rowHref,
  renderRow,
  searchText,
  searchHint,
  filters = [],
  order,
  orderLabel = 'The usual order',
  empty,
  loading = false,
  aside,
  prefix = '',
  views = 'both',
  noMatch,
  density: offerDensity = true,
  orderInTable = false,
  linkColumn,
  lead,
}: {
  /** The preset: which columns, at which widths, in `styles/app.css`. */
  name: string
  /** What the list is, for a screen reader: "Waiting on the desk". */
  label: string
  rows: readonly T[]
  columns: readonly GridColumn<T>[]
  rowKey: (row: T) => string
  /** Where the row opens in the Table view; null for a row that is a record with nothing behind it. */
  rowHref: (row: T) => string | null
  /**
   * The List view's row. Given, the list offers Table and List and opens on
   * the table; absent, it is the table alone.
   */
  renderRow?: ((row: T) => ReactNode) | undefined
  /** Everything a person might type to find this row. */
  searchText: (row: T) => string
  searchHint: string
  filters?: readonly GridFilter<T>[] | undefined
  /** The order before anybody presses a header. */
  order?: ((a: T, b: T) => number) | undefined
  /** What that order is called, said quietly beside the count in the List view: "Needs you first". */
  orderLabel?: string | undefined
  /** Said when there is nothing at all, rather than nothing matching. */
  empty: string
  loading?: boolean | undefined
  /**
   * One control for the list as a whole, at the end of its tools. Given the
   * rows on screen when it asks, so an export takes what somebody is looking at.
   */
  aside?: ReactNode | ((shown: readonly T[]) => ReactNode) | undefined
  /** Keeps this list's address keys apart from another list's on the same page. */
  prefix?: string | undefined
  /** Which ways it may be drawn. Both, with a List row given, unless the screen fixes one. */
  views?: 'both' | 'list' | 'table' | undefined
  /** Said when the search or a filter finds nothing, in place of the usual sentence. */
  noMatch?: ReactNode | undefined
  /** Offer Comfortable and Compact in the Table view. A list with its own row height says no. */
  density?: boolean | undefined
  /** Say the order in the Table view too, where the table has one of its own before a header is pressed. */
  orderInTable?: boolean | undefined
  /**
   * The column whose cell carries the row's link, stretched over the whole row
   * (28-Sep). For a row that holds a control of its own -- a download -- which
   * a row that *is* a link cannot, because a button inside a link is two
   * controls in one and a screen reader hears neither properly.
   */
  linkColumn?: string | undefined
  /** One control before the search: the switch between a list's two halves (Open, Closed). */
  lead?: ReactNode | undefined
}) {
  const route = useRoute()
  const k = (key: string) => `${prefix}${key}`
  const typed = route.query.get(k('q')) ?? ''
  const needle = typed.trim().toLowerCase()
  const by = route.query.get(k('by')) ?? ''
  const [density, setDensity] = useState<Density>(() => read(DENSITY_KEY, ['comfortable', 'compact'], 'comfortable'))
  const both = Boolean(renderRow) && views === 'both'
  // The table unless this viewer pressed List on this grid; a pressed choice is kept.
  const [view, setView] = useState<View>(() => (both ? read(viewKey(name), ['list', 'table'], 'table') : 'table'))
  const showing: View = both ? view : views === 'list' && renderRow ? 'list' : 'table'

  const chosen = filters.flatMap((filter) => {
    const value = route.query.get(k(filter.key))
    return value && filter.options.some((option) => option.value === value) ? [{ filter, value }] : []
  })
  const shown = rows.filter(
    (row) =>
      (!needle || searchText(row).toLowerCase().includes(needle)) &&
      chosen.every(({ filter, value }) => filter.match(row, value)),
  )
  const sortKey = by.replace(/^-/, '')
  const down = by.startsWith('-')
  const sorting = columns.find((column) => column.key === sortKey && column.sortValue)
  const ordered = [...shown].sort(
    sorting?.sortValue ? byValue(sorting.sortValue, down) : (order ?? (() => 0)),
  )

  // Fifty at a time, starting again whenever what is shown changes.
  const reset = `${needle}|${chosen.map((one) => `${one.filter.key}=${one.value}`).join('&')}|${by}`
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [was, setWas] = useState(reset)
  if (was !== reset) {
    // React's own pattern for state that follows a prop: set during render, drawn once.
    setWas(reset)
    setLimit(PAGE_SIZE)
  }
  const visible = ordered.slice(0, limit)
  const left = ordered.length - visible.length

  // First press: ascending. Second: turned over. Third: back to the list's own order.
  const press = (column: GridColumn<T>) => {
    const next = sortKey !== column.key ? column.key : down ? null : `-${column.key}`
    route.setQuery({ [k('by')]: next })
  }

  // The List view's sort: by one of the columns a table would sort by, either way round.
  const sortable = columns.filter((column) => column.sortValue)
  const turn = () => route.setQuery({ [k('by')]: down ? sortKey : `-${sortKey}` })
  const directionWords = sorting
    ? down
      ? (sorting.sortWords?.[1] ?? 'High to low')
      : (sorting.sortWords?.[0] ?? 'Low to high')
    : ''

  const count =
    ordered.length === rows.length
      ? `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`
      : `${ordered.length} of ${rows.length}`

  return (
    <div
      className={`dgrid ${name}${density === 'compact' ? ' dense' : ''} v-${showing}`}
      data-ready={loading ? 'false' : 'true'}
    >
      <div className="dgrid-tools">
        {lead ?? null}
        <input
          className="input search"
          type="search"
          value={typed}
          placeholder={searchHint}
          aria-label={`Search: ${searchHint}`}
          onChange={(event) => route.setQuery({ [k('q')]: event.target.value })}
        />
        {filters
          .filter((filter) => !filter.hidden)
          .map((filter) => (
            <select
              key={filter.key}
              className="input"
              aria-label={filter.label}
              value={chosen.find((one) => one.filter.key === filter.key)?.value ?? ''}
              onChange={(event) => route.setQuery({ [k(filter.key)]: event.target.value || null })}
            >
              <option value="">{`${filter.label}: all`}</option>
              {groupsOf(filter.options).map(({ group, options }) =>
                group ? (
                  <optgroup key={group} label={group}>
                    {options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))
                ),
              )}
            </select>
          ))}
        <span className="spacer" />
        {showing === 'list' && sortable.length ? (
          <span className="sortby">
            <select
              className="input"
              aria-label="Sort by"
              value={sorting ? sortKey : ''}
              onChange={(event) => route.setQuery({ [k('by')]: event.target.value || null })}
            >
              <option value="">{orderLabel}</option>
              {sortable.map((column) => (
                <option key={column.key} value={column.key}>
                  {`By ${column.label.toLowerCase()}`}
                </option>
              ))}
            </select>
            {sorting ? (
              <button
                type="button"
                className={`pillbtn sm sortdir${down ? '' : ' up'}`}
                aria-label={`${directionWords}, press to turn it over`}
                onClick={turn}
              >
                <Icon name="chevD" size={12} />
                {directionWords}
              </button>
            ) : null}
          </span>
        ) : null}
        {(showing === 'list' ? !sortable.length : orderInTable) && !sorting ? (
          <span className="order-note">{orderLabel}</span>
        ) : null}
        <span className="count" role="status">
          {loading && !rows.length ? 'Counting.' : count}
        </span>
        {both ? (
          <Toggle
            small
            options={VIEWS}
            value={showing}
            onPick={(value) => {
              setView(value)
              keep(viewKey(name), value)
            }}
          />
        ) : null}
        {showing === 'table' && offerDensity ? (
          <Toggle
            small
            options={DENSITY}
            value={density}
            onPick={(value) => {
              setDensity(value)
              keep(DENSITY_KEY, value)
            }}
          />
        ) : null}
        {typeof aside === 'function' ? aside(ordered) : aside}
      </div>

      {showing === 'list' && renderRow ? (
        <div className="dgrid-list" aria-label={label}>
          {visible.map((row) => (
            <Fragment key={rowKey(row)}>{renderRow(row)}</Fragment>
          ))}
          {!ordered.length ? <Empty loading={loading} any={rows.length > 0} empty={empty} noMatch={noMatch} /> : null}
        </div>
      ) : (
        <div className="dgrid-box" aria-label={label}>
          <div className="gh">
            {columns.map((column) => {
              const on = sorting?.key === column.key
              return (
                <span key={column.key} className={cellClass(column)}>
                  {column.sortValue ? (
                    <button
                      type="button"
                      className={`sorth${on ? ' on' : ''}${on && !down ? ' up' : ''}`}
                      aria-label={`${column.label}, ${on ? (down ? 'sorted high to low' : 'sorted low to high') : 'press to sort'}`}
                      onClick={() => press(column)}
                    >
                      <span className="gl">{column.label}</span>
                      <Icon name="chevD" size={12} />
                    </button>
                  ) : (
                    <span className="gl">{column.label}</span>
                  )}
                </span>
              )
            })}
          </div>
          {visible.map((row) => {
            const href = rowHref(row)
            if (href && linkColumn) {
              return (
                <div key={rowKey(row)} className="lrow grow stretched">
                  {columns.map((column) => (
                    <span key={column.key} className={cellClass(column)}>
                      {column.key === linkColumn ? (
                        <Link href={href} className="stretch">
                          {column.render(row)}
                        </Link>
                      ) : (
                        column.render(row)
                      )}
                    </span>
                  ))}
                </div>
              )
            }
            const cells = columns.map((column) => (
              <span key={column.key} className={cellClass(column)}>
                {column.render(row)}
              </span>
            ))
            return href ? (
              <Link key={rowKey(row)} href={href} className="lrow grow">
                {cells}
              </Link>
            ) : (
              <div key={rowKey(row)} className="lrow grow still">
                {cells}
              </div>
            )
          })}
          {!ordered.length ? <Empty loading={loading} any={rows.length > 0} empty={empty} noMatch={noMatch} /> : null}
        </div>
      )}

      <MoreRows shown={visible.length} left={left} onMore={() => setLimit((was) => was + PAGE_SIZE)} />
    </div>
  )
}

function Empty({ loading, any, empty, noMatch }: { loading: boolean; any: boolean; empty: string; noMatch?: ReactNode }) {
  return (
    <div className="dgrid-empty">
      {loading ? <TruckLoader label="Loading." size="sm" /> : any ? (noMatch ?? 'Nothing matches that. Clear the search or a filter.') : empty}
    </div>
  )
}

/**
 * The foot of a long list: how much is drawn, and the next page.
 *
 * The next page also arrives by itself as this scrolls into view, which is
 * what "lazy loading" is to somebody reading down a list; the button is for
 * the keyboard, a screen reader, and anybody who would rather press.
 */
export function MoreRows({ shown, left, onMore }: { shown: number; left: number; onMore: () => void }) {
  const foot = useRef<HTMLDivElement | null>(null)
  const more = useRef(onMore)
  more.current = onMore

  useEffect(() => {
    const node = foot.current
    if (!node || !left || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more.current()
      },
      { rootMargin: '240px 0px' },
    )
    watch.observe(node)
    return () => watch.disconnect()
  }, [left, shown])

  if (!left) return null
  return (
    <div className="dgrid-more" ref={foot}>
      <span className="small muted">
        Showing {shown} of {shown + left}
      </span>
      <button type="button" className="pillbtn sm" onClick={onMore}>
        Show {Math.min(left, PAGE_SIZE)} more
      </button>
    </div>
  )
}

/** The same window for a list that is not a grid: fifty rows, then the next fifty. */
export function useWindow<T>(rows: readonly T[], reset: string): { visible: T[]; left: number; more: () => void } {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [was, setWas] = useState(reset)
  if (was !== reset) {
    setWas(reset)
    setLimit(PAGE_SIZE)
  }
  const visible = rows.slice(0, limit)
  return { visible, left: rows.length - visible.length, more: () => setLimit((was) => was + PAGE_SIZE) }
}

/** Options under their headings, in the order each heading first appears; ungrouped ones stand alone. */
function groupsOf<O extends { readonly value: string; readonly group?: string | undefined }>(
  options: readonly O[],
): { group: string | null; options: O[] }[] {
  const out: { group: string | null; options: O[] }[] = []
  for (const option of options) {
    const group = option.group ?? null
    const last = out.at(-1)
    if (last && last.group === group) last.options.push(option)
    else out.push({ group, options: [option] })
  }
  return out
}

function cellClass<T>(column: GridColumn<T>): string {
  return `gc g-${column.key}${column.end ? ' end' : ''}${column.minor ? ' minor' : ''}`
}

/** A column's own order: numbers as numbers, words as words, the blanks last either way. */
function byValue<T>(value: (row: T) => string | number | null | undefined, down: boolean) {
  return (a: T, b: T): number => {
    const x = value(a)
    const y = value(b)
    if (x === y) return 0
    if (x === null || x === undefined || x === '') return 1
    if (y === null || y === undefined || y === '') return -1
    const n = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
    return down ? -n : n
  }
}

/** "3h ago", "2d ago", "14-Sep-2026": when a row last moved, at a glance. */
export function updatedWords(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '—'
  const hours = Math.max(0, Math.round((now - then) / 3_600_000))
  if (hours < 1) return 'just now'
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return days < 30 ? `${days}d ago` : formatDate(iso)
}
