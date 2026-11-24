/**
 * The approval matrix, the way Sample Ordering draws its own.
 *
 * One wide table, a row per lane: Group, Sub group, Zone, the requester, and
 * the four people a request of theirs meets -- the FAS cross-check, the Sales
 * Admin, the Sales Manager, and whoever decides more time. A lane is a row of
 * the business's workbook, so a requester with two rows has two lanes, and a
 * request of theirs is asked of both lanes' people at each level.
 *
 * Above it, where it came from: the file last taken in, the way to download it
 * as it stands and send it back changed (Master data's three-step import, so
 * nothing moves until the rows are checked), and "Replace a person" -- a
 * leaver's place taken over on every lane at once. Under the matrix tab, the
 * other half of Sample Ordering's: **People and lanes**, one person's lanes as
 * cards, each level a picker.
 *
 * People are drawn by `ui/Person.tsx`, the same as in User Management and the
 * switcher. A group mailbox (sa_india@ in the Sales Admin column) wears the
 * group glyph; somebody who has lost access is marked, because a request
 * routed to them would stop. The desk reads the matrix; IT changes it.
 */

import { useState } from 'react'
import { dims, type MatrixLane, type PersonRow, type RouteEdit, type RoutePerson } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import { useSession } from '../../app/session'
import { addLane, loadMatrix, loadUsers, matrixNamed, replaceInMatrix, saveLane } from '../../app/store/actions'
import { peopleChoices } from '../../domain/users'
import { choicesOf } from '../../domain/sort'
import { formatDate } from '../../lib/format'
import {
  Avatar,
  Check,
  Cta,
  EmptyState,
  Eyebrow,
  Field,
  FieldMsg,
  Grid,
  Input,
  LinkButton,
  Page,
  PersonLine,
  PersonName,
  PillButton,
  Row,
  Select,
  Tabs,
  Tag,
  useForm,
  useSheet,
  useTab,
  useToast,
  type GridColumn,
  type GridFilter,
  type SheetCtl,
} from '../../ui'
import { FORM } from '../../ui/Sheet'

const TABS = [
  { key: 'matrix', label: 'Approval matrix' },
  { key: 'lanes', label: 'People and lanes' },
]

/** The four people columns, in the order a request meets them. */
const LEVELS = [
  { key: 'reviewer', title: 'FAS cross-check', glyph: '◔', says: 'reads it first' },
  { key: 'desk', title: 'Sales Admin', glyph: '◇', says: 'the desk' },
  { key: 'manager', title: 'Sales Manager', glyph: '◇', says: 'approves it' },
  { key: 'extension', title: 'If extension needed', glyph: '⏱', says: 'decides an overrun' },
] as const

type LevelKey = (typeof LEVELS)[number]['key']

export function ApprovalMatrix() {
  const session = useSession()
  const isIt = session.can('SYS_ADMIN')
  const matrix = useResource('approval-matrix', () => loadMatrix(), { maxAge: 30_000 })
  const [tab, openTab] = useTab('matrix')
  const lanes = matrix.data?.lanes ?? []
  const live = lanes.filter((lane) => lane.isActive)

  return (
    <Page
      head="Approval matrix"
      sub={
        matrix.data
          ? `${live.length} lanes for ${new Set(live.map((lane) => lane.requester.id)).size} requesters · a row of the business's workbook each`
          : 'Reading the matrix.'
      }
    >
      {matrix.error ? <FieldMsg kind="block" error={matrix.error} /> : null}
      <Tabs tabs={TABS} open={tab} onOpen={openTab} />
      {tab === 'lanes' ? <PeopleAndLanes lanes={lanes} isIt={isIt} /> : <TheMatrix isIt={isIt} />}
    </Page>
  )
}

// ---- the matrix, a row per lane ---------------------------------------------

function TheMatrix({ isIt }: { isIt: boolean }) {
  const route = useRoute()
  const sheet = useSheet()
  const toast = useToast()
  const matrix = useResource('approval-matrix', () => loadMatrix(), { maxAge: 30_000 })
  const replace = useAction(replaceInMatrix, { invalidate: ['approval-matrix'] })
  const lanes = matrix.data?.lanes ?? []
  const source = matrix.data?.source ?? null

  const named = distinctPeople(lanes)

  const openReplace = async (from: RoutePerson | null) => {
    const answer = await sheet.open<ReplaceForm>({
      eyebrow: 'Replace a person',
      title: from ? `Who takes over from ${from.displayName}?` : 'Who is leaving, and who takes over?',
      sub: 'Every lane that names them changes at once. A request already sent keeps its people.',
      body: (ctl) => <ReplaceBody ctl={ctl} named={named} from={from} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Replace them', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (!value?.from ? 'Say who is leaving.' : !value.to ? 'Say who takes over.' : null),
    })
    if (!answer) return
    const done = await replace.run({ fromUserId: answer.from, toUserId: answer.to })
    if (done) toast.toast(`${done.from} → ${done.to} in ${done.replaced} ${done.replaced === 1 ? 'place' : 'places'}.`)
  }

  const filters: GridFilter<MatrixLane>[] = [
    {
      key: 'group',
      label: 'Group',
      options: choicesOf(lanes.map((lane) => lane.division)),
      match: (lane, value) => lane.division === value,
    },
    {
      key: 'sub',
      label: 'Sub group',
      options: choicesOf(lanes.map((lane) => lane.team)),
      match: (lane, value) => lane.team === value,
    },
    {
      key: 'zone',
      label: 'Zone',
      options: choicesOf(lanes.map((lane) => lane.region)),
      match: (lane, value) => lane.region === value,
    },
    {
      key: 'show',
      label: 'Lanes',
      options: [
        { value: 'live', label: 'In use' },
        { value: 'retired', label: 'Retired' },
      ],
      match: (lane, value) => (value === 'retired' ? !lane.isActive : lane.isActive),
    },
  ]

  const columns: readonly GridColumn<MatrixLane>[] = [
    { key: 'group', label: 'Group', sortValue: (lane) => lane.division, render: (lane) => <b>{lane.division}</b> },
    { key: 'sub', label: 'Sub group', sortValue: (lane) => lane.team, render: (lane) => lane.team },
    { key: 'zone', label: 'Zone', sortValue: (lane) => lane.region, render: (lane) => lane.region },
    {
      key: 'requester',
      label: 'Requester',
      sortValue: (lane) => lane.requester.displayName,
      render: (lane) => (
        <span className="mx-req">
          <button
            type="button"
            className="linkish"
            onClick={(event) => {
              event.preventDefault()
              route.setQuery({ tab: 'lanes', person: lane.requester.id })
            }}
          >
            <PersonName person={lane.requester} />
          </button>
          {lane.lane > 1 ? <Tag tone="grey">Lane {lane.lane}</Tag> : null}
          {!lane.isActive ? <Tag tone="grey">retired</Tag> : null}
        </span>
      ),
    },
    ...LEVELS.map(
      (level): GridColumn<MatrixLane> => ({
        key: level.key,
        label: level.title,
        sortValue: (lane) => lane[level.key]?.displayName ?? '',
        render: (lane) => <PersonName person={lane[level.key]} empty={level.key === 'extension' ? 'their manager' : '— none —'} />,
      }),
    ),
  ]

  return (
    <>
      <section className="card mt-18">
        <div className="card-body mx-source">
          <div className="mx-source-text">
            <Eyebrow>Where this came from</Eyebrow>
            <p className="small mt-4">
              {source?.fileName
                ? `Taken in from ${source.fileName}${source.appliedAt ? ` on ${formatDate(source.appliedAt)}` : ''}.`
                : 'No file on record: this is the seeded matrix.'}
              {matrix.data?.editsSince
                ? ` ${matrix.data.editsSince} ${matrix.data.editsSince === 1 ? 'lane was' : 'lanes were'} changed here since.`
                : ''}
            </p>
            <p className="small muted mt-4">
              Download it, change what needs changing, and send it back. The file that comes out is the file that goes in: same
              columns, same order.
            </p>
          </div>
          <div className="mx-source-acts">
            <PillButton external href={dims.importTemplateUrl('APPROVAL_MATRIX')}>
              Download the sheet
            </PillButton>
            {isIt ? (
              <>
                <PillButton href={paths.masterData({ tab: 'imports', dataset: 'APPROVAL_MATRIX' })}>
                  Upload the changed sheet
                </PillButton>
                <PillButton busy={replace.running} onClick={() => void openReplace(null)}>
                  Replace a person
                </PillButton>
              </>
            ) : null}
          </div>
        </div>
        <div className="card-body mx-levels">
          {LEVELS.map((level) => (
            <span key={level.key} className={`tag pad ${level.key === 'reviewer' ? 'blue' : 'grey'}`}>
              {level.glyph} {level.title} · {level.says}
            </span>
          ))}
        </div>
        <p className="card-body small muted">
          A request walks its lane left to right. A blank cross-check means the requester is their own reviewer; a blank
          last column means their manager decides more time. A group mailbox is read by its members, who act for it.
        </p>
        {replace.refusal ? (
          <div className="card-body">
            <FieldMsg kind="block" error={replace.refusal} />
          </div>
        ) : null}
      </section>

      <Grid
        name="matrix"
        label="The approval matrix"
        rows={lanes}
        columns={columns}
        rowKey={(lane) => lane.id}
        rowHref={() => null}
        renderRow={(lane) => (
          // A lane as a sentence (28-Sep: "List and Table in all grids"): whose, where, and who it meets.
          <Row
            onClick={() => route.setQuery({ tab: 'lanes', person: lane.requester.id })}
            lead={<Avatar name={lane.requester.displayName} />}
            title={lane.requester.displayName}
            identity={[lane.division, lane.team, lane.region, lane.lane > 1 ? `lane ${lane.lane}` : null, lane.isActive ? null : 'retired']
              .filter(Boolean)
              .join(' · ')}
            aside={lane.sheetRow ? `row ${lane.sheetRow}` : null}
            chips={LEVELS.map((level) => (
              <Tag key={level.key} tone={level.key === 'reviewer' ? 'blue' : 'grey'}>
                {`${level.glyph} ${lane[level.key]?.displayName ?? (level.key === 'extension' ? 'their manager' : 'none')}`}
              </Tag>
            ))}
          />
        )}
        searchText={laneText}
        searchHint="Search anyone or anything — name, group, zone…"
        filters={filters}
        order={(a, b) => Number(b.isActive) - Number(a.isActive) || (a.sheetRow ?? 9e9) - (b.sheetRow ?? 9e9)}
        orderLabel="The sheet's order"
        empty="The matrix is empty. Download the template and send it back filled in."
        loading={matrix.loading && !matrix.data}
      />
    </>
  )
}

/** Everything a person might type to find a lane: every name, every address, the place. */
function laneText(lane: MatrixLane): string {
  return [
    lane.division,
    lane.team,
    lane.region,
    lane.sheetRow ? String(lane.sheetRow) : '',
    ...[lane.requester, lane.reviewer, lane.desk, lane.manager, lane.extension].flatMap((person) =>
      person ? [person.displayName, person.email] : [],
    ),
  ].join(' ')
}

/** Everybody the matrix names, once each, by name. */
function distinctPeople(lanes: readonly MatrixLane[]): RoutePerson[] {
  const seen = new Map<string, RoutePerson>()
  for (const lane of lanes) {
    for (const person of [lane.reviewer, lane.desk, lane.manager, lane.extension]) {
      if (person && !seen.has(person.id)) seen.set(person.id, person)
    }
  }
  return [...seen.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
}

interface ReplaceForm {
  readonly from: string
  readonly to: string
}

function ReplaceBody({ ctl, named, from }: { ctl: SheetCtl<ReplaceForm>; named: readonly RoutePerson[]; from: RoutePerson | null }) {
  const everyone = useResource('admin-users', () => loadUsers(), { maxAge: 10_000 })
  const form = useForm<ReplaceForm>({ from: from?.id ?? '', to: '' }, [], ctl)
  const places = useResource(form.values.from ? `matrix-named:${form.values.from}` : null, () => matrixNamed(form.values.from))
  const choices = peopleChoices(
    (everyone.data ?? []).filter((person) => person.isActive && person.id !== form.values.from),
    null,
  )
  const asApprover = (places.data?.named ?? []).filter((one) => one.as !== 'Requester')
  return (
    <>
      <Field label="Who is leaving">
        <Select
          value={form.values.from}
          options={named.map((person) => ({ value: person.id, label: person.displayName }))}
          placeholder="Somebody the matrix names"
          onChange={(value) => form.set({ from: value })}
        />
      </Field>
      {form.values.from ? (
        <div className="small muted">
          {places.loading
            ? 'Looking.'
            : asApprover.length
              ? `Named in ${asApprover.length} ${asApprover.length === 1 ? 'place' : 'places'}: ${summarise(asApprover)}.`
              : 'Not named in any column that approves.'}
        </div>
      ) : null}
      <Field label="Who takes over">
        <Select
          value={form.values.to}
          options={choices}
          placeholder="Pick somebody"
          onChange={(value) => form.set({ to: value })}
        />
      </Field>
      <div className="small muted">They are given whatever role each column needs, as the import would.</div>
    </>
  )
}

function summarise(places: readonly { as: string; requester: string }[]): string {
  const byColumn = new Map<string, number>()
  for (const one of places) byColumn.set(one.as, (byColumn.get(one.as) ?? 0) + 1)
  return [...byColumn.entries()].map(([as, n]) => `${as} ×${n}`).join(', ')
}

// ---- people and lanes: one person's lanes as cards --------------------------

function PeopleAndLanes({ lanes, isIt }: { lanes: readonly MatrixLane[]; isIt: boolean }) {
  const route = useRoute()
  const toast = useToast()
  const sheet = useSheet()
  const picked = route.query.get('person')
  const [query, setQuery] = useState('')
  const everyone = useResource(isIt ? 'admin-users' : null, () => loadUsers(), { maxAge: 10_000 })
  const add = useAction(addLane, { invalidate: ['approval-matrix'] })

  const requesters = [...new Map(lanes.map((lane) => [lane.requester.id, lane.requester])).values()].sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  )
  const term = query.trim().toLowerCase()
  const found = term
    ? requesters.filter((one) => `${one.displayName} ${one.email}`.toLowerCase().includes(term)).slice(0, 12)
    : []
  const person = requesters.find((one) => one.id === picked) ?? null
  const theirs = lanes.filter((lane) => lane.requester.id === picked)
  const row = (everyone.data ?? []).find((one) => one.id === picked) ?? null

  const addOne = async () => {
    if (!person) return
    const last = theirs[theirs.length - 1]
    const answer = await sheet.open<LaneForm>({
      eyebrow: person.displayName,
      title: 'Add a lane',
      sub: 'A second row of the matrix for them: another place, with its own people at each level.',
      body: (ctl) => <LaneBody ctl={ctl} everyone={everyone.data ?? []} start={laneFormOf(last ?? null)} placeEditable />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Add the lane', value: FORM, tone: 'primary' },
      ],
      validate: (value) =>
        !value?.team.trim() || !value.region.trim() ? 'A lane needs its sub group and zone.' : !value.manager ? 'Every lane needs a Sales Manager.' : null,
    })
    if (!answer) return
    const done = await add.run({
      requesterUserId: person.id,
      division: answer.division,
      team: answer.team.trim(),
      region: answer.region.trim(),
      ...(answer.reviewer ? { reviewerUserId: answer.reviewer } : {}),
      ...(answer.desk ? { deskUserId: answer.desk } : {}),
      managerUserId: answer.manager,
      ...(answer.extension ? { extensionUserId: answer.extension } : {}),
    })
    if (done !== null) toast.toast(`A lane added for ${person.displayName}.`)
  }

  return (
    <>
      <div className="doc-fields mt-18">
        <Input value={query} onChange={setQuery} placeholder="A requester's name or address" aria-label="Find a requester" />
        {/* A person picked can be let go of again (29-Sep-2026), back to the search. */}
        {person ? (
          <PillButton
            size="sm"
            onClick={() => {
              setQuery('')
              route.setQuery({ person: null })
            }}
          >
            Clear the selection
          </PillButton>
        ) : null}
      </div>
      {found.length ? (
        <div className="card mt-8">
          {found.map((one) => (
            <button
              key={one.id}
              type="button"
              className="lrow still mx-pick"
              onClick={() => {
                setQuery('')
                route.setQuery({ person: one.id })
              }}
            >
              <PersonName person={one} />
            </button>
          ))}
        </div>
      ) : term ? (
        <EmptyState>Nobody on the matrix by that.</EmptyState>
      ) : null}

      {person ? (
        <>
          <section className="card mt-18">
            <div className="card-body">
              <PersonLine
                person={person}
                roles={row?.roles ?? []}
                note={`${theirs.length} ${theirs.length === 1 ? 'lane' : 'lanes'} on the matrix`}
              />
            </div>
          </section>
          <div className="list-head mt-18">
            <Eyebrow>Their approval lanes</Eyebrow>
            {isIt ? (
              <Cta size="sm" busy={add.running} onClick={() => void addOne()}>
                Add a lane
              </Cta>
            ) : null}
          </div>
          {add.refusal ? <FieldMsg kind="block" error={add.refusal} /> : null}
          {theirs.map((lane) => (
            <LaneCard key={lane.id} lane={lane} isIt={isIt} everyone={everyone.data ?? []} />
          ))}
          {!theirs.length ? <EmptyState>No approval lanes yet.</EmptyState> : null}
        </>
      ) : !term ? (
        <EmptyState>Find a requester to see their lanes, or press a name on the matrix.</EmptyState>
      ) : null}
    </>
  )
}

interface LaneForm {
  readonly division: 'LSG' | 'CDG'
  readonly team: string
  readonly region: string
  readonly reviewer: string
  readonly desk: string
  readonly manager: string
  readonly extension: string
  readonly isActive: boolean
}

function laneFormOf(lane: MatrixLane | null): LaneForm {
  return {
    division: lane?.division ?? 'LSG',
    team: lane?.team ?? '',
    region: lane?.region ?? '',
    reviewer: lane?.reviewer?.id ?? '',
    desk: lane?.desk?.id ?? '',
    manager: lane?.manager?.id ?? '',
    extension: lane?.extension?.id ?? '',
    isActive: lane?.isActive ?? true,
  }
}

/** What a save sends: only the columns that moved; an empty string clears one. */
function laneEdit(lane: MatrixLane, form: LaneForm): RouteEdit {
  const edit: RouteEdit = {}
  const was = laneFormOf(lane)
  if (form.reviewer !== was.reviewer) edit.reviewerUserId = form.reviewer
  if (form.desk !== was.desk) edit.deskUserId = form.desk
  if (form.manager !== was.manager) edit.managerUserId = form.manager
  if (form.extension !== was.extension) edit.extensionUserId = form.extension
  if (form.isActive !== was.isActive) edit.isActive = form.isActive
  return edit
}

function LaneCard({ lane, isIt, everyone }: { lane: MatrixLane; isIt: boolean; everyone: readonly PersonRow[] }) {
  const sheet = useSheet()
  const toast = useToast()
  const save = useAction(saveLane, { invalidate: ['approval-matrix'] })

  const change = async () => {
    const answer = await sheet.open<LaneForm>({
      eyebrow: `${lane.requester.displayName} · Lane ${lane.lane}`,
      title: `${lane.division} · ${lane.team} · ${lane.region}`,
      sub: 'Changes reach the next request they send; one already sent keeps its people.',
      body: (ctl) => <LaneBody ctl={ctl} everyone={everyone} start={laneFormOf(lane)} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Save the lane', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value && !value.manager ? 'Every lane needs a Sales Manager.' : null),
    })
    if (!answer) return
    const edit = laneEdit(lane, answer)
    if (!Object.keys(edit).length) return
    const done = await save.run(lane.id, edit)
    if (done !== null) toast.toast(`Lane ${lane.lane} saved.`)
  }

  return (
    <section className="card mx-lane">
      <div className="list-head">
        <Eyebrow>
          Lane {lane.lane} · {lane.division} · {lane.team} · {lane.region}
          {lane.sheetRow ? ` · row ${lane.sheetRow}` : ''}
        </Eyebrow>
        <span className="chips">
          {!lane.isActive ? <Tag tone="grey">retired</Tag> : null}
          {isIt ? (
            <LinkButton onClick={() => void change()}>Change</LinkButton>
          ) : null}
        </span>
      </div>
      <div className="card-body mx-lane-grid">
        {LEVELS.map((level) => (
          <div key={level.key} className="mx-level">
            <span className="lbl">{level.title}</span>
            <PersonName person={lane[level.key as LevelKey]} empty={level.key === 'extension' ? 'their manager' : '— none —'} />
          </div>
        ))}
      </div>
      {save.refusal ? (
        <div className="card-body">
          <FieldMsg kind="block" error={save.refusal} />
        </div>
      ) : null}
    </section>
  )
}

function LaneBody({
  ctl,
  everyone,
  start,
  placeEditable = false,
}: {
  ctl: SheetCtl<LaneForm>
  everyone: readonly PersonRow[]
  start: LaneForm
  placeEditable?: boolean
}) {
  const form = useForm<LaneForm>(start, [], ctl)
  const live = everyone.filter((person) => person.isActive)
  const optional = peopleChoices(live, 'Nobody')
  const people = peopleChoices(live, null)
  return (
    <>
      {placeEditable ? (
        <>
          <Field label="Group" as="group">
            <Select
              value={form.values.division}
              options={[
                { value: 'LSG', label: 'LSG' },
                { value: 'CDG', label: 'CDG' },
              ]}
              onChange={(value) => form.set({ division: value as 'LSG' | 'CDG' })}
            />
          </Field>
          <Field label="Sub group">
            <Input value={form.values.team} onChange={(value) => form.set({ team: value })} placeholder="Sales, FAS, Mkt" />
          </Field>
          <Field label="Zone">
            <Input value={form.values.region} onChange={(value) => form.set({ region: value })} placeholder="South, West, North" />
          </Field>
        </>
      ) : null}
      <Field label="FAS cross-check">
        <Select value={form.values.reviewer} options={optional} onChange={(value) => form.set({ reviewer: value })} />
      </Field>
      <Field label="Sales Admin">
        <Select value={form.values.desk} options={optional} onChange={(value) => form.set({ desk: value })} />
      </Field>
      <Field label="Sales Manager">
        <Select value={form.values.manager} options={people} placeholder="Pick somebody" onChange={(value) => form.set({ manager: value })} />
      </Field>
      <Field label="If extension needed">
        <Select
          value={form.values.extension}
          options={peopleChoices(live, 'Their manager')}
          onChange={(value) => form.set({ extension: value })}
        />
      </Field>
      {!placeEditable ? (
        <Check checked={form.values.isActive} onChange={(on) => form.set({ isActive: on })}>
          Lane in use
        </Check>
      ) : null}
    </>
  )
}
