/**
 * A master, shown.
 *
 * The master-data screen used to hold a file-drop and a list of past imports
 * — everything about the data except the data. The questions actually asked
 * here are "is the D-100 on the list", "what HSN does it carry" and "do we
 * have this customer", and none of them could be answered on this screen at
 * all.
 *
 * So: one dense table per master, searched, filtered, fifty rows at a time. A
 * blank cell is a blank cell in the business's file rather than something DIMS
 * declined to draw.
 *
 * Two of the masters can also be corrected here, and the caller decides which
 * by passing `onEdit`. Where it is absent there is no column and no button:
 * SAP owns the customers and Entra owns the people, and a Change link on a row
 * DIMS cannot change is a promise the screen cannot keep.
 */

import { dims, type MasterPage, type MasterRow } from '../../api/client'
import { useSearchResource } from '../../app/store/search'
import { KEYS } from '../../app/store/keys'
import { EmptyState, FieldMsg, Icon, Input, LinkButton, Tag, type Tone } from '../../ui'

export interface Column {
  readonly key: string
  readonly label: string
  /**
   * Whether the header sorts, and by what name.
   *
   * The name is the server's — `domain/master-sort.ts` holds the list of
   * columns a table may be ordered by, because the tables page on the server
   * and ordering the fifty rows that arrived would put the right order on the
   * wrong rows.
   */
  readonly sortBy?: string | undefined
  /** A number, a code — anything that should line up down the column. */
  readonly mono?: boolean | undefined
  readonly align?: 'right' | undefined
  /** Draw it as a tag rather than as text. */
  readonly tone?: ((row: MasterRow) => Tone | null) | undefined
  readonly text?: ((row: MasterRow) => string) | undefined
}

export interface Lens {
  readonly key: string
  readonly label: string
}

/**
 * A filter the server applies, drawn as a select beside the chips: the demo
 * inventory's Standing (29-Sep-2026). Its value goes to the server as it is.
 */
export interface MasterSelect {
  readonly label: string
  readonly value: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly onChange: (value: string) => void
}

/**
 * Pressing a header: down the column, then up it, then back to the table's
 * own order.
 *
 * Three states rather than two, so there is a way back to the order the table
 * was designed in — for the asset master that is description then asset
 * number, which no single column reproduces.
 */
function turn(
  by: string,
  sort: { by: string | null; dir: 'asc' | 'desc' },
  onSort: (by: string | null, dir: 'asc' | 'desc') => void,
): void {
  if (sort.by !== by) return onSort(by, 'asc')
  if (sort.dir === 'asc') return onSort(by, 'desc')
  return onSort(null, 'asc')
}

export function MasterTable({
  dataset,
  columns,
  lenses,
  query,
  onQuery,
  lens,
  onLens,
  page,
  onPage,
  sort,
  onSort,
  onEdit,
  standing,
  placeholder,
  nothing,
}: {
  dataset: string
  columns: readonly Column[]
  lenses: readonly Lens[]
  query: string
  onQuery: (value: string) => void
  lens: string
  onLens: (value: string) => void
  page: number
  onPage: (value: number) => void
  sort: { by: string | null; dir: 'asc' | 'desc' }
  onSort: (by: string | null, dir: 'asc' | 'desc') => void
  /** Given only for a master this person may correct. Absent draws no column. */
  onEdit?: ((row: MasterRow) => void) | undefined
  /** Where the rows are standing, for the one master that has a place: the demo inventory. */
  standing?: MasterSelect | undefined
  placeholder: string
  nothing: string
}) {
  const data = useSearchResource<MasterPage>(query, {
    key: (term) => KEYS.master(dataset, lens, page, term, sort.by, sort.dir, standing?.value),
    fetch: (term) =>
      dims.master(dataset, {
        q: term,
        lens,
        page,
        ...(sort.by ? { sort: sort.by, dir: sort.dir } : {}),
        ...(standing?.value ? { standing: standing.value } : {}),
      }),
    // A master table shows its rows before anything is typed, so an empty
    // term is a real query rather than a search too short to run.
    minLength: 0,
  })

  const rows = data.data?.rows ?? []
  const total = data.data?.total ?? 0
  const size = data.data?.pageSize ?? 50
  const last = Math.max(0, Math.ceil(total / size) - 1)
  const from = total === 0 ? 0 : page * size + 1
  const to = Math.min(total, (page + 1) * size)

  return (
    <>
      {data.error ? <FieldMsg kind="block" error={data.error} /> : null}

      <div className="doc-fields mt-16">
        <Input value={query} onChange={onQuery} placeholder={placeholder} aria-label={placeholder} />
        <div className="chips">
          {lenses.map((one) => (
            <button
              key={one.key}
              type="button"
              className={`opt sm${lens === one.key ? ' on' : ''}`}
              aria-pressed={lens === one.key}
              onClick={() => onLens(one.key)}
            >
              {one.label}
            </button>
          ))}
        </div>
        {standing ? (
          <select
            className="input mtx-select"
            aria-label={standing.label}
            value={standing.value}
            onChange={(event) => standing.onChange(event.target.value)}
          >
            <option value="">{`${standing.label}: all`}</option>
            {standing.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="sect mt-16">
        {total ? `${from}–${to} of ${total}` : data.loading ? 'Counting.' : 'Nothing'}
      </div>

      <div className="card mt-8">
        <div className="mtx-wrap">
          <table className={`mtx sticky${onEdit ? ' acts' : ''}`}>
            <thead>
              <tr>
                {columns.map((column) => {
                  const on = column.sortBy ? sort.by === column.sortBy : false
                  return (
                    <th
                      key={column.key}
                      className={column.align === 'right' ? 'r' : ''}
                      aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    >
                      {column.sortBy ? (
                        <button
                          type="button"
                          className={`sorth${on ? ' on' : ''}${on && sort.dir === 'asc' ? ' up' : ''}`}
                          onClick={() => turn(column.sortBy!, sort, onSort)}
                        >
                          {column.label}
                          <Icon name="chevD" size={11} />
                        </button>
                      ) : (
                        column.label
                      )}
                    </th>
                  )
                })}
                {onEdit ? <th className="r act">Change</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={String(row['id'])}
                  onClick={
                    onEdit
                      ? (event) => {
                          // The row is the way in; its own Change button already is one.
                          if ((event.target as HTMLElement).closest('button, a')) return
                          onEdit(row)
                        }
                      : undefined
                  }
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={`${column.mono ? 'mono' : ''}${column.align === 'right' ? ' r' : ''}`}
                    >
                      <Cell row={row} column={column} />
                    </td>
                  ))}
                  {onEdit ? (
                    <td className="r act">
                      <LinkButton onClick={() => onEdit(row)}>Change</LinkButton>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && !data.loading ? <EmptyState>{nothing}</EmptyState> : null}
      </div>

      {/*
        * Both ends a press away (29-Sep-2026: "add skip to last page"), and only
        * the presses that go somewhere: on the first page there is no way back.
        * Previous and Next, because the rows are in the table's order, not by date.
        */}
      {last > 0 ? (
        <nav className="foot mt-16 pager" aria-label="Pages">
          {page > 0 ? <LinkButton onClick={() => onPage(0)}>First page</LinkButton> : null}
          {page > 0 ? <LinkButton onClick={() => onPage(page - 1)}>Previous</LinkButton> : null}
          <span className="small muted">
            Page {page + 1} of {last + 1}
          </span>
          {page < last ? <LinkButton onClick={() => onPage(page + 1)}>Next</LinkButton> : null}
          {page < last ? <LinkButton onClick={() => onPage(last)}>Last page</LinkButton> : null}
        </nav>
      ) : null}
    </>
  )
}

function Cell({ row, column }: { row: MasterRow; column: Column }) {
  const shown = column.text ? column.text(row) : text(row[column.key])
  const tone = column.tone?.(row) ?? null
  if (tone) return <Tag tone={tone}>{shown}</Tag>
  // A blank is a blank in their file, and saying so beats an empty cell that
  // reads as a rendering fault.
  return shown ? <>{shown}</> : <span className="deco">—</span>
}

function text(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.filter(Boolean).join(', ')
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return String(value)
}
