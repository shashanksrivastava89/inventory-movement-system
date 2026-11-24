/**
 * Everything that has happened, newest first.
 *
 * The trail is append-only in the database — a trigger refuses an update — so
 * the screen is a reader and nothing else: search, narrow by what it happened
 * to, and page.
 */

import { dims } from '../../api/client'
import { useSearchResource } from '../../app/store/search'
import { KEYS } from '../../app/store/keys'
import { useRoute } from '../../app/router'
import { auditHeading, entityWord, humanise, readable } from '../../domain/records'
import { formatDateTime } from '../../lib/format'
import { EmptyState, Eyebrow, FieldMsg, Input, Page, PillButton } from '../../ui'

const PAGE = 50

export function Audit() {
  const route = useRoute()
  const query = route.query.get('q') ?? ''
  const entityType = route.query.get('type')
  const skip = Number(route.query.get('skip') ?? '0')

  // The audit log shows its newest rows before anything is typed, so an empty
  // term is a real query here rather than a search too short to run.
  const page = useSearchResource(query, {
    key: (term) => KEYS.audit(term, entityType, skip),
    fetch: (term) =>
      dims.auditTrail({
        ...(term ? { q: term } : {}),
        ...(entityType ? { entityType } : {}),
        take: PAGE,
        skip,
      }),
    minLength: 0,
    maxAge: 10_000,
  })

  const rows = page.data?.rows ?? []
  const total = page.data?.total ?? 0

  return (
    <Page head={auditHeading(total, query, entityType, page.loading && !page.data)} sub="Append-only. Newest first.">
      {page.error ? <FieldMsg kind="block" error={page.error} /> : null}

      <div style={{ marginTop: 20, maxWidth: 420 }}>
        <Input
          value={query}
          placeholder="Challan, case ref, name"
          onChange={(value) => route.setQuery({ q: value || null, skip: null })}
        />
      </div>

      <div className="chips mt-14">
        {(page.data?.entityTypes ?? []).map((one) => (
          <button
            key={one.entityType}
            type="button"
            className={`opt sm${entityType === one.entityType ? ' on' : ''}`}
            aria-pressed={entityType === one.entityType}
            onClick={() =>
              route.setQuery({ type: entityType === one.entityType ? null : one.entityType, skip: null })
            }
          >
            {entityWord(one.entityType)} <span className="optional">{one.count}</span>
          </button>
        ))}
      </div>

      <div className="card mt-18">
        {rows.length === 0 ? (
          <EmptyState>{query || entityType ? 'Nothing matches that.' : 'Nothing has happened yet.'}</EmptyState>
        ) : (
          <>
            <div className="mtx-wrap">
              <table className="mtx">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>What</th>
                    <th>On</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="mono when">{formatDateTime(row.occurredAt)}</td>
                      <td>{row.actorName}</td>
                      <td>
                        <b>{humanise(row.action)}</b>
                      </td>
                      <td>
                        {entityWord(row.entityType)}
                        <span className="small muted mono"> {row.fieldName ?? row.entityId.slice(0, 8)}</span>
                      </td>
                      <td className="muted">{readable(row.oldValue)}</td>
                      <td>{readable(row.newValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="doc-fields" style={{ padding: '12px 20px 18px' }}>
              <Eyebrow>
                {skip + 1} to {Math.min(skip + PAGE, total)} of {total}
              </Eyebrow>
              <PillButton
                kind="soft"
                disabled={skip === 0}
                onClick={() => route.setQuery({ skip: String(Math.max(0, skip - PAGE)) })}
              >
                Newer
              </PillButton>
              <PillButton
                kind="soft"
                disabled={skip + PAGE >= total}
                onClick={() => route.setQuery({ skip: String(skip + PAGE) })}
              >
                Older
              </PillButton>
            </div>
          </>
        )}
      </div>
    </Page>
  )
}
