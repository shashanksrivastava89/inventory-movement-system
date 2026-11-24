/**
 * More time on an overrun demo, decided.
 *
 * One column, phone width, like the approval it sits beside: the person the
 * matrix names reads it where the notice lands. Everything the decision needs
 * is on the page — the instrument, where it is, how long it has had, how much
 * longer is asked and why, and the auto-return that bounds it — because the
 * approver's persona cannot open the case behind it.
 *
 * Granting adds the days to the demo's allowance; refusing says why, and the
 * person who asked is told either way. Nothing is granted by default.
 */

import { useAction, useReadNoticesAbout } from '../../app/cache'
import { decideMoreTime } from '../../app/store/actions'
import { useExtension } from '../../app/store/hooks'
import { DocumentTitle, Link, useParam } from '../../app/router'
import { paths } from '../../app/routes'
import { waited } from '../../domain/approvals'
import { askNote, askWord, howMuchLonger } from '../../domain/more-time'
import { formatDate } from '../../lib/format'
import {
  AskRow,
  Cta,
  Eyebrow,
  FieldMsg,
  H1,
  PillButton,
  Opening,
  Status,
  Sub,
  Tag,
  useSheet,
  useToast,
} from '../../ui'

export function Extension() {
  const id = useParam('extensionId')
  const toast = useToast()
  const sheet = useSheet()
  const shown = useExtension(id || null)
  useReadNoticesAbout('DemoExtension', id || null)

  const decide = useAction((decision: 'GRANT' | 'REFUSE', note?: string) => decideMoreTime(id, decision, note), {
    invalidate: [],
    done: (result) =>
      toast.toast(
        result.status === 'GRANTED'
          ? `Granted. ${result.requestor} is told.`
          : `Refused. ${result.askedBy} is told why.`,
      ),
  })

  const ask = shown.data
  if (!ask) {
    if (!shown.error) return <Opening />
    return (
      <div className="pane">
        <H1>That ask for more time could not be opened.</H1>
        <Sub>{shown.error.message}</Sub>
      </div>
    )
  }

  const grant = async () => {
    const note = await sheet.askText({
      eyebrow: 'Grant it',
      title: `Grant ${ask.days} more days?`,
      sub: `The demo may then run to ${formatDate(ask.askedTo)}.`,
      placeholder: 'Anything they should know, if you want to say.',
      action: 'Grant it',
      back: 'Keep deciding',
      multiline: true,
    })
    if (note === null) return
    await decide.run('GRANT', note.trim() || undefined)
  }

  const refuse = async () => {
    const note = await sheet.askText({
      eyebrow: 'Refuse it',
      title: 'Refuse more time?',
      sub: 'The demo stays past its allowance, and the instrument should come back.',
      placeholder: 'Why not.',
      action: 'Refuse it',
      back: 'Keep deciding',
      requiredMessage: 'Say why, so the person who asked knows what to do instead.',
      multiline: true,
    })
    if (!note) return
    await decide.run('REFUSE', note)
  }

  const word = askWord(ask.status)
  const note = askNote({ status: 'PENDING', reason: ask.reason, decisionNote: null })
  const decisionNote = ask.status === 'PENDING' ? null : askNote(ask)

  return (
    <div className="pane">
      <DocumentTitle detail={ask.instrument} />
      <Eyebrow>
        <Link href={paths.approvals()}>More time</Link> · {ask.caseRef}
      </Eyebrow>
      <H1>{ask.instrument}</H1>
      <Sub>
        for {ask.requestor} · {ask.categoryName} · asked by {ask.askedBy}
      </Sub>

      <div className="chips mt-16">
        <Status tone={word.tone}>{word.word}</Status>
        <Tag tone="grey" icon="building">
          {ask.city ? `${ask.city} · ${ask.customer}` : ask.customer}
        </Tag>
        {ask.status === 'PENDING' ? (
          <Tag tone="yellow" icon="clock">
            waiting {waited(ask.ageHours)}
          </Tag>
        ) : null}
      </div>

      <div className="card pad mt-20">
        <div>
          <AskRow question="Asked for">{howMuchLonger(ask)}</AskRow>
          <AskRow question="Why">{note ?? '—'}</AskRow>
          <AskRow question="The allowance ran out">{formatDate(ask.runsTo)}</AskRow>
          <AskRow question="Days out so far">
            {ask.allowanceDays ? `${ask.elapsedDays} days, against an allowance of ${ask.allowanceDays}` : `${ask.elapsedDays} days`}
          </AskRow>
          <AskRow question="DIMS raises the return">{ask.latest ? formatDate(ask.latest) : '—'}</AskRow>
          <AskRow question="The 180-day limit">{ask.statutoryDueDate ? formatDate(ask.statutoryDueDate) : '—'}</AskRow>
          {ask.status !== 'PENDING' ? (
            <AskRow question={ask.status === 'WITHDRAWN' ? 'Withdrawn' : 'Decided by'}>
              {[ask.decidedBy, ask.decidedAt ? formatDate(ask.decidedAt) : null, decisionNote]
                .filter(Boolean)
                .join(' · ') || '—'}
            </AskRow>
          ) : null}
        </div>
      </div>

      {ask.yours ? (
        <div className="foot">
          <Cta busy={decide.running} onClick={() => void grant()}>
            Grant it
          </Cta>
          <PillButton kind="outline" onClick={() => void refuse()}>
            Refuse it
          </PillButton>
          <span className="kbd">Adds the days to the demo&apos;s allowance.</span>
        </div>
      ) : ask.status === 'PENDING' ? (
        <p className="why mt-16">{`This is for ${ask.waitingOn ?? 'the person the matrix names'} to decide.`}</p>
      ) : null}

      {decide.refusal ? <FieldMsg kind="block" error={decide.refusal} /> : null}
    </div>
  )
}
