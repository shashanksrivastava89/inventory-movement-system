/**
 * All requests: every booking there has been, as a table, the endings first.
 *
 * Active requests is the work in hand; this is the record beside it (Jorja,
 * 24-Sep-2026: "split Requests into Active Requests and All Requests ... in
 * all requests keep the non-active category more prominent ... it can be grid
 * like"). So the tiles lead with how things ended -- Done, Not going ahead,
 * Declined -- then Active, and the rows are Sample Ordering's table:
 * headers that sort, Comfortable or Compact, fifty at a time, and an export
 * of what is on screen.
 *
 * Everything is loaded, the finished ones included, because that is the
 * question this screen answers. The Status filter says where a row got to
 * inside whichever tile is pressed. The table is Active requests' table,
 * column for column and filter for filter (`RequestList.tsx`), so a booking
 * reads the same on both and a person moving between them maps one onto the
 * other.
 */

import { useCases, useChaseBoard, useRequests } from '../../app/cache'
import { useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import { stepChoices } from '../../domain/desk-home'
import {
  allRequestsOrder,
  endingDetail,
  ENDINGS,
  REQUEST_CSV_HEADERS,
  requestCsvRows,
  todayItems,
  todaySearchText,
  type Ending,
  type TodayItem,
} from '../../domain/today'
import { choicesOf } from '../../domain/sort'
import { downloadCsv } from '../../lib/csv'
import { Buckets, Cta, Grid, Page, PillButton, type BucketSpec, type GridFilter } from '../../ui'
import { RequestRow, REQUEST_COLUMNS } from './RequestList'

export function AllRequests() {
  const route = useRoute()
  const open = route.query.get('open')

  const live = useRequests(undefined, true, 'live')
  const over = useRequests(undefined, true, 'over')
  const going = useCases(undefined, true, 'open')
  const shut = useCases(undefined, true, 'shut')
  const chase = useChaseBoard()

  const items = todayItems({
    requests: [...(live.data ?? []), ...(over.data ?? [])],
    cases: [...(going.data ?? []), ...(shut.data ?? [])],
    chase: chase.data?.rows ?? [],
  })
  const loading = (live.loading || over.loading || going.loading || shut.loading) && !items.length

  const tiles: BucketSpec[] = ENDINGS.map((ending) => ({
    key: ending.key,
    n: loading ? '—' : items.filter((item) => item.ending === ending.key).length,
    title: ending.label,
    tone: ending.tone,
    icon: ending.icon,
    detail: endingDetail(ending.key, items, loading),
  }))

  const toggle = (key: string) => route.setQuery({ open: open === key ? null : key, step: null })
  const ending = ENDINGS.find((one) => one.key === open)?.key ?? null
  const inView = ending ? items.filter((item) => item.ending === ending) : items

  const filters: GridFilter<TodayItem>[] = [
    {
      key: 'open',
      label: 'Ending',
      hidden: true,
      options: ENDINGS.map((one) => ({ value: one.key, label: one.label })),
      match: (item, value) => item.ending === (value as Ending),
    },
    {
      key: 'step',
      label: 'Status',
      options: stepChoices(inView),
      match: (item, value) => item.facts.key === value,
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(items.map((item) => item.purpose)),
      match: (item, value) => item.purpose === value,
    },
    {
      key: 'division',
      label: 'Division',
      options: choicesOf(items.map((item) => item.division)),
      match: (item, value) => item.division === value,
    },
    {
      key: 'requester',
      label: 'Requester',
      options: choicesOf(items.map((item) => item.requestor)),
      match: (item, value) => item.requestor === value,
    },
  ]

  return (
    <Page
      head="Every request"
      sub={loading ? 'Counting the requests.' : `${items.length} requests, finished and still going.`}
      aside={<Cta href={paths.newRequest(1)}>New request</Cta>}
    >
      <div className="dgrid-tiles">
        <Buckets buckets={tiles} open={open} onToggle={toggle} columns={4} />
      </div>
      <Grid
        name="allreq"
        label="All requests"
        rows={items}
        columns={REQUEST_COLUMNS}
        renderRow={(item) => <RequestRow item={item} />}
        orderInTable
        rowKey={(item) => item.key}
        rowHref={(item) => item.href}
        searchText={todaySearchText}
        searchHint="Challan, request, case, serial, customer, city"
        filters={filters}
        order={allRequestsOrder}
        orderLabel="Whatever moved last first"
        empty="A booking appears here the moment somebody sends one."
        loading={loading}
        aside={(shown) =>
          shown.length ? (
            <PillButton
              kind="soft"
              size="sm"
              onClick={() => downloadCsv('dims-requests.csv', REQUEST_CSV_HEADERS, requestCsvRows(shown))}
            >
              Export CSV
            </PillButton>
          ) : null
        }
      />
    </Page>
  )
}
