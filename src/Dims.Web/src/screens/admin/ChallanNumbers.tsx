/**
 * Master data › Challan numbers: where each series stands, and starting one
 * where the paper process stopped.
 *
 * The note from UAT: the Forward and Return series should continue from the
 * paper book's number, in the paper's own format, with the conflicts said out
 * loud. So a start is two sheets, the way a rollback is: what number, then
 * what it costs and why. The server decides the cost (`POST …/start/preview`);
 * the numbers DIMS issued below the start are listed one line each, and
 * voiding them is IT's — for anybody else the verb is greyed with the
 * server's own sentence beside it.
 */

import type { ChallanSeries, SeriesStartPlan } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { loadChallanSeries, previewSeriesStart, startSeries } from '../../app/store/actions'
import { useSession } from '../../app/session'
import {
  askOf,
  changesNothing,
  formOf,
  numberFor,
  problemsOf,
  WIDTHS,
  yearWords,
  type SeriesForm,
} from '../../domain/series'
import { formatDate } from '../../lib/format'
import {
  BigInput,
  EmptyState,
  Eyebrow,
  Field,
  FieldMsg,
  FieldNote,
  FORM,
  Icon,
  Input,
  PillButton,
  Toggle,
  useForm,
  useSheet,
  useToast,
  type Rule,
  type SheetCtl,
} from '../../ui'

const RULES: readonly Rule<SeriesForm>[] = [
  { on: 'startValue', when: (form) => problemsOf(form).find((one) => one.on === 'startValue')?.sentence ?? null },
  { on: 'prefix', when: (form) => problemsOf(form).find((one) => one.on === 'prefix')?.sentence ?? null },
]

export function ChallanNumbers() {
  const session = useSession()
  const sheet = useSheet()
  const toast = useToast()
  const series = useResource('challan-series', loadChallanSeries, { maxAge: 30_000 })
  const start = useAction(startSeries, { invalidate: ['challan-series'] })
  const mayStart = session.can('SALES_ADMIN') || session.can('SYS_ADMIN')

  const begin = async (row: ChallanSeries) => {
    const form = await sheet.open<SeriesForm>({
      eyebrow: `${row.label} challans`,
      title: 'Where has the paper book got to?',
      sub: 'The next challan DIMS draws carries the number you give.',
      body: (ctl) => <AskBody ctl={ctl} row={row} />,
      actions: [
        { label: 'Leave it as it is', value: null, tone: 'sec' },
        { label: 'See what it does', value: FORM, tone: 'primary' },
      ],
    })
    if (!form) return

    let plan: SeriesStartPlan
    try {
      plan = await previewSeriesStart(row.seriesCode, askOf(form))
    } catch (error) {
      toast.showError(error)
      return
    }
    const asked = numberFor(form, row.yearSuffix)
    const clashes = plan.clashes.length
    const answer = await sheet.open<{ reason: string }>({
      eyebrow: `${row.label} challans`,
      title: `Continue from ${asked}?`,
      sub: clashes
        ? 'DIMS issued these below it. They are voided, kept on record, and renumbered.'
        : 'Nothing DIMS issued this year is below it.',
      body: (ctl) => <PlanBody ctl={ctl} plan={plan} />,
      actions: [
        { label: 'Keep it as it is', value: null, tone: 'sec' },
        { label: clashes ? 'Void them and start' : 'Start here', value: FORM, tone: clashes ? 'dark' : 'primary' },
      ],
      validate: (value) => (value && value.reason.trim().length >= 6 ? null : 'Say why, in a sentence.'),
    })
    if (!answer) return

    const done = await start.run(row.seriesCode, {
      ...askOf(form),
      voidClashes: clashes > 0,
      reason: answer.reason.trim(),
    })
    if (!done) return
    toast.toast(
      done.reissued.length
        ? `${done.reissued.length} renumbered. New challans continue from ${done.nextNumber}.`
        : `New ${row.label.toLowerCase()} challans continue from ${done.nextNumber}.`,
    )
  }

  return (
    <>
      {start.refusal ? <FieldMsg kind="block" error={start.refusal} /> : null}
      {(series.data ?? []).map((row) => (
        <div className="card mt-20" key={row.seriesCode}>
          <Eyebrow className="card-eyebrow">{`${row.label} challans`}</Eyebrow>
          <div className="korow">
            <span className="fv">
              <span className="f">Next number</span>
              <span className="v">
                {row.nextNumber}
                <span className="note">{`the year ${yearWords(row.periodKey)}`}</span>
              </span>
            </span>
            <span />
          </div>
          <div className="korow">
            <span className="fv">
              <span className="f">Last issued</span>
              <span className={row.lastIssued ? 'v' : 'v soft'}>
                {row.lastIssued ? row.lastIssued.number : 'None yet this year'}
                {row.lastIssued ? <span className="note">{formatDate(row.lastIssued.at)}</span> : null}
              </span>
            </span>
            <span />
          </div>
          <div className="korow">
            <span className="fv">
              <span className="f">Issued this year</span>
              <span className="v plain">
                {row.issued}
                {row.voided ? <span className="note">{`${row.voided} voided at a start`}</span> : null}
              </span>
            </span>
            <span />
          </div>
          <div className="korow">
            <span className="fv">
              <span className="f">Where the paper stopped</span>
              <span className={row.lastStart ? 'v plain' : 'v soft'}>
                {row.lastStart ? `Started at ${row.lastStart.startValue}` : 'Not set; DIMS counts from 1 each year'}
                {row.lastStart ? (
                  <span className="note">
                    {`${row.lastStart.setBy ?? 'Somebody'}, ${formatDate(row.lastStart.setAt)}: ${row.lastStart.reason}`}
                  </span>
                ) : null}
              </span>
            </span>
            {mayStart ? (
              <PillButton size="sm" onClick={() => void begin(row)}>
                Set it
              </PillButton>
            ) : (
              <span />
            )}
          </div>
        </div>
      ))}
      {series.data && series.data.length === 0 ? <EmptyState>No challan series is set up yet.</EmptyState> : null}
    </>
  )
}

/** What number, in what format — shown as a challan would carry it while it is typed. */
function AskBody({ ctl, row }: { ctl: SheetCtl<SeriesForm>; row: ChallanSeries }) {
  const form = useForm<SeriesForm>(
    formOf(row),
    [
      ...RULES,
      { on: 'startValue', when: (values) => (changesNothing(values, row) ? 'That is where the series stands now.' : null) },
    ],
    ctl,
  )
  const same = changesNothing(form.values, row)
  return (
    <>
      <Field label="Next number">
        <Input
          shape="sequence"
          inputMode="numeric"
          value={form.values.startValue}
          onChange={(startValue) => form.set({ startValue })}
          autoFocus
        />
        <FieldNote>{form.msg('startValue')}</FieldNote>
      </Field>
      <Field label="Prefix">
        <Input shape="prefix" value={form.values.prefix} onChange={(prefix) => form.set({ prefix })} />
        <FieldNote>{form.msg('prefix')}</FieldNote>
      </Field>
      <Field label="Digits in the number" as="group">
        <Toggle
          options={WIDTHS.map((width): { value: string; label: string } => ({ value: width, label: width }))}
          value={form.values.sequenceWidth}
          onPick={(sequenceWidth) => form.set({ sequenceWidth })}
        />
      </Field>
      <div className="sub">
        {same ? 'That is where the series stands now: ' : 'The next challan will read '}
        <b className="mono">{numberFor(form.values, row.yearSuffix)}</b>
      </div>
    </>
  )
}

/** What the start costs, one line each, and why it is being done. */
function PlanBody({ ctl, plan }: { ctl: SheetCtl<{ reason: string }>; plan: SeriesStartPlan }) {
  const why = plan.voiding.may ? null : (plan.voiding.why ?? null)
  // Voiding is IT's: for anybody else the verb stays grey, with the server's own sentence beside it.
  const form = useForm<{ reason: string }>(
    { reason: '' },
    [
      { on: 'reason', when: () => why },
      { on: 'reason', when: (values) => (values.reason.trim().length >= 6 ? null : 'Say why, in a sentence.') },
    ],
    ctl,
  )
  return (
    <>
      {plan.clashes.length ? (
        <div className="walls">
          {plan.clashes.map((clash) => (
            <div key={clash.allocationId} className="wall">
              <Icon name="bang" size={14} />
              <span>
                <b className="mono">{clash.formattedNumber}</b>
                {`${clash.caseRef ? ` (${clash.caseRef})` : ''}. ${clash.note}`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {plan.clashes.length ? <div className="sub">{`New challans then continue from ${plan.nextNumber}.`}</div> : null}
      <Field label="Why here?">
        <BigInput
          value={form.values.reason}
          onChange={(reason) => form.set({ reason })}
          placeholder="Where the paper book stopped, and who said so"
        />
      </Field>
    </>
  )
}
