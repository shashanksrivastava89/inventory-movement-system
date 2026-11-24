/**
 * Where the days go, and what each instrument did with its year.
 *
 * Read-only. Every number that has rows behind it is a control: tapping an
 * owner narrows the stages and the waiting list to what that person is holding
 * up, which is the only question this screen is ever opened with. Each of the
 * three lists has its own search and filters as well (24-Sep-2026: "section
 * level search and filtering"), kept apart in the address by a prefix -- `s-`
 * the stages, `w-` who is waiting, `u-` the instruments -- and drawn fifty at a
 * time.
 */

import { dims } from '../../api/client'
import { useResource } from '../../app/cache'
import { useRoute } from '../../app/router'
import { paths, routeByName } from '../../app/routes'
import { useSession } from '../../app/session'
import {
  OWNERS,
  OWNER_HUE,
  OWNER_WORD,
  bottlenecksHeading,
  bottlenecksSub,
  byLeastUsed,
  days,
  daysOwnedBy,
  inUnitLens,
  lifeOf,
  ninthInTen,
  ownerNote,
  percent,
  shareOf,
  slowest,
  stageCount,
  stageNote,
  tripsWord,
  type Owner,
  type UnitLens,
} from '../../domain/bottlenecks'
import {
  Eyebrow,
  FieldMsg,
  Grid,
  Ident,
  Page,
  Row,
  Tag,
  type GridColumn,
  type GridFilter,
} from '../../ui'
import { choicesOf } from '../../domain/sort'
import { unitLabel, unitNumberWord } from '../../domain/unit-label'
import type { Stage, Unit } from '../../domain/bottlenecks'

type Waiting = {
  caseId: string
  caseRef: string
  instrument: string
  requestor: string
  stage: string
  stageLabel: string
  owner: Owner
  days: number
}

const STAGE_COLUMNS: readonly GridColumn<Stage>[] = [
  { key: 'stage', label: 'Stage', sortValue: (stage) => stage.label, render: (stage) => <span className="gmain">{stage.label}</span> },
  { key: 'owner', label: 'Waiting on', sortValue: (stage) => OWNER_WORD[stage.owner], render: (stage) => OWNER_WORD[stage.owner] },
  {
    key: 'p50',
    label: 'Typically',
    end: true,
    sortValue: (stage) => stage.p50,
    sortWords: ['quickest first', 'slowest first'],
    render: (stage) => days(stage.p50),
  },
  {
    key: 'n',
    label: 'Counted',
    end: true,
    sortValue: (stage) => stage.n,
    sortWords: ['fewest first', 'most first'],
    render: (stage) => stageCount(stage),
  },
  {
    key: 'worst',
    label: 'Slowest case',
    render: (stage) => (stage.worst ? `${stage.worst.caseRef} · ${days(stage.worst.days)}` : '—'),
  },
]

const WAIT_COLUMNS: readonly GridColumn<Waiting>[] = [
  {
    key: 'instrument',
    label: 'Instrument',
    sortValue: (one) => one.instrument,
    render: (one) => (
      <>
        <span className="gmain">{one.instrument}</span>
        <span className="sub">{one.caseRef}</span>
      </>
    ),
  },
  { key: 'stage', label: 'Stage', sortValue: (one) => one.stageLabel, render: (one) => one.stageLabel },
  { key: 'owner', label: 'With', sortValue: (one) => one.owner, render: (one) => withWhom(one) },
  {
    key: 'days',
    label: 'Waiting',
    end: true,
    sortValue: (one) => one.days,
    sortWords: ['shortest first', 'longest first'],
    render: (one) => days(one.days),
  },
]

const UNIT_COLUMNS: readonly GridColumn<Unit>[] = [
  {
    key: 'instrument',
    label: 'Instrument',
    sortValue: (unit) => unit.instrument,
    render: (unit) => (
      <>
        <span className="gmain">{unit.instrument}</span>
        <span className="sub">{unitLabel(unit)}</span>
      </>
    ),
  },
  { key: 'city', label: 'Where', sortValue: (unit) => unit.city, render: (unit) => unit.city ?? '—' },
  {
    key: 'trips',
    label: 'Trips',
    end: true,
    sortValue: (unit) => unit.trips,
    sortWords: ['fewest first', 'most first'],
    render: (unit) => unit.trips,
  },
  {
    key: 'use',
    label: 'Working',
    end: true,
    sortValue: (unit) => unit.utilisation,
    sortWords: ['least used first', 'most used first'],
    render: (unit) => percent(unit.utilisation),
  },
]

function withWhom(one: Waiting): string {
  return `with ${one.owner === 'REQUESTOR' ? one.requestor : OWNER_WORD[one.owner].toLowerCase()}`
}

export function Bottlenecks() {
  const route = useRoute()
  const session = useSession()
  const times = useResource('stage-times', () => dims.stageTimes(), { maxAge: 60_000 })
  const use = useResource('utilization', () => dims.utilization(), { maxAge: 60_000 })

  const owner = route.query.get('owner') as Owner | null
  const unitLens = (route.query.get('units') as UnitLens | null) ?? 'all'

  const stages = times.data?.stages ?? []
  const headline = times.data?.tiles.find((tile) => tile.key === 'BOOKING_TO_INSTALL')
  const shown = owner ? stages.filter((stage) => stage.owner === owner) : stages
  const waiting: Waiting[] = (times.data?.stuck ?? []).filter((one) => !owner || one.owner === owner)
  const units = byLeastUsed((use.data?.rows ?? []).filter((unit) => inUnitLens(unit, unitLens)))
  const top = slowest(stages)
  // A unit opens as itself on Inventory, found by the one number that names only it and
  // under All, since the list opens on what is out and the least used are mostly on the shelf --
  // for anybody whose screens include Inventory; for the rest the row is a fact, and still.
  const mayOpenUnits = routeByName('instruments').personas.includes(session.persona)
  const unitHref = (unit: Unit) =>
    mayOpenUnits ? paths.instruments({ q: unitNumberWord(unit.unitNumber), status: 'all' }) : null

  const waitFilters: GridFilter<Waiting>[] = [
    {
      key: 'stage',
      label: 'Stage',
      options: choicesOf(waiting.map((one) => one.stageLabel)),
      match: (one, value) => one.stageLabel === value,
    },
    {
      key: 'long',
      label: 'How long',
      options: [
        { value: 'fortnight', label: 'Two weeks or more' },
        { value: 'week', label: 'Five to thirteen days' },
        { value: 'fresh', label: 'Under five days' },
      ],
      match: (one, value) =>
        value === 'fortnight' ? one.days >= 14 : value === 'week' ? one.days >= 5 && one.days < 14 : one.days < 5,
    },
  ]

  const unitFilters: GridFilter<Unit>[] = [
    {
      key: 'city',
      label: 'Where',
      options: choicesOf((use.data?.rows ?? []).map((unit) => unit.city)),
      match: (unit, value) => unit.city === value,
    },
    {
      key: 'trips',
      label: 'Trips',
      options: [
        { value: 'none', label: 'None yet' },
        { value: 'few', label: 'One or two' },
        { value: 'many', label: 'Three or more' },
      ],
      match: (unit, value) =>
        value === 'none' ? unit.trips === 0 : value === 'few' ? unit.trips > 0 && unit.trips < 3 : unit.trips >= 3,
    },
    {
      key: 'use',
      label: 'Working',
      options: [
        { value: 'low', label: 'Under a quarter of its time' },
        { value: 'mid', label: 'A quarter to three quarters' },
        { value: 'high', label: 'Over three quarters' },
      ],
      match: (unit, value) => {
        const share = unit.utilisation ?? 0
        return value === 'low' ? share < 0.25 : value === 'mid' ? share >= 0.25 && share <= 0.75 : share > 0.75
      },
    },
  ]

  return (
    <Page head={bottlenecksHeading(headline, times.loading && !times.data)} sub={bottlenecksSub(headline, times.data?.measuredCases ?? 0)}>
      {times.error ? <FieldMsg kind="block" error={times.error} /> : null}

      <div className="card pad mt-20">
        <Eyebrow>Where the days go · booked to working</Eyebrow>
        <div className="segbar mt-12">
          {shareOf(stages).map(({ stage, pct }) => (
            <i key={stage.key} className={OWNER_HUE[stage.owner]} style={{ width: `${pct}%` }} title={stage.label} />
          ))}
        </div>
        <div className="tiles four mt-16">
          {OWNERS.map((one) => (
            <button
              key={one}
              type="button"
              className={`tile${owner === one ? ' on' : ''}`}
              aria-pressed={owner === one}
              onClick={() => route.setQuery({ owner: owner === one ? null : one })}
            >
              <span className="tv">{days(daysOwnedBy(stages, one) || null)}</span>
              <span className="tl">{OWNER_WORD[one]}</span>
              <span className="ts">
                {ownerNote(stages, one, (times.data?.stuck ?? []).filter((each) => each.owner === one).length)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <Eyebrow className="mt-22">Stage by stage · how long it typically takes</Eyebrow>
      <Grid
        name="stages"
        prefix="s-"
        label="Stage by stage"
        rows={shown}
        columns={STAGE_COLUMNS}
        rowKey={(stage) => stage.key}
        rowHref={(stage) => (stage.worst ? paths.case(stage.worst.caseId) : null)}
        searchText={(stage) => `${stage.label} ${OWNER_WORD[stage.owner]}`}
        searchHint="A stage, or who it waits on"
        empty="Nothing has been measured yet."
        loading={times.loading && !times.data}
        orderLabel="The order a booking meets them"
        renderRow={(stage) => (
          <Row
            {...(stage.worst ? { href: paths.case(stage.worst.caseId) } : {})}
            title={stage.label}
            identity={stageNote(stage)}
            aside={days(stage.p50)}
            chips={
              <>
                <Tag tone="grey">{stageCount(stage)}</Tag>
                {ninthInTen(stage) ? <Tag tone="grey">{ninthInTen(stage)}</Tag> : null}
                {stage.outOfOrder ? (
                  <Tag tone="yellow" icon="bang">
                    {stage.outOfOrder} out of order
                  </Tag>
                ) : null}
              </>
            }
            progress={
              <span className="track">
                <i style={{ width: `${Math.round(((stage.p50 ?? 0) / top) * 100)}%` }} />
              </span>
            }
            cols="0 minmax(0, 1fr) 120px minmax(0, 290px) 120px 28px"
          />
        )}
      />

      <Eyebrow className="mt-22">Waiting right now · longest first · {waiting.length}</Eyebrow>
      <Grid
        name="waiting"
        prefix="w-"
        label="Waiting right now"
        rows={waiting}
        columns={WAIT_COLUMNS}
        rowKey={(one) => one.caseId}
        rowHref={(one) => paths.chase({ case: one.caseId })}
        searchText={(one) => [one.instrument, one.caseRef, one.requestor, one.stageLabel].join(' ')}
        searchHint="Instrument, case, requestor"
        filters={waitFilters}
        order={(a, b) => b.days - a.days}
        orderLabel="Longest waiting first"
        empty="Nothing is waiting on anybody."
        loading={times.loading && !times.data}
        renderRow={(one) => (
          <Row
            href={paths.chase({ case: one.caseId })}
            title={one.instrument}
            identity={`${one.caseRef} · ${one.stageLabel}`}
            aside={days(one.days)}
            chips={
              <Tag tone={one.days >= 14 ? 'red' : one.days >= 5 ? 'yellow' : 'grey'} icon="clock">
                {withWhom(one)}
              </Tag>
            }
            cols="0 minmax(0, 1fr) 110px minmax(0, 260px) 0 28px"
          />
        )}
      />

      <div className="card pad mt-20">
        <Eyebrow>What each instrument did</Eyebrow>
        <div className="tiles mt-12">
          <button
            type="button"
            className={`tile yellow${unitLens === 'never' ? ' on' : ''}`}
            aria-pressed={unitLens === 'never'}
            onClick={() => route.setQuery({ units: unitLens === 'never' ? null : 'never' })}
          >
            <span className="tv">{use.data?.neverMoved ?? 0}</span>
            <span className="tl">Never left the warehouse</span>
            <span className="ts">of {use.data?.fleet ?? 0} active</span>
          </button>
          <button
            type="button"
            className={`tile${unitLens === 'moved' ? ' on' : ''}`}
            aria-pressed={unitLens === 'moved'}
            onClick={() => route.setQuery({ units: unitLens === 'moved' ? null : 'moved' })}
          >
            <span className="tv">{(use.data?.fleet ?? 0) - (use.data?.neverMoved ?? 0)}</span>
            <span className="tl">Moved at least once</span>
            <span className="ts">out of the warehouse and back</span>
          </button>
          <button
            type="button"
            className={`tile green${unitLens === 'working' ? ' on' : ''}`}
            aria-pressed={unitLens === 'working'}
            onClick={() => route.setQuery({ units: unitLens === 'working' ? null : 'working' })}
          >
            <span className="tv">{percent(use.data?.fleetUtilisation ?? null)}</span>
            <span className="tl">Working</span>
            <span className="ts">installed days over days out</span>
          </button>
        </div>
      </div>

      <Eyebrow className="mt-22">Instrument by instrument · least used first</Eyebrow>
      <Grid
        name="units"
        prefix="u-"
        label="Instrument by instrument"
        rows={units}
        columns={UNIT_COLUMNS}
        rowKey={(unit) => unit.assetId}
        rowHref={unitHref}
        searchText={(unit) =>
          [unit.instrument, unitLabel(unit), unit.serialNumber, unit.assetNumber, unit.city].filter(Boolean).join(' ')
        }
        searchHint="Instrument, serial, DIMS number, city"
        filters={unitFilters}
        orderLabel="Least used first"
        empty="No instrument has moved yet."
        loading={use.loading && !use.data}
        renderRow={(unit) => {
          const life = lifeOf(unit)
          return (
            <Row
              href={unitHref(unit) ?? undefined}
              title={unit.instrument}
              identity={<Ident where={unit.city}>{unitLabel(unit)}</Ident>}
              aside={percent(unit.utilisation)}
              chips={<Tag tone="grey">{tripsWord(unit.trips)}</Tag>}
              progress={
                <span className="segbar">
                  <i className="green" style={{ width: `${life.working}%` }} />
                  <i className="blue" style={{ width: `${life.travelling}%` }} />
                </span>
              }
              cols="0 minmax(0, 1fr) 90px minmax(0, 160px) 140px 28px"
            />
          )
        }}
      />
    </Page>
  )
}
