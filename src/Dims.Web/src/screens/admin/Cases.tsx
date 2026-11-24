/**
 * Cases: the record (28-Sep-2026, the canvas after Jorja's 25-Sep review).
 *
 * One row per case: every challan on it, where it is in the journey -- six
 * dots and the status in the one vocabulary -- its three clocks, and all its
 * papers in one download. Open or Closed is a switch, not a pile: the open set
 * is what the desk works, the closed set is history and loads when asked for.
 *
 * The search reaches into the closed cases too: somebody typing a challan
 * number from two years ago means it. The export and the zip take what is on
 * screen, because a file that disagrees with the list it came from is how two
 * people end up comparing different numbers.
 */

import { useState } from 'react'
import { useCaseCount, useCases, useCategories, useChaseBoard, useRequests } from '../../app/cache'
import { useRoute } from '../../app/router'
import { docketBundle } from '../../app/store/actions'
import { caseCsvRows, caseSearchText, caseRows, CASE_CSV_HEADERS, isCancelledLeg, type CaseRow } from '../../domain/cases'
import { stepChoices } from '../../domain/desk-home'
import { clockRows, dotIndex } from '../../domain/journey-stops'
import { choicesOf } from '../../domain/sort'
import { toneFor } from '../../domain/stage'
import { onwardsByCase } from '../../domain/today'
import { downloadCsv } from '../../lib/csv'
import { saveBlob } from '../../lib/saveBlob'
import {
  ClockMini,
  Grid,
  Icon,
  Ident,
  JourneyDots,
  Page,
  PillButton,
  PlaceTile,
  Row,
  StagePill,
  Toggle,
  useToast,
  type GridColumn,
  type GridFilter,
} from '../../ui'

type Life = 'open' | 'closed'

/** The financial year a case was opened in: "FY 26-27" runs April to March. */
function yearOf(iso: string): string {
  const at = new Date(iso)
  const start = at.getMonth() >= 3 ? at.getFullYear() : at.getFullYear() - 1
  return `FY ${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`
}

export function Cases() {
  const route = useRoute()
  const toast = useToast()
  const life: Life = route.query.get('life') === 'closed' || route.query.get('open') === 'closed' ? 'closed' : 'open'
  const query = route.query.get('q') ?? ''
  const wantsShut = life === 'closed' || query.trim().length > 0

  const cases = useCases(undefined, true, 'open')
  const shut = useCases(undefined, wantsShut, 'shut')
  const counts = useCaseCount()
  const chase = useChaseBoard()
  const categories = useCategories()
  const requests = useRequests(undefined, true, 'live')
  const [bundling, setBundling] = useState<string | null>(null)

  const now = new Date()
  const allowances = categories.data ?? []
  const allowanceOf = (name: string) => allowances.find((one) => one.name === name)?.legMaxDurationDays ?? null
  const every = caseRows({
    cases: [...(cases.data ?? []), ...(shut.data ?? [])],
    chase: chase.data?.rows ?? [],
    allowances,
    onwards: onwardsByCase(requests.data ?? []),
    now,
  })
  // Searching reaches the closed ones too; otherwise the switch decides.
  const rows = query.trim()
    ? every
    : every.filter((row) => (life === 'closed' ? row.bucket === 'closed' : row.bucket !== 'closed'))
  const loading = (cases.loading || (wantsShut && shut.loading)) && !every.length
  const openCount = every.filter((row) => row.bucket !== 'closed').length
  const closedCount = shut.data ? every.filter((row) => row.bucket === 'closed').length : (counts.data?.shut ?? null)

  const papersOf = async (key: string, legIds: readonly string[], what: string) => {
    setBundling(key)
    try {
      const { blob, filename } = await docketBundle([...legIds])
      saveBlob(blob, filename)
      toast.toast(`Every paper on ${what}, with a manifest.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setBundling(null)
    }
  }
  const legsOf = (list: readonly CaseRow[]) =>
    list.flatMap((row) => row.one.legs.filter((leg) => !isCancelledLeg(leg) && leg.challanNumber).map((leg) => leg.id))

  const filters: GridFilter<CaseRow>[] = [
    {
      key: 'step',
      label: 'Status',
      options: stepChoices(rows),
      match: (row, value) => row.facts?.key === value,
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(rows.map((row) => row.one.categoryName)),
      match: (row, value) => row.one.categoryName === value,
    },
    {
      key: 'requester',
      label: 'Requester',
      options: choicesOf(rows.map((row) => row.one.requestor)),
      match: (row, value) => row.one.requestor === value,
    },
    {
      key: 'year',
      label: 'Year',
      options: choicesOf(rows.map((row) => yearOf(row.one.createdAt))),
      match: (row, value) => yearOf(row.one.createdAt) === value,
    },
  ]

  const columns: readonly GridColumn<CaseRow>[] = [
    {
      key: 'ref',
      label: 'Case',
      sortValue: (row) => row.one.caseRef,
      render: (row) => (
        <span className="caseref">
          <span className="cr-ref">{row.one.caseRef}</span>
          <span className="cr-purpose">
            {[row.one.categoryName, allowanceOf(row.one.categoryName) ? `${allowanceOf(row.one.categoryName)} d` : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      ),
    },
    {
      key: 'what',
      label: 'Instrument · customer',
      sortValue: (row) => row.title,
      render: (row) => (
        <span className="shipcell">
          <span className="sh-what">{row.one.serialNumber ? `${row.title} · ${row.one.serialNumber}` : row.title}</span>
          <span className="sh-line">
            <span className="sh-cust">{[row.customer, row.where].filter(Boolean).join(', ') || '—'}</span>
            <span className="sh-sep">·</span>
            <span>{row.one.requestor}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Journey · status',
      sortValue: (row) => (row.facts ? dotIndex(row.facts) : 0),
      render: (row) =>
        row.facts ? (
          <span className="stagecell">
            <JourneyDots at={dotIndex(row.facts)} tone={toneFor(row.facts, 'desk')} />
            <StagePill facts={row.facts} reader="desk" size="sm" />
          </span>
        ) : (
          <span className="sc-detail">No movement on it</span>
        ),
    },
    {
      key: 'challans',
      label: 'Challans',
      render: (row) => (
        <span className="challanlist">
          {row.challanLines.map((line) => (
            <span key={line.number} className={line.pending ? 'cl pending' : 'cl'}>
              {line.number}
            </span>
          ))}
        </span>
      ),
    },
    {
      key: 'clocks',
      label: 'Promise · purpose · GST limit',
      sortValue: (row) => row.urgency,
      render: (row) => (
        <ClockMini rows={clockRows({ one: row.one, allowanceDays: allowanceOf(row.one.categoryName), reader: 'desk', now })} />
      ),
    },
    {
      key: 'papers',
      label: 'Papers',
      render: (row) => {
        const legIds = legsOf([row])
        return legIds.length ? (
          <button
            type="button"
            className="lift paperdl"
            aria-label={`Download every paper on ${row.one.caseRef}`}
            disabled={bundling === row.key}
            onClick={() => void papersOf(row.key, legIds, row.one.caseRef)}
          >
            <Icon name="download" size={15} />
            {bundling === row.key ? 'Zipping' : 'Papers'}
          </button>
        ) : (
          <span className="sc-detail">None yet</span>
        )
      },
    },
  ]

  return (
    <Page
      head="Cases"
      sub="Every challan on a case, where it is in the journey, its three clocks and all its papers."
      aside={null}
    >
      <Grid
        name="caselist"
        label={life === 'closed' ? 'Closed cases' : 'Open cases'}
        rows={rows}
        columns={columns}
        renderRow={(row) => (
          <Row
            href={row.href}
            lead={<PlaceTile place={row.place} />}
            title={row.one.serialNumber ? `${row.title} · ${row.one.serialNumber}` : row.title}
            identity={
              <Ident where={row.where} role={row.facing} from={row.from}>
                {[row.customer, row.one.requestor, row.challanLines.map((line) => line.number).join(', ')]
                  .filter(Boolean)
                  .join(' · ')}
              </Ident>
            }
            aside={row.one.caseRef}
            chips={row.facts ? <StagePill facts={row.facts} reader="desk" size="sm" /> : null}
            progress={
              <ClockMini rows={clockRows({ one: row.one, allowanceDays: allowanceOf(row.one.categoryName), reader: 'desk', now })} />
            }
          />
        )}
        density={false}
        orderInTable
        linkColumn="ref"
        rowKey={(row) => row.key}
        rowHref={(row) => row.href}
        searchText={caseSearchText}
        searchHint="Challan, serial, requester or customer"
        filters={filters}
        order={(a, b) => b.one.createdAt.localeCompare(a.one.createdAt)}
        orderLabel="newest first"
        empty={life === 'closed' ? 'Nothing has closed yet.' : 'No cases yet. One opens the first time an instrument is approved.'}
        loading={loading || (wantsShut && shut.loading)}
        lead={
          <Toggle
            small
            options={[
              { value: 'open' as const, label: `Open · ${loading ? '—' : openCount}` },
              { value: 'closed' as const, label: `Closed · ${closedCount ?? '—'}` },
            ]}
            value={life}
            onPick={(value) => route.setQuery({ life: value === 'open' ? null : value, open: null, step: null })}
          />
        }
        aside={(shown) => (
          <span className="grid-acts">
            {shown.length ? (
              <PillButton
                kind="soft"
                size="sm"
                busy={bundling === 'all'}
                onClick={() => void papersOf('all', legsOf(shown), `these ${shown.length} cases`)}
              >
                {`Papers for these ${shown.length} (zip)`}
              </PillButton>
            ) : null}
            {shown.length ? (
              <PillButton
                kind="soft"
                size="sm"
                onClick={() => downloadCsv('dims-cases.csv', CASE_CSV_HEADERS, caseCsvRows(shown.map((row) => row.one)))}
              >
                Export · CSV
              </PillButton>
            ) : null}
          </span>
        )}
      />
    </Page>
  )
}
