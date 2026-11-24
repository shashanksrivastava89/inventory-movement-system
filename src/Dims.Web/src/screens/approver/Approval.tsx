/**
 * The decision itself.
 *
 * One column, phone width, because an approver decides from the inbox on a
 * phone and everything else is decoration. The screen this replaces drew a
 * picture of a phone and a mock of the email beside the real thing; both are
 * gone — this page is what lands when the link is followed.
 *
 * Two facts drive the decision and neither exists in today's process: what
 * this requestor already has out, and how long this one has been standing
 * here. Approving is also issuing — the challan is drawn in the same act — so
 * the button says so rather than leaving somebody to discover it afterwards.
 *
 * A FAS cross-check lands here too, and offers what a cross-check can do:
 * pass it on to the desk, correct it while it is theirs, or send it back.
 * Declining a request stays the manager's.
 */

import { dims } from '../../api/client'
import { correctRequest, decideStep, discardCorrections } from '../../app/store/actions'
import { requestEditOf, type RequestForm } from '../../domain/request-edit'
import { ApprovalChain } from '../../ui/Chain'
import { FORM } from '../../ui/Sheet'
import { RequestFieldsBody } from '../shared/RequestFields'
import { useAction, useApprovals, useResource } from '../../app/cache'
import { Link, navigate, useParam } from '../../app/router'
import { paths } from '../../app/routes'
import { exposureWords, unitsTitle, waited } from '../../domain/approvals'
import {
  AskRow,
  Cta,
  driveOff,
  Eyebrow,
  FieldMsg,
  H1,
  LinkButton,
  PillButton,
  Opening,
  Sub,
  Tag,
  useSheet,
  useToast,
} from '../../ui'
import { RequestCard } from '../shared/RequestCard'
import { DocumentTitle } from '../../app/router'

export function Approval() {
  const taskId = useParam('taskId')
  const toast = useToast()
  const sheet = useSheet()
  const tasks = useApprovals()

  const task = tasks.data?.find((row) => row.taskId === taskId) ?? null
  const requestId = task?.requestId ?? null
  const request = useResource(requestId ? `request:${requestId}` : null, () => dims.request(requestId ?? ''))

  const decide = useAction(
    (decision: 'APPROVE' | 'REJECT' | 'PASS' | 'SEND_BACK', reason?: string) => decideStep(taskId, decision, reason),
    {
      invalidate: ['approvals', 'decided', 'requests', 'cases'],
      done: (result) => {
        const who = task?.requestor ?? 'The requestor'
        toast.toast(
          result.decision === 'APPROVE'
            ? result.challanNumber
              ? `Approved. Challan ${result.challanNumber} drawn.`
              : 'Approved and recorded against your name.'
            : result.decision === 'PASS'
              ? 'Passed on to the desk.'
              : result.decision === 'SEND_BACK'
                ? `Sent back. ${who} has been told why.`
                : `Declined. ${who} has been told.`,
        )
        navigate(paths.approvals())
      },
    },
  )
  /** The two decisions that move a booking forward, and the truck that says so once they land. */
  const decideAndDrive = async (decision: 'APPROVE' | 'PASS') => {
    if ((await decide.run(decision)) !== null) void driveOff(decision === 'APPROVE' ? 'send' : 'dash')
  }
  const correct = useAction(correctRequest, { invalidate: ['request:', 'approvals'] })
  const discard = useAction(discardCorrections, { invalidate: ['request:', 'approvals'] })

  if (!task) {
    if (tasks.loading) return <Opening />
    return (
      <div className="pane">
        <H1>This one is no longer yours to decide.</H1>
        <div className="foot">
          <Cta href={paths.approvals()}>See what is waiting</Cta>
        </div>
      </div>
    )
  }

  const exposure = exposureWords(task)
  const worst = task.requestorExposure.worst
  const reviewing = task.level === 'REVIEW'
  const matrix = request.data?.routingMode === 'MATRIX'
  const corrected = (request.data?.corrections.length ?? 0) > 0

  const sendBack = async () => {
    const reason = await sheet.askText({
      eyebrow: 'Send it back',
      title: `Send ${task.requestRef} back?`,
      sub: `${task.requestor} changes it and sends it again; its units are held meanwhile.`,
      placeholder: 'What has to change.',
      action: 'Send it back',
      back: 'Keep deciding',
      requiredMessage: 'Say what has to change, so the person it goes back to knows.',
      multiline: true,
    })
    if (!reason) return
    await decide.run('SEND_BACK', reason)
  }

  const correctIt = async () => {
    const shown = request.data
    if (!shown) return
    const form = await sheet.open<RequestForm>({
      eyebrow: 'Correct it',
      title: `Correct ${task.requestRef}`,
      sub: 'Your changes are kept as corrections, and the desk sees them.',
      body: (ctl) => <RequestFieldsBody ctl={ctl} request={shown} askWhatChanged={false} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Keep these changes', value: FORM, tone: 'primary' },
      ],
    })
    if (!form) return
    const edit = requestEditOf(shown, form)
    if (!Object.keys(edit).length) return
    const done = await correct.run(shown.id, edit)
    if (done !== null) {
      request.refresh()
      toast.toast('Corrected. The desk will see what changed.')
    }
  }

  const discardAll = async () => {
    const shown = request.data
    if (!shown) return
    const go = await sheet.confirm({
      eyebrow: 'Discard corrections',
      question: 'Put it back the way it was sent?',
      consequence: 'Every correction comes off; the trail keeps a note of them.',
      no: 'Keep them',
      yes: 'Discard them',
    })
    if (!go) return
    const done = await discard.run(shown.id)
    if (done !== null) {
      request.refresh()
      toast.toast('Put back the way it was sent.')
    }
  }

  const turnDown = async () => {
    const reason = await sheet.askText({
      eyebrow: 'Decline',
      title: `Decline ${task.requestRef}?`,
      sub: `${task.requestor} is told why and the units are freed.`,
      placeholder: 'What they need to change.',
      action: 'Decline',
      back: 'Keep deciding',
      requiredMessage: 'A reason is required so the requestor knows what to change.',
      multiline: true,
    })
    if (!reason) return
    await decide.run('REJECT', reason)
  }

  return (
    <div className="pane">
      <DocumentTitle detail={task.requestRef} />
      <Eyebrow>
        <Link href={paths.approvals()}>{reviewing ? 'Cross-checks' : 'Approvals'}</Link> · {task.requestRef}
      </Eyebrow>
      <H1>{unitsTitle(task.units, task.requestRef)}</H1>
      <Sub>
        for {task.requestor} · {task.division} · {task.categoryName}
      </Sub>

      <div className="chips mt-16">
        {task.customer ? (
          <Tag tone="grey" icon="building">
            {task.customer}
          </Tag>
        ) : null}
        {/* Customer and ship-to are usually the same party; saying it twice
            reads as two places. */}
        {task.shipTo && task.shipTo !== task.customer ? (
          <Tag tone="grey" icon="building">
            {task.shipTo}
          </Tag>
        ) : null}
        {task.legMaxDurationDays ? (
          <Tag tone="grey" icon="clock">
            {task.legMaxDurationDays} days from installation
          </Tag>
        ) : null}
        <Tag tone="grey" icon="shield">
          {task.statutoryLimitDays}-day GST limit
        </Tag>
        {task.isOnwardLeg ? (
          <Tag tone="blue" icon="swap">
            Onward move
          </Tag>
        ) : null}
        <Tag
          tone={exposure.bad ? 'red' : 'grey'}
          icon={exposure.bad ? 'bang' : 'user'}
          {...(exposure.bad && worst ? { title: `Oldest: ${worst}` } : {})}
        >
          {exposure.text}
        </Tag>
        <Tag tone="yellow" icon="clock">
          waiting {waited(task.ageHours)}
        </Tag>
      </div>

      <div className="mt-20">
        {request.data ? <RequestCard request={request.data} /> : null}
        {request.data ? <ApprovalChain request={request.data} /> : null}

        <div className="card">
          <Eyebrow style={{ padding: '16px 20px 0' }}>The units</Eyebrow>
          <div style={{ padding: '0 20px 8px' }}>
            {task.units.map((unit, index) => (
              <AskRow key={`${unit.serialNumber ?? unit.description}-${index}`} question={unit.description}>
                <span className="small mono muted">
                  {[unit.serialNumber ?? 'no serial', unit.catalogueNumber].filter(Boolean).join(' · ')}
                </span>
              </AskRow>
            ))}
          </div>
        </div>
      </div>

      {reviewing ? (
        <div className="foot">
          <Cta busy={decide.running} onClick={() => void decideAndDrive('PASS')}>
            Pass it on
          </Cta>
          <PillButton kind="outline" onClick={() => void correctIt()}>
            Correct it
          </PillButton>
          {corrected ? (
            <LinkButton quiet onClick={() => void discardAll()}>
              Discard my corrections
            </LinkButton>
          ) : null}
          <PillButton kind="outline" onClick={() => void sendBack()}>
            Send it back
          </PillButton>
          <span className="kbd">Goes to the desk next.</span>
        </div>
      ) : (
        <div className="foot">
          <Cta busy={decide.running} onClick={() => void decideAndDrive('APPROVE')}>
            Approve
          </Cta>
          {matrix ? (
            <PillButton kind="outline" onClick={() => void sendBack()}>
              Send it back
            </PillButton>
          ) : null}
          <PillButton kind="outline" onClick={() => void turnDown()}>
            Decline
          </PillButton>
          <span className="kbd">Draws the challan in the same act.</span>
        </div>
      )}

      {decide.refusal ? <FieldMsg kind="block" error={decide.refusal} /> : null}
      {correct.refusal ? <FieldMsg kind="block" error={correct.refusal} /> : null}
      {discard.refusal ? <FieldMsg kind="block" error={discard.refusal} /> : null}
    </div>
  )
}
