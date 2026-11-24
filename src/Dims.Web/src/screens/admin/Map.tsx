/**
 * Where things are.
 *
 * The question is "where is the GELIMAGER", and a list of cases cannot answer
 * it: the answer lives on the last leg of each one. So this asks by place
 * instead — a bubble per state, sized by how many are there and coloured by
 * the statutory clock.
 *
 * What the old screen explained in a paragraph, four tags now say in a line.
 * The map is one filter: click a bubble and the list is that state, click it
 * again and it is everything. The list has its own too (24-Sep-2026: "a state
 * filter, product search, city search"): a search over the instrument, its
 * serial, the case, the customer and the requestor; the state, the city,
 * whether it is at a customer or on the road, and how its clock stands. Every
 * choice lives in the address, the map's included, so a reload and a shared
 * link agree. Fifty rows at a time.
 *
 * Three things stay deliberately apart. Stock at Chennai is not a location on
 * a case, so it is two numbers in the sub rather than two bubbles. A courier's
 * load is not a place at all — showing it sitting in Delhi is how a system
 * starts lying about custody — so it gets its own card. And a case's journey
 * is a line of stops rather than a table of legs, because that is the shape of
 * what actually happened.
 */

import { dims, type CaseJourney, type Whereabouts } from '../../api/client'
import { useResource } from '../../app/cache'
import { paths } from '../../app/routes'
import {
  clockTitle,
  clockTone,
  clockWords,
  everythingOut,
  itemIdentity,
  itemWhere,
  journeyLine,
  journeyNodes,
  outOrder,
  outSearchText,
  placeOfItem,
  statutoryTone,
  whereaboutsHeading,
  type ClockTone,
  type OutItem,
} from '../../domain/whereabouts'
import { placeRole } from '../../domain/place'
import { choicesOf } from '../../domain/sort'
import {
  EmptyState,
  Grid,
  Ident,
  Link,
  LinkButton,
  Page,
  Rail,
  Row,
  Status,
  Tag,
  Token,
  TruckLoader,
  useRoute,
  type GridColumn,
  type GridFilter,
} from '../../ui'
import { INDIA, bubbleRadius, stateAt } from './india-map'

/** Tamil Nadu, where the demo room is. */
const WAREHOUSE = '33'

/** The four clock tones, as the ink the map draws with. */
const INK: Record<ClockTone, string> = {
  green: 'var(--link)',
  yellow: 'var(--yellow)',
  red: 'var(--red)',
  grey: 'var(--muted)',
}

export function WhereThingsAre() {
  const route = useRoute()
  const picked = route.query.get('state')
  const openCase = route.query.get('case')

  const report = useResource('whereabouts', () => dims.whereabouts(), { maxAge: 30_000 })
  const data = report.data

  const items = everythingOut(data)

  const pick = (code: string) => route.setQuery({ state: picked === code ? null : code, case: null })
  const openRow = (caseId: string) => route.setQuery({ case: openCase === caseId ? null : caseId })

  const filters: GridFilter<OutItem>[] = [
    {
      key: 'state',
      label: 'State',
      options: [...new Map(items.filter((item) => item.stateCode).map((item) => [item.stateCode!, item.stateName ?? item.stateCode!])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([value, label]) => ({ value, label })),
      match: (item, value) => item.stateCode === value,
    },
    {
      key: 'city',
      label: 'City',
      options: choicesOf(items.map((item) => item.city)),
      match: (item, value) => item.city === value,
    },
    {
      key: 'where',
      label: 'Status',
      options: [
        { value: 'out', label: 'At a customer' },
        { value: 'road', label: 'On the road' },
      ],
      match: (item, value) => item.kind === value,
    },
    {
      key: 'clock',
      label: 'GST clock',
      options: [
        { value: 'green', label: 'Over a month left' },
        { value: 'yellow', label: 'A month or less' },
        { value: 'red', label: '20 days or past it' },
      ],
      match: (item, value) => clockTone(item.caseClock) === value,
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(items.map((item) => item.categoryName)),
      match: (item, value) => item.categoryName === value,
    },
  ]

  const columns: readonly GridColumn<OutItem>[] = [
    {
      key: 'instrument',
      label: 'Instrument',
      sortValue: (item) => item.instrument,
      render: (item) => (
        <>
          <span className="gmain">{item.instrument}</span>
          <span className="sub">{itemIdentity(item)}</span>
        </>
      ),
    },
    {
      key: 'where',
      label: 'Where',
      sortValue: (item) => item.city ?? item.place,
      render: (item) => (
        <>
          <span className="gmain">{item.customer ?? item.place}</span>
          <span className="sub">
            <Ident where={item.city ?? item.place} role={placeRole(placeOfItem(item))}>
              {item.stateName}
            </Ident>
          </span>
        </>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (item) => <Status place={placeOfItem(item)} />,
    },
    {
      key: 'here',
      label: 'Days here',
      end: true,
      sortValue: (item) => item.daysAtThisPlace,
      sortWords: ['fewest first', 'most first'],
      render: (item) => <span className="when">{item.daysAtThisPlace ?? '—'}</span>,
    },
    {
      key: 'clock',
      label: 'GST clock',
      sortValue: (item) => item.caseClock.remainingDays,
      sortWords: ['least time left first', 'most time left first'],
      render: (item) => (
        <Tag tone={clockTone(item.caseClock)} icon="clock" title={clockTitle(item.caseClock)}>
          {clockWords(item.caseClock)}
        </Tag>
      ),
    },
    {
      key: 'requestor',
      label: 'Requestor',
      minor: true,
      sortValue: (item) => item.requestor,
      render: (item) => <span className="gmain">{item.requestor}</span>,
    },
  ]

  return (
    <Page head={whereaboutsHeading(data)} sub={<Shelf report={data} loading={report.loading} />}>
      <div className="split narrow mt-22">
        <div className="card pad" style={{ position: 'sticky', top: 88 }}>
          <div className="dec-head" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
            <div className="sect">Out on demo, by state</div>
            {picked ? <LinkButton onClick={() => route.setQuery({ state: null })}>Show every state</LinkButton> : null}
          </div>

          <IndiaMap report={data} picked={picked} onPick={pick} />

          <div className="chips mt-12">
            <Tag tone="green">over a month left</Tag>
            <Tag tone="yellow" icon="clock">
              a month or less
            </Tag>
            <Tag tone="red" icon="clock">
              20 days or past it
            </Tag>
            <Tag tone="grey" icon="home">
              Chennai
            </Tag>
          </div>
        </div>

        <div className="map-list">
          <Grid
            name="whereabouts"
            label="Everything out"
            rows={items}
            columns={columns}
            rowKey={(item) => `${item.caseId}:${item.assetId}`}
            rowHref={(item) => paths.case(item.caseId)}
            renderRow={(item) => (
              <div>
                <Row
                  onClick={() => openRow(item.caseId)}
                  lead={<Token place={placeOfItem(item)} />}
                  title={item.instrument}
                  identity={
                    <Ident where={itemWhere(item)} role={placeRole(placeOfItem(item))}>
                      {[itemIdentity(item), item.customer, item.requestor].filter(Boolean).join(' · ')}
                    </Ident>
                  }
                  aside={item.kind === 'road' ? (item.challanNumber ?? item.caseRef) : item.caseRef}
                  chips={
                    <>
                      <Status place={placeOfItem(item)} />
                      <Tag tone={clockTone(item.caseClock)} icon="clock" title={clockTitle(item.caseClock)}>
                        {clockWords(item.caseClock)}
                      </Tag>
                    </>
                  }
                />
                {openCase === item.caseId ? <Journey caseId={item.caseId} /> : null}
              </div>
            )}
            searchText={outSearchText}
            searchHint="Instrument, serial, case, customer, requestor"
            filters={filters}
            order={outOrder}
            orderLabel="Least GST time left first"
            empty="Nothing is out at a customer or on the road."
            loading={report.loading && !data}
          />
        </div>
      </div>
    </Page>
  )
}

/**
 * What is at Chennai, in Inventory's words and by its count: the shelf, what is being
 * packed, what is out of action. The shelf and out of action open Inventory on that lens.
 */
function Shelf({ report, loading }: { report: Whereabouts | null; loading: boolean }) {
  if (!report) return loading ? <TruckLoader size="sm" label="Counting the shelf." /> : null
  const { available, blocked, packing, city } = report.warehouse
  return (
    <>
      <Link href={paths.instruments({ status: 'shelf' })}>{available}</Link> on the {city} shelf ·{' '}
      {packing} being packed ·{' '}
      <Link href={paths.instruments({ status: 'blocked' })}>{blocked}</Link> out of action
    </>
  )
}

/**
 * The schematic. Approximate positions on a 100-unit grid: recognisably India,
 * accurate enough to point at, small enough to read, and scaling with whatever
 * it is put inside. Geometry stays in attributes, where SVG keeps it.
 */
function IndiaMap({
  report,
  picked,
  onPick,
}: {
  report: Whereabouts | null
  picked: string | null
  onPick: (code: string) => void
}) {
  const states = report?.states ?? []
  const most = Math.max(1, ...states.map((state) => state.count))
  const byCode = new Map(states.map((state) => [state.stateCode, state]))

  return (
    <svg
      viewBox="0 0 100 86"
      style={{ width: '100%', height: 'auto', display: 'block', marginTop: 10 }}
      role="img"
      aria-label="India, with a bubble for every state something is out in"
    >
      {INDIA.map((point) => {
        const here = byCode.get(point.code)
        return (
          <g key={point.code}>
            <circle cx={point.x} cy={point.y} r={1.5} fill={here ? 'transparent' : 'var(--rail)'} />
            <text
              x={point.x}
              y={point.y + 3.6}
              textAnchor="middle"
              fontSize={2.5}
              fontWeight={here ? 700 : 400}
              fill={here ? 'var(--ink-2)' : 'var(--deco)'}
            >
              {point.short}
            </text>
            {point.code === WAREHOUSE ? (
              <rect x={point.x - 1.4} y={point.y - 5.6} width={2.8} height={2.8} rx={0.5} fill="var(--cta)" />
            ) : null}
          </g>
        )
      })}

      {states.map((state) => {
        const point = stateAt(state.stateCode)
        if (!point) return null
        const colour = INK[statutoryTone(state.worstRemainingDays, state.breached)]
        const on = picked === state.stateCode
        return (
          <g key={state.stateCode} onClick={() => onPick(state.stateCode)}>
            <circle
              cx={point.x}
              cy={point.y}
              r={bubbleRadius(state.count, most)}
              fill={colour}
              fillOpacity={on ? 0.5 : 0.24}
              stroke={colour}
              strokeWidth={on ? 0.8 : 0.4}
            />
            <text x={point.x} y={point.y + 1.1} textAnchor="middle" fontSize={2.6} fontWeight={700} fill={colour}>
              {state.count}
            </text>
            <title>{`${state.stateName} · ${state.count}`}</title>
          </g>
        )
      })}
    </svg>
  )
}

/** Where this one has been, and the way into the case it belongs to. */
function Journey({ caseId }: { caseId: string }) {
  const journey = useResource(`journey:${caseId}`, () => dims.journey(caseId), { maxAge: 30_000 })
  if (!journey.data) {
    return (
      <EmptyState>
        {journey.loading ? <TruckLoader size="sm" label="Finding where it has been." /> : 'This one has not moved yet.'}
      </EmptyState>
    )
  }
  return <JourneyRail data={journey.data} />
}

function JourneyRail({ data }: { data: CaseJourney }) {
  return (
    <div style={{ padding: '2px 20px 22px', background: 'var(--card-soft)' }}>
      <div className="sect" style={{ paddingTop: 14 }}>
        The journey · {data.caseRef}
      </div>
      <div className="small muted mt-6">
        {journeyLine(data)}
      </div>
      <Rail nodes={journeyNodes(data)} eyebrow="The journey" />
      <div className="mt-18">
        <LinkButton href={paths.case(data.caseId)}>Open the case</LinkButton>
      </div>
    </div>
  )
}
