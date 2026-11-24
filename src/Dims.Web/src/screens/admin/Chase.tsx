/**
 * The Chase board: everything still out, what each one needs, and when it is
 * promised back.
 *
 * Ageing was folded in here (24-Sep-2026: "if Ageing and the Chase board are
 * more or less providing the same value, remove one — also track the promised
 * return-by date"). So this is every case still out, the ones on track as
 * well, under six tiles -- due back, near the 180-day limit, silent, stuck,
 * free to move, on track -- that narrow the list and let go again. Every row
 * says the date it is promised back by and both clocks; opening it shows the
 * next moves, the chases it asks for, who has been chased, and the promise in
 * words. The search and the filters are the list's own, in the address.
 *
 * A blocked action shows its reason as text. The old screen appended a "no
 * entry" glyph and hid the sentence in a tooltip, which is a reason nobody on
 * a phone can read.
 */

import { useEffect, useState } from 'react'
import { dims, type ChaseRow, type LegAction } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { navigate, useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import { chaseMail, loadChaseEverything } from '../../app/store/actions'
import {
  PILES,
  chaseHeading,
  chaseOrder,
  chaseSearchText,
  chaseSub,
  chaseVerb,
  chasedLine,
  chasesFor,
  inPile,
  pileDetail,
  pilesOf,
  promiseSentence,
  promiseTag,
  rowIdentity,
  rowWhere,
  worstFlag,
  type PileKey,
} from '../../domain/chase'
import { verbFor } from '../../domain/journey/nextStep'
import { placeOfLeg, placeRole } from '../../domain/place'
import { choicesOf } from '../../domain/sort'
import { formatDateTime, relativeTime } from '../../lib/format'
import { daysBetween as signedDays } from '../../domain/journey/time'
import type { MailLike } from '../../domain/mail-copy'
import {
  Buckets,
  CopyMail,
  Cta,
  EmptyState,
  Eyebrow,
  FieldMsg,
  Grid,
  Ident,
  Input,
  LinkButton,
  Page,
  PillButton,
  Row,
  Tag,
  Token,
  Clocks,
  useOpenBucket,
  useSheet,
  useToast,
  type BucketSpec,
  type GridColumn,
  type GridFilter,
  type SheetCtl,
} from '../../ui'
import { FORM } from '../../ui/Sheet'

export function Chase() {
  const route = useRoute()
  const sheet = useSheet()
  const toast = useToast()
  const board = useResource('chase:all', () => loadChaseEverything(), { maxAge: 20_000 })
  const [openRow, setOpenRow] = useState<string | null>(route.query.get('case'))
  const [busy, setBusy] = useState<string | null>(null)
  const [pile, toggle] = useOpenBucket(null)

  const rows = board.data?.rows ?? []
  const act = useAction(async (run: () => Promise<unknown>) => run())
  const loading = board.loading && !board.data

  const tiles: BucketSpec[] = PILES.map((one) => {
    const mine = inPile(rows, one.key)
    return {
      key: one.key,
      n: loading ? '—' : mine.length,
      title: one.title,
      tone: one.tone,
      icon: one.icon,
      detail: loading ? '' : pileDetail(one.key, mine),
    }
  })

  const filters: GridFilter<ChaseRow>[] = [
    {
      key: 'open',
      label: 'Pile',
      hidden: true,
      options: PILES.map((one) => ({ value: one.key, label: one.title })),
      match: (row, value) => pilesOf(row).includes(value as PileKey),
    },
    {
      key: 'purpose',
      label: 'Purpose',
      options: choicesOf(rows.map((row) => row.categoryName)),
      match: (row, value) => row.categoryName === value,
    },
    {
      key: 'division',
      label: 'Division',
      options: choicesOf(rows.map((row) => row.division)),
      match: (row, value) => row.division === value,
    },
    {
      key: 'state',
      label: 'State',
      options: choicesOf(rows.map((row) => row.stateName)),
      match: (row, value) => row.stateName === value,
    },
    {
      key: 'chased',
      label: 'Chased',
      options: [
        { value: 'never', label: 'Never chased' },
        { value: 'yes', label: 'Chased before' },
      ],
      match: (row, value) => (value === 'never' ? row.followUpCount === 0 : row.followUpCount > 0),
    },
  ]

  const runReminders = async () => {
    const yes = await sheet.confirm({
      eyebrow: 'Jobs',
      question: 'Run the reminders now?',
      consequence: 'Leg ageing and statutory alerts run once, as the hourly schedule does.',
      yes: 'Run them',
      no: 'Not now',
    })
    if (!yes) return
    setBusy('jobs')
    await act.run(async () => {
      await dims.runJob('leg-ageing')
      await dims.runJob('statutory-alerts')
    })
    setBusy(null)
    board.refresh()
    toast.toast('Reminders run.')
  }

  const chase = async (row: ChaseRow, kind: string) => {
    let mail: { to: string; subject: string; body: string }
    try {
      mail = await chaseMail(row.caseId, kind)
    } catch (error) {
      toast.showError(error)
      return
    }
    const note = await sheet.open<string>({
      eyebrow: `Chase · ${chaseVerb(kind)}`,
      title: `Send this to ${row.requestor}?`,
      sub: `Recorded on ${row.caseRef}. Goes to ${mail.to}.`,
      wide: true,
      body: (ctl) => <MailBody ctl={ctl} mail={mail} compose={(note) => chaseMail(row.caseId, kind, note)} />,
      actions: [
        { label: 'Not now', value: null, tone: 'sec' },
        { label: 'Send the chase', value: FORM, tone: 'primary' },
      ],
    })
    if (note === null) return
    setBusy(row.caseId)
    const done = await act.run(() =>
      dims.followUp(row.caseId, { kind, ...(note.trim() ? { note: note.trim() } : {}) }),
    )
    setBusy(null)
    if (!done) return
    board.refresh()
    toast.toast(`Reminder sent to ${row.requestor}.`)
  }

  const onAct = (row: ChaseRow, action: LegAction) => {
    if (action.trigger === 'RAISE_ONWARD_LEG') return navigate(paths.onward(row.caseId))
    if (action.trigger === 'REQUEST_RETURN' || action.trigger === 'RELEASE_FOR_MOVE') {
      return navigate(paths.case(row.caseId))
    }
    return navigate(paths.move(row.legId))
  }

  const columns: readonly GridColumn<ChaseRow>[] = [
    {
      key: 'instrument',
      label: 'Instrument',
      sortValue: (row) => row.instrument,
      render: (row) => (
        <>
          <span className="gmain">{row.instrument}</span>
          <span className="sub">{rowIdentity(row)}</span>
        </>
      ),
    },
    {
      key: 'where',
      label: 'Where',
      sortValue: (row) => rowWhere(row),
      render: (row) => (
        <>
          <span className="gmain">{row.customer ?? row.place}</span>
          <span className="sub">
            <Ident where={rowWhere(row)} role={placeRole(placeOfLeg(row.legStatus, { isOnward: row.legIsOnward }))}>
              {row.stateName}
            </Ident>
          </span>
        </>
      ),
    },
    {
      key: 'promise',
      label: 'Promised back',
      sortValue: (row) => row.promise?.dueDate ?? null,
      sortWords: ['soonest first', 'latest first'],
      render: (row) => <PromiseTag row={row} />,
    },
    {
      key: 'flag',
      label: 'Needs',
      render: (row) => <FlagTag row={row} />,
    },
    {
      key: 'clocks',
      label: 'Clocks',
      sortValue: (row) => (row.caseClock.started ? row.caseClock.remainingDays : null),
      sortWords: ['least time left first', 'most time left first'],
      render: (row) => <RowClocks row={row} />,
    },
    {
      key: 'chased',
      label: 'Chased',
      minor: true,
      sortValue: (row) => row.followUpCount,
      sortWords: ['fewest first', 'most first'],
      render: (row) => <span className="when">{chasedLine(row)}</span>,
    },
  ]

  return (
    <Page
      head={chaseHeading(board.data?.total ?? 0, loading)}
      sub={chaseSub(board.data ?? null)}
      aside={
        <PillButton busy={busy === 'jobs'} onClick={() => void runReminders()}>
          Run the reminders now
        </PillButton>
      }
    >
      {board.error ? <FieldMsg kind="block" error={board.error} /> : null}

      <div className="dgrid-tiles">
        <Buckets buckets={tiles} open={pile} onToggle={toggle} columns={6} />
      </div>

      <Grid
        name="chase"
        label="Everything still out"
        rows={rows}
        columns={columns}
        rowKey={(row) => row.caseId}
        rowHref={(row) => paths.case(row.caseId)}
        renderRow={(row) => {
          const isOpen = openRow === row.caseId
          return (
            <div>
              <Row
                onClick={() => setOpenRow(isOpen ? null : row.caseId)}
                lead={<Token place={placeOfLeg(row.legStatus, { isOnward: row.legIsOnward })} />}
                title={row.instrument}
                identity={
                  <Ident
                    where={rowWhere(row)}
                    role={placeRole(placeOfLeg(row.legStatus, { isOnward: row.legIsOnward }))}
                  >
                    {rowIdentity(row)}
                  </Ident>
                }
                chips={
                  <>
                    <FlagTag row={row} />
                    <PromiseTag row={row} />
                    <Tag tone={row.followUpCount || !row.severity ? 'grey' : 'red'} icon="bell">
                      {chasedLine(row)}
                    </Tag>
                  </>
                }
                progress={<RowClocks row={row} />}
                cols="44px minmax(0, 1fr) 0 minmax(0, 260px) 330px 28px"
              />
              {isOpen ? <Expanded row={row} busy={busy} onAct={onAct} onChase={chase} /> : null}
            </div>
          )
        }}
        searchText={chaseSearchText}
        searchHint="Instrument, serial, challan, customer, city, requestor"
        filters={filters}
        order={chaseOrder}
        orderLabel="Worst first, then the earliest promise"
        empty="Nothing is out. A case appears here when its instrument leaves Chennai."
        loading={loading}
      />
    </Page>
  )
}

function PromiseTag({ row }: { row: ChaseRow }) {
  const tag = promiseTag(row)
  if (!tag) return null
  return (
    <Tag tone={tag.tone} icon="clock">
      {tag.text}
    </Tag>
  )
}

function FlagTag({ row }: { row: ChaseRow }) {
  const flag = worstFlag(row)
  if (!flag) return <Tag tone="green" icon="tick">on track</Tag>
  return (
    <Tag tone={flag.severity === 'RED' ? 'red' : 'yellow'} icon="bang" title={flag.detail}>
      {flag.headline}
    </Tag>
  )
}

/**
 * The three bars on a row (27-Sep-2026): the promise, the purpose's allowance
 * and the GST limit. The board's row carries the leg clock as days elapsed and
 * days remaining, so the allowance is their sum; the promise runs from the same
 * start to the date the requester gave, which the row carries as it was typed.
 */
function RowClocks({ row }: { row: ChaseRow }) {
  const elapsed = row.legClock?.elapsedDays ?? null
  const remaining = row.legClock?.remainingDays ?? null
  const left = row.plannedReturnDate ? signedDays(new Date(), row.plannedReturnDate) : null
  const promise = !row.plannedReturnDate
    ? { used: null, limit: null, label: 'no date given' }
    : elapsed === null || left === null
      ? { used: null, limit: null, label: 'not started' }
      : { used: elapsed, limit: elapsed + left }
  return (
    <Clocks
      compact
      promise={promise}
      demo={{ used: elapsed, limit: elapsed !== null && remaining !== null ? elapsed + remaining : null }}
      statutory={{
        used: row.caseClock.started ? row.caseClock.elapsedDays : null,
        limit: row.caseClock.started ? row.caseClock.limitDays : null,
      }}
    />
  )
}

function Expanded({
  row,
  busy,
  onAct,
  onChase,
}: {
  row: ChaseRow
  busy: string | null
  onAct: (row: ChaseRow, action: LegAction) => void
  onChase: (row: ChaseRow, kind: string) => void
}) {
  const [showChases, setShowChases] = useState(false)
  const runnable = row.actions.filter((action) => action.blockedReason === null && action.trigger !== 'CANCEL')
  const blocked = row.actions.filter((action) => action.blockedReason !== null && action.trigger !== 'CANCEL')

  return (
    <div className="expanded">
      <div className="small mt-8">{promiseSentence(row)}</div>
      {row.flags.length > 1 ? (
        <div className="chips mt-8">
          {row.flags.map((flag) => (
            <Tag key={flag.code} tone={flag.severity === 'RED' ? 'red' : 'yellow'} icon="bang">
              {flag.headline}
            </Tag>
          ))}
        </div>
      ) : null}
      {row.cancellationRequestedAt ? (
        <div className="banner yellow mt-8">
          {row.requestor} asked to cancel {relativeTime(row.cancellationRequestedAt)}
          {row.cancellationNote ? ` — ${row.cancellationNote}` : ''}
        </div>
      ) : null}

      <div className="chips mt-14">
        {runnable.map((action) => (
          <PillButton key={action.trigger} kind="outline" onClick={() => onAct(row, action)}>
            {verbFor(action)}
          </PillButton>
        ))}
        {row.severity
          ? chasesFor(row).map((kind) => (
              <PillButton key={kind} kind="outline" busy={busy === row.caseId} onClick={() => onChase(row, kind)}>
                {chaseVerb(kind)}
              </PillButton>
            ))
          : null}
        <Cta kind="quiet" size="sm" href={paths.case(row.caseId)}>
          The whole case
        </Cta>
      </div>

      {blocked.map((action) => (
        <div className="blocked" key={action.trigger}>
          <PillButton disabled>{verbFor(action)}</PillButton>
          <span className="r">{action.blockedReason}</span>
        </div>
      ))}

      <div className="mt-12">
        <LinkButton onClick={() => setShowChases(!showChases)}>Everyone chased · {row.followUpCount}</LinkButton>
        {showChases ? (
          row.followUps.length ? (
            row.followUps.map((one) => (
              <div className="small muted mt-6" key={one.id}>
                {chaseVerb(one.kind)} · {formatDateTime(one.raisedAt)} · {one.raisedByName ?? 'DIMS'}
              </div>
            ))
          ) : (
            <EmptyState>Nobody has been chased about this yet.</EmptyState>
          )
        ) : null}
      </div>
    </div>
  )
}

function MailBody({
  ctl,
  mail,
  compose,
}: {
  ctl: SheetCtl<string>
  mail: { to: string; subject: string; body: string }
  /** The chase again, with the line added, for a copy that says what the send will. */
  compose: (note: string) => Promise<MailLike>
}) {
  const [note, setNote] = useState('')
  // A note is optional, so the sheet starts holding an answer rather than
  // nothing — otherwise pressing Send with an empty box reads as a dismissal.
  useEffect(() => {
    ctl.set('')
  }, [ctl])
  return (
    <>
      <Eyebrow>As it will be sent</Eyebrow>
      <div className="mt-6">
        <CopyMail
          to={[mail.to]}
          subject={mail.subject}
          body={mail.body}
          fresh={note.trim() ? () => compose(note.trim()) : undefined}
        />
      </div>
      <div className="mt-12">
        <Input
          value={note}
          placeholder="Add a line"
          onChange={(value) => {
            setNote(value)
            ctl.set(value)
          }}
        />
      </div>
    </>
  )
}
