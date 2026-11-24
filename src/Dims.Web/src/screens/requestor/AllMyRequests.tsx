/**
 * A salesperson's All requests: everything they have raised, as a table, how
 * each one ended first.
 *
 * Your requests is what is still going; this is the record beside it, the
 * same split as the desk's (24-Sep-2026). The tiles lead with the endings --
 * Done, Not going ahead, Declined -- then Active, and the rows are their
 * home's table, column for column (29-Sep-2026): headers that sort, the order
 * cards a press away, fifty at a time, the status within whichever tile is
 * pressed, and an export of what is on screen in their own words.
 */

import { useCases, useCategories, useRequests } from '../../app/cache'
import { useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import { cardOf, hasStatus, requesterStatusChoices } from '../../domain/requester-home'
import {
  REQUESTOR_CSV_HEADERS,
  REQUESTOR_ENDINGS,
  requestorAllOrder,
  requestorCsvRows,
  requestorEndingDetail,
  requestorItems,
  requestorSearchText,
  type RequestorItem,
} from '../../domain/requestor'
import type { Ending } from '../../domain/today'
import { choicesOf } from '../../domain/sort'
import { downloadCsv } from '../../lib/csv'
import { Buckets, Cta, Grid, Page, PillButton, type BucketSpec, type GridFilter } from '../../ui'
import { myRequestColumns } from './MyRequestList'
import { OrderCard, rowHrefOf } from './OrderCard'

export function AllMyRequests() {
  const route = useRoute()
  const open = route.query.get('open')
  const requests = useRequests('mine')
  const cases = useCases('mine')
  const categories = useCategories()

  const now = new Date()
  const items = requestorItems({
    requests: requests.data ?? [],
    cases: cases.data ?? [],
    allowances: categories.data ?? [],
    now,
  })
  const loading = requests.loading && cases.loading && !items.length

  const tiles: BucketSpec[] = REQUESTOR_ENDINGS.map((ending) => ({
    key: ending.key,
    n: loading ? '—' : items.filter((item) => item.ending === ending.key).length,
    title: ending.label,
    tone: ending.tone,
    icon: ending.icon,
    detail: loading ? '' : requestorEndingDetail(ending.key, items),
  }))

  const toggle = (key: string) => route.setQuery({ open: open === key ? null : key, status: null })
  const ending = REQUESTOR_ENDINGS.find((one) => one.key === open)?.key ?? null
  const inView = ending ? items.filter((item) => item.ending === ending) : items

  const filters: GridFilter<RequestorItem>[] = [
    {
      key: 'open',
      label: 'Ending',
      hidden: true,
      options: REQUESTOR_ENDINGS.map((one) => ({ value: one.key, label: one.label })),
      match: (item, value) => item.ending === (value as Ending),
    },
    {
      key: 'status',
      label: 'Status',
      options: requesterStatusChoices(inView),
      match: (item, value) => hasStatus(item, value),
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(items.map((item) => item.purpose)),
      match: (item, value) => item.purpose === value,
    },
  ]

  return (
    <Page
      head="Everything you have asked for"
      sub={loading ? 'Counting your requests.' : `${items.length} requests, finished and still going.`}
      aside={<Cta href={paths.newRequest(1)}>New request</Cta>}
    >
      <div className="dgrid-tiles">
        <Buckets buckets={tiles} open={open} onToggle={toggle} columns={4} />
      </div>
      <Grid
        name="mineall"
        label="All your requests"
        rows={items}
        columns={myRequestColumns(now)}
        renderRow={(item) => <OrderCard item={item} card={cardOf(item, now)} />}
        rowKey={(item) => item.key}
        rowHref={(item) => rowHrefOf(item, cardOf(item, now))}
        searchText={requestorSearchText}
        searchHint="Request, instrument, customer, city"
        filters={filters}
        order={requestorAllOrder}
        density={false}
        empty="A booking appears here the moment you send one."
        loading={loading}
        aside={(shown) =>
          shown.length ? (
            <PillButton
              kind="soft"
              size="sm"
              onClick={() => downloadCsv('dims-my-requests.csv', REQUESTOR_CSV_HEADERS, requestorCsvRows(shown, now))}
            >
              Export CSV
            </PillButton>
          ) : null
        }
      />
    </Page>
  )
}
