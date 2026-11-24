/**
 * Active requests: everything in flight, by where it is in the journey
 * (28-Sep-2026, the canvas after Jorja's 25-Sep review).
 *
 * The four piles it replaces named directions -- To check, To ship, Coming
 * back, Running late -- and a salesperson reading "Going out" asked "so what?".
 * So the tiles are tabs named after the journey: New requests, Ready to
 * dispatch, In transit, On demo, Returns, and two that cut across -- Delayed,
 * everything waiting on somebody else too long (the old Chase board), and All.
 * Each counts the desk's own next steps in it. One is always open (`?tab=`);
 * the old `?open=` links land on the tab that holds what they held.
 *
 * Above them, today in one line, each clause a link to its tab. Under them,
 * All requests' own table, column for column (`RequestList.tsx`, 28-Sep-2026:
 * "keep the Active requests grid similar to All requests, for 1:1 mind
 * mapping"): the reference, the customer, who asked, the status in the one
 * vocabulary (`domain/stage.ts`), the desk's next step as the row's call to
 * action, and when it was last updated. The row opens where that step is taken.
 */

import { useEffect } from 'react'
import { useCases, useCategories, useChaseBoard, useRequests } from '../../app/cache'
import { Link, navigate, useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import {
  DESK_TABS,
  delayedOrder,
  deskOrder,
  inTab,
  stepChoices,
  tabCount,
  tabFromAddress,
  tabSentence,
  todayStrip,
  type DeskTab,
} from '../../domain/desk-home'
import { choicesOf } from '../../domain/sort'
import { downloadCsv } from '../../lib/csv'
import { formatDate } from '../../lib/format'
import {
  REQUEST_CSV_HEADERS,
  requestCsvRows,
  todayItems,
  todaySearchText,
  type TodayItem,
} from '../../domain/today'
import { Cta, Grid, JobTiles, Page, PillButton, type GridFilter, type JobTile } from '../../ui'
import { RequestRow, REQUEST_COLUMNS } from './RequestList'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

export function Today() {
  const route = useRoute()
  const tab = tabFromAddress(route.query.get('tab'), route.query.get('open'))
  const typed = route.query.get('q') ?? ''
  const open = route.query.get('open')

  // Done is All requests' ending now; a notice or a bookmark to the old Done tile follows it there.
  useEffect(() => {
    if (open === 'done') navigate(paths.allRequests({ open: 'done', q: typed || undefined }), { replace: true })
  }, [open, typed])

  const requests = useRequests(undefined, true, 'live')
  const cases = useCases(undefined, true, 'open')
  const chase = useChaseBoard()
  const categories = useCategories()
  const now = new Date()

  const items = todayItems({
    requests: requests.data ?? [],
    cases: cases.data ?? [],
    chase: chase.data?.rows ?? [],
    allowances: categories.data ?? [],
    now,
  })
  const loading = requests.loading && cases.loading && !items.length

  const tiles: JobTile[] = DESK_TABS.map((spec) => ({
    key: spec.key,
    count: loading ? '—' : tabCount(spec.key, items),
    unit: spec.unit,
    label: spec.label,
    sentence: loading ? '' : tabSentence(spec.key, items, now),
    tone: spec.tone,
  }))
  const pick = (key: string) => route.setQuery({ tab: key, open: null, step: null })

  /*
   * Everything in the tab, shown. On demo folded the units with nothing due
   * behind "Show the other N", which under a tab with no return to arrange was
   * an empty table over a button (29-Sep-2026, Shashank: "don't hide the items
   * ... instead show them by default - keep the tile as it was before").
   */
  const rows = items.filter((item) => inTab(item, tab))

  // All requests' filters, in its order: the step inside the tab, then what for, whose division, who asked.
  const filters: GridFilter<TodayItem>[] = [
    {
      key: 'step',
      label: 'Status',
      options: stepChoices(rows),
      match: (item, value) => item.facts.key === value,
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(rows.map((item) => item.purpose)),
      match: (item, value) => item.purpose === value,
    },
    {
      key: 'division',
      label: 'Division',
      options: choicesOf(rows.map((item) => item.division)),
      match: (item, value) => item.division === value,
    },
    {
      key: 'requester',
      label: 'Requester',
      options: choicesOf(rows.map((item) => item.requestor)),
      match: (item, value) => item.requestor === value,
    },
  ]

  const strip = todayStrip(items, now)

  return (
    <Page
      head="Active requests"
      sub={`Everything in flight, by where it is in the journey. ${WEEKDAYS[now.getDay()]} ${formatDate(now)}.`}
      aside={<Cta href={paths.newRequest(1)}>New request</Cta>}
    >
      <p className="todaystrip" aria-label="Today">
        <span className="ts-head">Today</span>
        {loading ? <span className="ts-quiet">Counting.</span> : null}
        {!loading && !strip.length ? <span className="ts-quiet">Nothing is due today.</span> : null}
        {strip.map((clause, i) => (
          <span key={clause.text} className="ts-clause">
            {i > 0 ? <span className="ts-sep" aria-hidden="true">· </span> : null}
            <button type="button" className={`ts-go${clause.red ? ' red' : ''}`} onClick={() => pick(clause.tab)}>
              {clause.text}
            </button>
          </span>
        ))}
      </p>

      <JobTiles tiles={tiles} active={tab} onPick={pick} label="Active requests, by where they are" />

      <Grid
        name="deskhome"
        label={DESK_TABS.find((spec) => spec.key === tab)?.label ?? 'Active requests'}
        rows={rows}
        columns={REQUEST_COLUMNS}
        renderRow={(item) => <RequestRow item={item} />}
        orderInTable
        rowKey={(item) => item.key}
        rowHref={(item) => item.href}
        searchText={todaySearchText}
        searchHint="Challan, request, case, serial, customer, city"
        filters={filters}
        order={tab === 'delayed' ? delayedOrder : deskOrder}
        orderLabel={tab === 'delayed' ? 'Longest wait first' : 'Your next steps first, then whatever moved last'}
        empty={EMPTY[tab]}
        noMatch={
          <>
            Nothing in this tab matches that.{' '}
            <Link href={paths.allRequests(typed ? { q: typed } : undefined)}>Look in All requests</Link>, which has
            the finished ones too.
          </>
        }
        loading={loading}
        aside={(shown) =>
          shown.length ? (
            <PillButton
              kind="soft"
              size="sm"
              onClick={() => downloadCsv('dims-active-requests.csv', REQUEST_CSV_HEADERS, requestCsvRows(shown))}
            >
              Export CSV
            </PillButton>
          ) : null
        }
      />
    </Page>
  )
}

const EMPTY: Readonly<Record<DeskTab, string>> = {
  new: 'A booking appears here the moment somebody sends one.',
  ship: 'Nothing approved is waiting to go out.',
  transit: 'Nothing is on the road.',
  demo: 'Nothing is out with a customer.',
  ret: 'Nothing is coming back.',
  delayed: 'Nothing is waiting on anybody too long.',
  all: 'Nothing is in flight.',
}
