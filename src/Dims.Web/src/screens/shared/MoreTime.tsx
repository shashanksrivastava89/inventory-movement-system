/**
 * More time on an overrun demo: the ask, and what became of it.
 *
 * Shared by the two people who may ask — the person the demo is for, on their
 * request, and the desk, on the movement — because it is one rule with one
 * set of words (`domain/more-time.ts`). Nothing here decides whether more
 * time may be asked for: the server says, on the movement, and this draws the
 * answer — the button while it may, the button greyed with the server's own
 * sentence beside it while it may not.
 */

import type { CaseLegDetail, ExtensionAsk } from '../../api/client'
import { useAction } from '../../app/cache'
import { askForMoreTime, withdrawMoreTime } from '../../app/store/actions'
import {
  askLine,
  askNote,
  askWord,
  EMPTY_MORE_TIME,
  earliestAsk,
  latestAsk,
  moreTimeProblem,
  type MoreTimeForm,
} from '../../domain/more-time'
import { formatDate } from '../../lib/format'
import {
  Eyebrow,
  Field,
  FieldMsg,
  FORM,
  Input,
  LinkButton,
  PillButton,
  Status,
  useForm,
  useSheet,
  useToast,
  type SheetCtl,
} from '../../ui'

export function MoreTime({ leg }: { leg: CaseLegDetail }) {
  const sheet = useSheet()
  const toast = useToast()
  const ask = useAction((body: MoreTimeForm) => askForMoreTime(leg.id, body), { invalidate: [] })
  const withdraw = useAction((id: string) => withdrawMoreTime(id), { invalidate: [] })

  const offer = leg.extension
  const latest = latestAsk(leg.extensions)
  // Outside a running demo, with nothing ever asked, there is nothing to say.
  if (!offer && !latest) return null

  const onAsk = async (open: Extract<ExtensionAsk, { may: true }>) => {
    const today = new Date().toISOString().slice(0, 10)
    const form = await sheet.open<MoreTimeForm>({
      eyebrow: 'More time',
      title: 'Ask for more time',
      sub: `The allowance ran out on ${formatDate(open.runsTo)}. The matrix names who decides.`,
      body: (ctl) => <MoreTimeBody ctl={ctl} earliest={earliestAsk(open.runsTo, today)} latest={open.latest} />,
      actions: [
        { label: 'Not now', value: null, tone: 'sec' },
        { label: 'Ask for it', value: FORM, tone: 'primary' },
      ],
      validate: (value) => moreTimeProblem(value),
    })
    if (!form) return
    const done = await ask.run({ askedTo: form.askedTo, reason: form.reason.trim() })
    if (done) toast.toast(`Asked. ${done.waitingOn ?? 'The approver'} decides.`)
  }

  const onWithdraw = async (id: string) => {
    const go = await sheet.confirm({
      eyebrow: 'More time',
      question: 'Take the ask for more time back?',
      consequence: 'Whoever it is with stops being asked. It can be asked again.',
      no: 'Keep asking',
      yes: 'Take it back',
    })
    if (!go) return
    const done = await withdraw.run(id)
    if (done) toast.toast('Taken back.')
  }

  const line = latest ? askLine(latest) : null
  const word = latest ? askWord(latest.status) : null
  const note = latest ? askNote(latest) : null

  return (
    <div className="card pad">
      <Eyebrow>More time</Eyebrow>
      {latest && line && word ? (
        <div className="mt-6">
          <div className="chips">
            <Status tone={word.tone}>{word.word}</Status>
            <span>{line.text}</span>
          </div>
          {note ? <p className="small muted mt-6">{note}</p> : null}
          {latest.status === 'PENDING' ? (
            <div className="mt-8">
              <LinkButton quiet onClick={() => void onWithdraw(latest.id)}>
                Take the ask back
              </LinkButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {offer ? (
        offer.may ? (
          <div className="mt-12">
            <PillButton busy={ask.running} onClick={() => void onAsk(offer)}>
              Ask for more time
            </PillButton>
          </div>
        ) : (
          <div className="blocked mt-12">
            <PillButton disabled>Ask for more time</PillButton>
            <span className="r">{offer.why}</span>
          </div>
        )
      ) : null}

      {ask.refusal ? <FieldMsg kind="block" error={ask.refusal} /> : null}
      {withdraw.refusal ? <FieldMsg kind="block" error={withdraw.refusal} /> : null}
    </div>
  )
}

function MoreTimeBody({ ctl, earliest, latest }: { ctl: SheetCtl<MoreTimeForm>; earliest: string; latest: string }) {
  const form = useForm<MoreTimeForm>(EMPTY_MORE_TIME, [], ctl)
  return (
    <>
      <Field label="Run it to">
        <Input
          type="date"
          min={earliest}
          max={latest.slice(0, 10)}
          value={form.values.askedTo}
          onChange={(askedTo) => form.set({ askedTo })}
        />
      </Field>
      <p className="small muted mt-6">The latest is {formatDate(latest)}: DIMS raises the return itself after that.</p>
      <Field label="Why it needs longer">
        <Input
          multiline
          value={form.values.reason}
          placeholder="What the customer still has to do with it."
          onChange={(reason) => form.set({ reason })}
        />
      </Field>
    </>
  )
}
