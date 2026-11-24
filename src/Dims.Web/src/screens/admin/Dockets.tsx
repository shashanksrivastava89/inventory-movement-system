/**
 * Every shipment DIMS has papered, and everything that travelled with it.
 *
 * One row per shipment, keyed by the challan number, because that is what
 * every other system and every officer quotes. The challan is always the first
 * line of a row's paper list: a list built out of attachments once came to be
 * missing the one document the bundle exists for.
 *
 * A press anywhere on a row opens it (24-Sep-2026: "row click action to
 * expand rows"), and every row downloads its own docket -- the challan, every
 * paper and the manifest, the same zip the ticked bundle makes, for one. The
 * list has its own filters beside the search -- carrier, city, month, whether
 * the docket went -- in the address like the rest, and is drawn fifty rows at
 * a time.
 */

import { useState } from 'react'
import { dims, type DocketRow } from '../../api/client'
import { useDocketPapers, useResource } from '../../app/cache'
import { useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import {
  byInstrument,
  carrierLine,
  docketsHeading,
  docketsSub,
  downloadBlocker,
  downloadLabel,
  inDirection,
  inJourney,
  journeyChip,
  matches,
  monthOf,
  monthWord,
  paperWord,
  routeLine,
  type Direction,
  type Journey,
} from '../../domain/dockets'
import { choicesOf } from '../../domain/sort'
import { saveBlob } from '../../lib/saveBlob'
import { ddMmmYyyy, formatDate } from '../../lib/format'
import {
  Cta,
  EmptyState,
  Eyebrow,
  FieldMsg,
  FieldNote,
  Icon,
  Input,
  LinkButton,
  MoreRows,
  Page,
  PillButton,
  required,
  Status,
  Tag,
  Toggle,
  useForm,
  useSheet,
  useToast,
  useViewer,
  useWindow,
  Where,
  type SheetCtl,
} from '../../ui'
import { FORM } from '../../ui/Sheet'

export function Dockets() {
  const route = useRoute()
  const sheet = useSheet()
  const toast = useToast()
  const all = useResource('dockets', () => dims.dockets(), { maxAge: 30_000 })

  const query = route.query.get('q') ?? ''
  const direction = (route.query.get('dir') as Direction | null) ?? 'forward'
  const journey = (route.query.get('journey') as Journey | null) ?? 'all'
  const grouped = route.query.get('group') === 'unit'
  const carrier = route.query.get('carrier') ?? ''
  const city = route.query.get('city') ?? ''
  const month = route.query.get('month') ?? ''
  const docket = route.query.get('docket') ?? ''

  const [picked, setPicked] = useState<string[]>([])
  const [openPapers, setOpenPapers] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const every = all.data ?? []
  const rows = every.filter(
    (row) =>
      matches(row, query) &&
      inJourney(row, journey) &&
      (grouped || inDirection(row, direction)) &&
      (!carrier || carrierLine(row) === carrier) &&
      (!city || row.toCity === city) &&
      (!month || monthOf(row) === month) &&
      (!docket || (docket === 'sent' ? !!row.docketSentAt : !row.docketSentAt)),
  )
  const page = useWindow(rows, `${query}|${direction}|${journey}|${grouped}|${carrier}|${city}|${month}|${docket}`)
  const months = [...new Set(every.map(monthOf).filter((one): one is string => !!one))].sort().reverse()

  const download = async (legIds: string[]) => {
    if (!legIds.length) return
    setBusy(true)
    try {
      const { blob, filename } = await dims.docketBundle(legIds)
      saveBlob(blob, filename)
      toast.toast(`${downloadLabel(legIds.length)}, with a manifest.`)
      setPicked([])
    } catch (error) {
      toast.showError(error)
    } finally {
      setBusy(false)
    }
  }

  const exportPeriod = async () => {
    const answer = await sheet.open<{ from: string; to: string; closedOnly: boolean }>({
      eyebrow: 'Audit export',
      title: 'Which period?',
      sub: 'Whole journeys that dispatched between the dates, with a workbook.',
      body: (ctl) => <PeriodBody ctl={ctl} />,
      actions: [
        { label: 'Cancel the export', value: null, tone: 'sec' },
        { label: 'Download the period', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    setBusy(true)
    try {
      const { blob, filename } = await dims.auditExport(answer.from, answer.to, answer.closedOnly)
      saveBlob(blob, filename)
      toast.toast(`Period downloaded — ${filename}.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setBusy(false)
    }
  }

  const tick = (legId: string, on: boolean) =>
    setPicked((current) => (on ? [...current, legId] : current.filter((id) => id !== legId)))

  return (
    <Page
      head={docketsHeading(all.data ?? [], all.loading && !all.data)}
      sub={docketsSub(all.data ?? [])}
      aside={
        <PillButton busy={busy} onClick={() => void exportPeriod()}>
          Export a period
        </PillButton>
      }
    >
      {all.error ? <FieldMsg kind="block" error={all.error} /> : null}

      <div className="doc-fields mt-20">
        <Input
          value={query}
          placeholder="Challan, e-way bill, waybill, serial, customer"
          onChange={(value) => route.setQuery({ q: value || null })}
        />
        <Toggle
          options={[
            { value: 'forward', label: 'Going out' },
            { value: 'return', label: 'Coming back' },
          ]}
          value={direction}
          onPick={(next) => route.setQuery({ dir: next === 'forward' ? null : next })}
        />
        <Toggle
          options={[
            { value: 'all', label: 'Every journey' },
            { value: 'closed', label: 'Closed' },
            { value: 'out', label: 'Still out' },
          ]}
          value={journey}
          onPick={(next) => route.setQuery({ journey: next === 'all' ? null : next })}
        />
        <button
          type="button"
          className={`opt sm${grouped ? ' on' : ''}`}
          aria-pressed={grouped}
          onClick={() => route.setQuery({ group: grouped ? null : 'unit' })}
        >
          Group by instrument
        </button>
      </div>

      <div className="dgrid-tools mt-12">
        <select
          className="input"
          aria-label="Carrier"
          value={carrier}
          onChange={(event) => route.setQuery({ carrier: event.target.value || null })}
        >
          <option value="">Carrier: all</option>
          {choicesOf(every.map(carrierLine)).map((one) => (
            <option key={one.value} value={one.value}>
              {one.label}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="City"
          value={city}
          onChange={(event) => route.setQuery({ city: event.target.value || null })}
        >
          <option value="">City: all</option>
          {choicesOf(every.map((row) => row.toCity)).map((one) => (
            <option key={one.value} value={one.value}>
              {one.label}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="Month"
          value={month}
          onChange={(event) => route.setQuery({ month: event.target.value || null })}
        >
          <option value="">Month: all</option>
          {months.map((one) => (
            <option key={one} value={one}>
              {monthWord(one)}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="Docket"
          value={docket}
          onChange={(event) => route.setQuery({ docket: event.target.value || null })}
        >
          <option value="">Docket: all</option>
          <option value="sent">Sent</option>
          <option value="unsent">Not sent yet</option>
        </select>
        <span className="spacer" />
        <span className="count" role="status">
          {rows.length === every.length ? `${every.length} shipments` : `${rows.length} of ${every.length}`}
        </span>
      </div>

      {picked.length ? (
        <div className="foot mt-16">
          <Cta reason={downloadBlocker(picked.length)} busy={busy} onClick={() => void download(picked)}>
            {downloadLabel(picked.length)}
          </Cta>
          <LinkButton quiet onClick={() => setPicked([])}>
            Clear
          </LinkButton>
        </div>
      ) : null}

      {grouped ? (
        byInstrument(rows).map((group) => (
          <div className="card" key={group.assetId}>
            <Eyebrow style={{ padding: '16px 20px 4px' }}>{group.label}</Eyebrow>
            {group.rows.map((row) => (
              <Shipment
                key={row.legId}
                row={row}
                picked={picked.includes(row.legId)}
                onTick={tick}
                open={openPapers === row.legId}
                onOpen={() => setOpenPapers(openPapers === row.legId ? null : row.legId)}
                busy={busy}
                onDownload={() => void download([row.legId])}
              />
            ))}
            <div style={{ padding: '0 20px 16px' }}>
              <PillButton size="sm" busy={busy} onClick={() => void download(group.rows.map((row) => row.legId))}>
                Download its history
              </PillButton>
            </div>
          </div>
        ))
      ) : (
        <div className="card mt-16">
          {rows.length === 0 ? (
            <EmptyState>
              {query ? 'Nothing matches that.' : 'No shipment has been papered yet.'}
            </EmptyState>
          ) : (
            page.visible.map((row) => (
              <Shipment
                key={row.legId}
                row={row}
                picked={picked.includes(row.legId)}
                onTick={tick}
                open={openPapers === row.legId}
                onOpen={() => setOpenPapers(openPapers === row.legId ? null : row.legId)}
                busy={busy}
                onDownload={() => void download([row.legId])}
              />
            ))
          )}
        </div>
      )}
      {grouped ? null : <MoreRows shown={page.visible.length} left={page.left} onMore={page.more} />}
    </Page>
  )
}

function Shipment({
  row,
  picked,
  onTick,
  open,
  onOpen,
  busy,
  onDownload,
}: {
  row: DocketRow
  picked: boolean
  onTick: (legId: string, on: boolean) => void
  open: boolean
  onOpen: () => void
  busy: boolean
  /** This shipment's docket, as the ticked bundle would make it for one. */
  onDownload: () => void
}) {
  const chip = journeyChip(row)
  const carrier = carrierLine(row)
  const viewer = useViewer()
  /*
   * The papers arrive when the row opens, and not before.
   *
   * They used to ride on every row of the list: 40% of a 903 KB response for
   * 583 shipments, and none of it drawn until somebody opened one. The
   * collapsed row says how many there are, which is what it said before.
   */
  const filed = useDocketPapers(open ? row.legId : null)
  return (
    <div>
      <div
        className={`drow ship${open ? ' opened' : ''}`}
        onClick={(event) => {
          // The whole row opens it; the tick, the links and the buttons do their own thing.
          if ((event.target as HTMLElement).closest('button, a, input, label')) return
          onOpen()
        }}
      >
        <span className="dpick">
          <input
            type="checkbox"
            checked={picked}
            aria-label={`Pick ${row.challanNumber}`}
            onChange={(event) => onTick(row.legId, event.target.checked)}
          />
          <span className="nums">
            <span className="t mono">{row.challanNumber}</span>
            <span className="s">
              {ddMmmYyyy(new Date(row.challanDate ?? row.dispatchedAt ?? Date.now()))} · {row.caseRef}
            </span>
          </span>
        </span>
        <span className="unit">
          <span className="t">{row.instrument}</span>
          <span className="s">{row.serialNumber ?? 'no serial'}</span>
        </span>
        <span className="tagcol">
          <Status tone={chip.tone} icon={chip.icon}>
            {chip.text}
          </Status>
          {row.ewayBillNumber ? <Tag tone="grey">EWB {row.ewayBillNumber}</Tag> : null}
          {carrier ? <Tag tone="grey">{carrier}</Tag> : null}
          {row.cancelledAt ? (
            <Tag tone="yellow" icon="x">
              cancelled
            </Tag>
          ) : null}
        </span>
        <span className="dacts">
          <LinkButton onClick={onOpen}>{paperWord(row)}</LinkButton>
          <button
            type="button"
            className="iconbtn"
            aria-label={`Download the docket for ${row.challanNumber}`}
            disabled={busy}
            onClick={onDownload}
          >
            <Icon name="download" size={15} />
          </button>
        </span>
      </div>
      {open ? (
        <div className="expanded">
          <Eyebrow>What travelled</Eyebrow>
          <div className="small muted mt-4">
            {routeLine(row)}
            {row.toCity ? (
              <>
                {' · '}
                <Where size="sm">{row.toCity}</Where>
              </>
            ) : null}{' '}
            · {row.requestor}
          </div>
          {!filed.data ? (
            <div className="small muted mt-10">Fetching the papers.</div>
          ) : filed.data.challan ? (
            <div className="korow">
              <span className="fv">
                <span className="f">{row.direction === 'RETURN' ? 'Return challan' : 'Delivery challan'}</span>
                <span className="v">
                  <button
                    type="button"
                    className="linkbtn"
                    onClick={() =>
                      viewer.show({
                        id: row.legId,
                        label: row.direction === 'RETURN' ? 'Return challan' : 'Delivery challan',
                        fileName: `${row.challanNumber}`,
                        url: dims.challanPrintUrl(row.legId),
                        downloadUrl: dims.challanPdfUrl(row.legId),
                        as: 'page',
                      })
                    }
                  >
                    {row.challanNumber}
                  </button>
                  <span className="note">
                    {formatDate(filed.data.challan.generatedAt)}
                    {filed.data.challan.cancelledAt ? ' · cancelled, kept as issued' : ''}
                  </span>
                </span>
              </span>
              <span />
            </div>
          ) : (
            <div className="mt-10">
              <Tag tone="yellow" icon="bang">
                challan file not in this store
              </Tag>
            </div>
          )}
          {(filed.data?.papers ?? []).map((paper) => (
            <div className="korow" key={paper.id}>
              <span className="fv">
                <span className="f">{paper.label}</span>
                <span className="v plain">
                  <button type="button" className="linkbtn" onClick={() => viewer.show(paper)}>
                    {paper.fileName}
                  </button>
                  <span className="note">{formatDate(paper.uploadedAt)}</span>
                </span>
              </span>
              <span />
            </div>
          ))}
          <div className="chips mt-12">
            {row.docketSentAt ? (
              <Tag tone="grey">docket sent {formatDate(row.docketSentAt)}</Tag>
            ) : (
              <Tag tone="yellow" icon="clock">
                docket not sent
              </Tag>
            )}
            {row.dispatchedAt ? <Tag tone="grey">dispatched {formatDate(row.dispatchedAt)}</Tag> : null}
            {row.grnRecordedAt ? <Tag tone="grey">received {formatDate(row.grnRecordedAt)}</Tag> : null}
            <PillButton size="sm" busy={busy} onClick={onDownload}>
              Download the docket
            </PillButton>
            <Cta kind="quiet" size="sm" href={paths.move(row.legId)}>
              The movement
            </Cta>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function PeriodBody({ ctl }: { ctl: SheetCtl<{ from: string; to: string; closedOnly: boolean }> }) {
  const year = new Date().getFullYear()
  const form = useForm<{ from: string; to: string; closedOnly: boolean }>(
    { from: `${year}-01-01`, to: new Date().toISOString().slice(0, 10), closedOnly: false },
    [
      required('from', 'An audit asks for a period, so it needs a start.'),
      required('to', 'And an end.'),
      { on: 'to', when: (v) => (v.from && v.to && v.to < v.from ? 'The end comes after the start.' : null) },
    ],
    ctl,
  )
  const answer = form.values
  const set = form.set
  return (
    <>
      <div className="doc-fields">
        <Input type="date" value={answer.from} onChange={(from) => set({ from })} />
        <div>
          <Input type="date" value={answer.to} onChange={(to) => set({ to })} />
          <FieldNote>{form.msg('to')}</FieldNote>
        </div>
      </div>
      <div className="mt-14">
        <label className="check">
          <input
            type="checkbox"
            checked={answer.closedOnly}
            onChange={(event) => set({ closedOnly: event.target.checked })}
          />
          <span>Closed journeys only</span>
        </label>
      </div>
    </>
  )
}
