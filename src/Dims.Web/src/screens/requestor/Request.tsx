/**
 * One booking, from the side of the person who asked for it.
 *
 * Two journeys drawn in their own words — Forward and Return — the one thing
 * they can do next, the papers, and the form as it was sent. No leg status, no
 * case reference, no challan number: a salesperson who has to ask what a word
 * means has been handed somebody else's screen.
 *
 * Every act happens in a sheet with two verbs and one line saying what the
 * verb does. A refusal is the API's own sentence, printed beside the button
 * that was pressed rather than reworded into ours.
 */

import { useEffect, useRef, useState } from 'react'
import { dims, type CaseDetail, type LegAction, type RequestSummary } from '../../api/client'
import { useAction, useCaseActions, useCategories, useReadNoticesAbout, useResource } from '../../app/cache'
import { useCase } from '../../app/store/hooks'
import { Link, navigate, useParam, useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import { caseSpeaksFor, footActions, movedOnFrom, returnStarted, stateSentence } from '../../domain/requestor'
import { JourneyHead } from '../shared/JourneyHead'
import { clockRows, journeyStops } from '../../domain/journey-stops'
import { stageOfLeg, stageOfRequest, type StageFacts } from '../../domain/stage'
import { toldSchedule } from '../../domain/told'
import { carrierName, shortPlaceName } from '../../domain/journey/names'
import { liveLeg } from '../../domain/journey/legs'
import { waitsOnTheHolder } from '../../domain/desk'
import { legsOf } from '../../domain/journey/legs'
import { formatDate } from '../../lib/format'
import { PRINT_HIDE, PRINT_ME, printDocument } from '../../lib/print'
import { legIdFor } from '../../domain/journey/nextStep'
import {
  addCaseNumber,
  cloneRequest,
  confirmArrival,
  finishDemo,
  logEngineerCall,
  recordReturnDispatch,
  sendAgain,
} from '../../app/store/actions'
import { noon, useHolderSheets } from '../shared/HolderSheets'
import { requestEditOf, sendAgainProblem, type RequestForm } from '../../domain/request-edit'
import { ApprovalChain } from '../../ui/Chain'
import { RequestFieldsBody } from '../shared/RequestFields'
import { MoreTime } from '../shared/MoreTime'
import { saidAfterFinishing, type NextPlace } from '../../domain/requestor'
import {
  Chips,
  ClockTable,
  Cta,
  driveOff,
  Eyebrow,
  Field,
  FieldMsg,
  FORM,
  H1,
  Input,
  LinkButton,
  MissingPapers,
  NextStep,
  Opening,
  paceOf,
  PillButton,
  StagePill,
  Sub,
  useSheet,
  useToast,
  type SheetCtl,
} from '../../ui'
import { RequestCard } from '../shared/RequestCard'
import { DocumentTitle } from '../../app/router'

/** What this screen knows how to ask for. Anything else is the desk's. */
const HANDLED = new Set([
  'CONFIRM_DELIVERY',
  'RECORD_INSTALLATION',
  'LOG_SERVICE_CALL',
  'LOG_DEINSTALL_CALL',
  'RELEASE_FOR_MOVE',
  'RECORD_DEINSTALLATION',
  // The number Case Log India sent back, for a call logged without one.
  'ADD_CASE_NUMBER',
  // Not REQUEST_RETURN. Raising the trip home is a movement, and a requestor
  // never starts one — they say the demo is finished and where it should go,
  // and Sales Admin raises it. The API refuses them too, not just this screen.
  //
  // RECORD_RETURN_DISPATCH, not CONFIRM_DISPATCH: that is the name the table
  // gives the holder's dispatch, and while this set said the other one the
  // button vanished the moment it became possible — shown while blocked,
  // dropped once runnable — so the desk recorded Sheila's return for him.
  'RECORD_RETURN_DISPATCH',
])

interface Answer {
  at?: string | undefined
  note?: string | undefined
  workOrder?: string | undefined
  outAlready?: boolean | undefined
  /** The number on the slip the carrier hands over, when there is one yet. */
  waybill?: string | undefined
  /** Where it goes next, answered in the same breath as "I am done". */
  next?: NextPlace | undefined
  /** The day the demo finished, and the day the engineer took it out, where not today. */
  finishedOn?: string | undefined
  outOn?: string | undefined
}

/**
 * Where the booking is, in the words every screen says: its movement's, once
 * the case speaks for it; its own before.
 */
function rowFacts(request: RequestSummary, one: CaseDetail | undefined, allowance: number | null, now: Date): StageFacts | null {
  const live = one ? liveLeg(one.legs) : undefined
  if (one && live) return stageOfLeg(live, one, { allowanceDays: allowance, now })
  return stageOfRequest(request, now, { allowanceDays: allowance })
}



export function Request() {
  const id = useParam('id')
  const sheet = useSheet()
  const toast = useToast()
  const holder = useHolderSheets()
  const route = useRoute()
  /** The sheet a card or a mail asked for (`?do=`), opened once when the acts have arrived. */
  const opened = useRef<string | null>(null)
  const doIt = useRef<((what: string) => void) | null>(null)
  const doing = route.query.get('do')
  useEffect(() => {
    if (!doing || opened.current === doing || !doIt.current) return
    opened.current = doing
    doIt.current(doing)
    route.setQuery({ do: null })
  })

  const detail = useResource(id ? `request:${id}` : null, () => dims.request(id))
  const categories = useCategories()

  const request = detail.data
  /**
   * The case behind this request, asked for by id once the request names one.
   *
   * It used to come out of the whole case list — every case this person could
   * see, to find the one their own request points at.
   */
  const theCase = useCase(request?.demoCaseId ?? null)
  useReadNoticesAbout('DemoRequest', id || null)
  useReadNoticesAbout('DemoCase', request?.demoCaseId ?? null)
  // An onward booking names its case before it has a movement; until its approval it is a booking.
  const one = request && caseSpeaksFor(request) ? (theCase.data ?? undefined) : undefined
  const legs = legsOf(one)
  const actions = useCaseActions(one?.id ?? null)


  const [busy, setBusy] = useState<string | null>(null)
  const act = useAction(
    async (job: () => Promise<unknown>) => {
      await job()
      return true
    },
    { invalidate: ['cases', 'requests', 'actions:', 'request:'] },
  )

  if (!request) {
    if (!detail.error) return <Opening />
    return (
      <div className="pane">
        <H1>That request could not be opened.</H1>
        <Sub>{detail.error.message}</Sub>
      </div>
    )
  }

  const purpose = categories.data?.find((one_) => one_.name === request.categoryName)
  const allowance = purpose?.legMaxDurationDays ?? null
  // Case Log India is asked about four purposes; the arrival asks for its number on those.
  const needsCaseLog = purpose?.needsCaseLog ?? false
  const plugAndPlay = one?.requiresInstallation === false
  const line = request.lines[0]
  const more = request.lines.length - 1
  const today = new Date().toISOString().slice(0, 10)

  /*
   * Once somebody else's booking has taken it on, the live movement is theirs:
   * this page offers none of its acts, and says the one thing still owed here
   * — handing the box to the carrier while it stands with this person.
   */
  const movedOn = movedOnFrom(request, legs.live)
  const handingOver = movedOn && legs.live ? waitsOnTheHolder(legs.live) === 'handOver' : false
  const offered = movedOn
    ? []
    : (actions.data?.[legs.live?.id ?? ''] ?? []).filter(
        (action) => action.actor === 'HOLDER' && (HANDLED.has(action.trigger) || action.blockedReason !== null),
      )

  /** `said` is a function where the sentence depends on what came back. */
  const run = async (trigger: string, job: () => Promise<unknown>, said: string | (() => string)) => {
    setBusy(trigger)
    const done = await act.run(job)
    setBusy(null)
    if (done) {
      const pace = paceOf(trigger)
      if (pace) void driveOff(pace)
      detail.refresh()
      toast.toast(typeof said === 'function' ? said() : said)
    }
  }

  const onAct = async (action: LegAction) => {
    const leg = legs.live
    if (!leg) return
    act.clear()

    switch (action.trigger) {
      case 'CONFIRM_DELIVERY': {
        const answer = await holder.askArrival({ plugAndPlay, askCaseNumber: needsCaseLog && !leg.serviceCaseNumber })
        if (!answer) return
        await run(
          action.trigger,
          () => confirmArrival(leg.id, answer.at, answer.serviceCaseNumber, answer.installedOn),
          plugAndPlay || answer.installedOn ? 'Arrived. Your demo window has started.' : 'Arrived. Record the installation next.',
        )
        return
      }

      case 'RECORD_INSTALLATION': {
        const answer = await sheet.open<Answer>({
          eyebrow: 'Installation',
          title: 'When was it installed?',
          sub: 'Starts your demo window. Back by is set from this date.',
          body: (ctl) => <InstallBody ctl={ctl} today={today} />,
          actions: [
            { label: 'Not yet', value: null, tone: 'sec' },
            { label: 'Record it', value: FORM, tone: 'primary' },
          ],
          validate: (value) => (value?.at ? null : 'Pick the date it was installed.'),
        })
        if (!answer?.at) return
        const on = noon(answer.at)
        const order = answer.workOrder?.trim() ?? ''
        await run(
          action.trigger,
          () => dims.recordInstallation(leg.id, { at: on, ...(order ? { workOrderNumber: order } : {}) }),
          'Installed. Your demo window has started.',
        )
        return
      }

      /**
       * Both calls, through one door.
       *
       * An engineer books through the same queue at each end of a demo, and the
       * composer already knows which it is composing — it reads the leg. Only
       * the number is recorded separately, because each booking comes back with
       * its own.
       */
      case 'LOG_SERVICE_CALL':
      case 'LOG_DEINSTALL_CALL': {
        const takingItOut = action.trigger === 'LOG_DEINSTALL_CALL'
        const target = legIdFor(action, leg.id)
        const answer = await holder.askCaseLog({ legId: target, takingItOut })
        if (!answer) return
        const number = answer.serviceCaseNumber
        await run(
          action.trigger,
          () => logEngineerCall({ legId: target, takingItOut, ...(number ? { serviceCaseNumber: number } : {}) }),
          number ? `Case ${number} recorded.` : 'Logged. Add the case number when it comes back.',
        )
        return
      }

      case 'ADD_CASE_NUMBER': {
        const number = await holder.askCaseNumber()
        if (!number) return
        await run(action.trigger, () => addCaseNumber(leg.id, number), `Case ${number} recorded.`)
        return
      }

      /**
       * One act, one question.
       *
       * It used to be two decisions — "Demo finished", then later "Send it
       * home" — and a two-step mental model the process does not need the
       * requestor to hold. From their side it is one moment with one question:
       * are you done, and does it go home or does somebody else want it.
       *
       * The old sheet also had two buttons reading "Not yet": one meaning "the
       * engineer has not taken it out" and one meaning "I have changed my
       * mind". Same words, same sheet, opposite consequences.
       */
      case 'RELEASE_FOR_MOVE': {
        const answer = await sheet.open<Answer>({
          eyebrow: 'Demo finished',
          title: 'Finish the demo',
          sub: 'Say the demo is done; Sales Admin books the collection.',
          body: (ctl) => (
            <FinishBody
              ctl={ctl}
              installed={Boolean(legs.forward?.installedAt && !legs.forward?.deInstalledAt)}
              today={today}
              since={(legs.forward?.installedAt ?? legs.forward?.deliveredAt ?? '').slice(0, 10)}
            />
          ),
          actions: [
            { label: 'Keep it on demo', value: null, tone: 'sec' },
            { label: 'Finish the demo', value: FORM, tone: 'primary' },
          ],
          validate: (value) =>
            !value?.finishedOn ? 'Say the day it finished.' : !value.next ? 'Say where it goes next.' : null,
        })
        if (!answer?.next) return

        const where = answer.next
        const note = [where === 'onward' ? 'Somebody else wants it.' : '', answer.note?.trim() ?? '']
          .filter(Boolean)
          .join(' ')
        const outcome = { engineerAsked: false }

        await run(
          action.trigger,
          async () => {
            const done = await finishDemo({
              legId: leg.id,
              where,
              ...(note ? { note } : {}),
              ...(answer.finishedOn ? { finishedOn: noon(answer.finishedOn) } : {}),
              ...(answer.outOn ? { deInstalledOn: noon(answer.outOn), alreadyOut: true } : {}),
            })
            outcome.engineerAsked = done.engineerAsked
          },
          () => saidAfterFinishing(where, outcome),
        )
        return
      }

      /**
       * The one dispatch a requestor records.
       *
       * They are the person standing next to the box when the carrier takes it
       * away, and recording what you watched happen is not starting a movement.
       * Waiting for the desk to type it is how a return sits unrecorded for a
       * week while the statutory clock runs.
       *
       * The waybill is optional here: it arrives on a slip, sometimes later,
       * and refusing the whole dispatch for want of a number would leave the
       * date wrong instead — which is the fact that matters.
       */
      case 'RECORD_RETURN_DISPATCH': {
        const answer = await sheet.open<Answer>({
          eyebrow: 'Collected',
          title: 'When did the carrier take it?',
          sub: 'Chennai stops the clock when it arrives.',
          body: (ctl) => <CollectedBody ctl={ctl} today={today} />,
          actions: [
            { label: 'Not yet', value: null, tone: 'sec' },
            { label: 'Record it', value: FORM, tone: 'primary' },
          ],
          validate: (value) => (value?.at ? null : 'Pick the date it was collected.'),
        })
        if (!answer?.at) return
        await run(
          action.trigger,
          () =>
            recordReturnDispatch({
              legId: leg.id,
              at: noon(answer.at ?? ''),
              ...(answer.waybill?.trim() ? { waybill: answer.waybill.trim() } : {}),
            }),
          'Recorded. Chennai will confirm when it lands.',
        )
        return
      }

      case 'RECORD_DEINSTALLATION': {
        const answer = await sheet.open<Answer>({
          eyebrow: 'De-installation',
          title: 'When was it taken out?',
          sub: 'Sales Admin can book the pickup once it is out.',
          body: (ctl) => <WhenBody ctl={ctl} label="Date it came out" today={today} />,
          actions: [
            { label: 'Not yet', value: null, tone: 'sec' },
            { label: 'Record it', value: FORM, tone: 'primary' },
          ],
          validate: (value) => (value?.at ? null : 'Pick the date it came out.'),
        })
        if (!answer?.at) return
        const outOn = noon(answer.at)
        await run(
          action.trigger,
          () => dims.recordDeInstallation(legIdFor(action, leg.id), outOn),
          'Recorded. Sales Admin can book the pickup.',
        )
        return
      }

      default:
        return
    }
  }

  const onAttach = async (documentTypeCode: string, file: File) => {
    const forward = legs.forward
    if (!forward) return
    await run(documentTypeCode, () => dims.attachToLeg(forward.id, documentTypeCode, file), `${file.name} attached.`)
  }

  const foot = footActions(request, one)
  const now = new Date()
  const facts = rowFacts(request, one, allowance, now)
  const stops = one && facts
    ? journeyStops({ one, facts, reader: 'requester', requestedAt: request.createdAt, approvedBy: request.approver, allowanceDays: allowance, now })
    : []
  const clocks = one ? clockRows({ one, allowanceDays: allowance, reader: 'requester', now }) : []
  const told = one && facts ? toldSchedule({ one, facts, now, sent: theCase.data?.told ?? [] }) : []
  const live = legs.live ?? legs.forward ?? null
  const courier = live ? carrierName(live.carrierCode) : ''
  // What it is and whose: "DG-600 AutoGen dPCR · for Crescent Hospital, Gurgaon".
  const whose = [shortPlaceName(request.shipTo?.name ?? request.customer), request.shipTo?.city ?? request.city]
  const what = `${line?.description ?? request.requestRef}${more > 0 ? ` + ${more} more` : ''}`
  const headline = `${what} · for ${whose.filter(Boolean).join(', ')}`

  /** The holder's acts, found by their trigger in what the table offers now. */
  const offeredAct = (trigger: string) => offered.find((action) => action.trigger === trigger && action.blockedReason === null)
  const openAct = (trigger: string) => {
    const action = offeredAct(trigger)
    if (action) void onAct(action)
    return Boolean(action)
  }
  const toMoreTime = () => document.getElementById('more-time')?.scrollIntoView({ behavior: 'smooth', block: 'center' })

  const onDelete = async () => {
    const go = await sheet.confirm({
      eyebrow: 'Delete this draft',
      question: 'Delete this draft?',
      consequence: 'Nobody has seen it. This cannot be undone.',
      no: 'Keep it',
      yes: 'Delete the draft',
      danger: true,
    })
    if (!go) return
    setBusy('delete')
    const done = await act.run(() => dims.deleteDraft(request.id))
    setBusy(null)
    if (done) {
      toast.toast('Draft deleted.')
      navigate(paths.requests(), { replace: true })
    }
  }

  /*
   * Answering a send-back: what they were asked to change, and a sentence
   * saying what changed — the people who see it next saw it before.
   */
  const onSendAgain = async () => {
    const form = await sheet.open<RequestForm>({
      eyebrow: 'Sent back',
      title: 'Change it and send it again',
      sub: request.sentBack?.reason ? `“${request.sentBack.reason}”` : 'It goes round again, from the start.',
      body: (ctl) => <RequestFieldsBody ctl={ctl} request={request} askWhatChanged />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Send it again', value: FORM, tone: 'primary' },
      ],
      validate: (value) => sendAgainProblem(value),
    })
    if (!form) return
    await run(
      'sendAgain',
      () => sendAgain(request.id, requestEditOf(request, form), form.changeNote.trim()),
      'Sent again. It goes round from the start.',
    )
  }

  const onWithdraw = async () => {
    const go = await sheet.confirm({
      eyebrow: 'Withdraw it',
      question: `Withdraw ${line?.description ?? 'this request'}?`,
      consequence: request.approver
        ? `${request.approver} is told and the units are freed.`
        : 'The units it claimed are freed.',
      no: 'Keep it',
      yes: 'Withdraw it',
      danger: true,
    })
    if (!go) return
    await run('withdraw', () => dims.withdrawRequest(request.id), 'Withdrawn. The units are free again.')
  }

  const onAskToCancel = async () => {
    const leg = legs.forward
    if (!leg) return
    const why = await sheet.open<string>({
      eyebrow: 'Ask to cancel',
      title: 'Ask Sales Admin to cancel?',
      sub: 'Nothing moves until they decide.',
      body: (ctl) => <NoteBody ctl={ctl} placeholder="Why, if you want to say." />,
      actions: [
        { label: 'Never mind', value: null, tone: 'sec' },
        { label: 'Send the ask', value: FORM, tone: 'primary' },
      ],
    })
    if (why === null) return
    await run('cancel', () => dims.requestCancellation(leg.id, why.trim() || undefined), 'Sales Admin has the ask.')
  }

  const onCopy = async () => {
    const go = await sheet.confirm({
      eyebrow: 'Clone request',
      question: 'Clone this request?',
      consequence: 'A new draft with everything but the instruments; the papers come too.',
      no: 'Not now',
      yes: 'Clone it',
    })
    if (!go) return
    const made: { id: string | null } = { id: null }
    await run(
      'copy',
      async () => {
        made.id = (await cloneRequest(request.id)).id
      },
      'Cloned. Pick the instruments.',
    )
    if (made.id) navigate(paths.editRequest(made.id, 'what'))
  }


  /** The header's two buttons: the step needed of them, then one they may take. */
  const primary = (() => {
    if (!facts) return null
    switch (facts.key) {
      case 'C1':
      case 'C2':
        return offeredAct('CONFIRM_DELIVERY') ? { label: 'Yes, it arrived', run: () => openAct('CONFIRM_DELIVERY') } : null
      case 'D1':
        return offeredAct('RECORD_INSTALLATION') ? { label: 'Record the installation', run: () => openAct('RECORD_INSTALLATION') } : null
      case 'D2':
      case 'D3':
      case 'D4':
        return offeredAct('RELEASE_FOR_MOVE') ? { label: facts.key === 'D2' ? 'Finish the demo early' : 'Finish the demo', run: () => openAct('RELEASE_FOR_MOVE') } : null
      case 'B5':
        return offeredAct('RECORD_RETURN_DISPATCH') ? { label: 'It has gone', run: () => openAct('RECORD_RETURN_DISPATCH') } : null
      default:
        return offeredAct('RECORD_DEINSTALLATION') ? { label: 'Record the de-installation', run: () => openAct('RECORD_DEINSTALLATION') } : null
    }
  })()
  const secondary =
    facts && (facts.key === 'D3' || facts.key === 'D4') && legs.forward?.extension
      ? { label: 'Request more time', run: toMoreTime }
      : null

  /*
   * A card or a mail opens this page with the sheet it named (`?do=`): a tap
   * there is one tap here. Once, after the movement's acts have arrived.
   */
  const TRIGGER_FOR: Readonly<Record<string, string>> = {
    deliver: 'CONFIRM_DELIVERY',
    install: 'RECORD_INSTALLATION',
    finish: 'RELEASE_FOR_MOVE',
    deinstall: 'RECORD_DEINSTALLATION',
    handover: 'RECORD_RETURN_DISPATCH',
  }
  // Ready once the movement and its acts are in -- or at once, for a booking with no movement yet.
  const ready = !caseSpeaksFor(request) || !request.demoCaseId || (!!theCase.data && !!actions.data)
  doIt.current = ready
    ? (what: string) => {
        if (what === 'time') toMoreTime()
        else if (what === 'clone') void onCopy()
        else if (what === 'upload') document.getElementById('your-papers')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        else if (TRIGGER_FOR[what]) openAct(TRIGGER_FOR[what] ?? '')
      }
    : null

  return (
    <div className="pane">
      <DocumentTitle detail={request.lines[0]?.description ?? request.requestRef} />
      <div className="crumbs">
        <Link href={paths.requests()}>Your requests</Link>
      </div>

      {one && facts ? (
        <JourneyHead
          title={headline}
          refs={[request.requestRef]}
          line={[
            request.categoryName,
            allowance ? `${allowance} days` : null,
            `requested ${formatDate(request.createdAt)}`,
            request.approver ? `approved by ${request.approver}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
          facts={facts}
          reader="requester"
          when={facts.detail}
          actions={
            <>
              {primary ? (
                <Cta busy={busy !== null} onClick={primary.run}>
                  {primary.label}
                </Cta>
              ) : null}
              {secondary ? <PillButton onClick={secondary.run}>{secondary.label}</PillButton> : null}
            </>
          }
          from={{ place: live?.fromCity ?? 'Chennai', line: shortPlaceName(live?.from) || 'Acme demo room' }}
          to={{ place: live?.toCity ?? request.shipTo?.city ?? request.city ?? '', line: shortPlaceName(live?.to ?? request.shipTo?.name ?? request.customer) }}
          how={live?.dispatchedAt ? (live.deliveredAt ? `delivered ${formatDate(live.deliveredAt)}` : [courier, live.dispatchMode?.toLowerCase()].filter(Boolean).join(' · ')) : 'not yet sent'}
          stops={stops}
        />
      ) : (
        <div className="card pad">
          <H1>
            {line?.description ?? request.requestRef}
            {more > 0 ? ` + ${more} more` : ''}
          </H1>
          <Sub>{stateSentence({ request, one, allowanceDays: allowance, clockShown: false })}</Sub>
          {facts ? (
            <div className="chips mt-14">
              <StagePill facts={facts} reader="requester" size="lg" />
            </div>
          ) : null}
        </div>
      )}
      {act.refusal ? <FieldMsg kind="block" error={act.refusal} /> : null}

      {one ? (
        <div className="case-two mt-14">
          {clocks.length ? (
            <ClockTable
              rows={clocks}
              note={live?.installedAt || one.requiresInstallation === false ? 'the earliest of the first two is the date that counts' : 'two of them start at the installation'}
            />
          ) : null}
          <div className="stack-14">
            <section className="card pad told">
              <h2 className="ct-title">What you were told</h2>
              {told.length ? (
                <ul className="toldlist">
                  {told.map((item) => (
                    <li key={item.key} className={item.sent ? 'sent' : ''}>
                      <span>{item.what}</span>
                      <span className="tl-when">{item.when}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="small muted">Nothing yet. You hear from DIMS when something needs you.</span>
              )}
            </section>
            <section className="card pad told" id="your-papers">
              <h2 className="ct-title">Your papers</h2>
              <ul className="toldlist">
                {(request.attachments ?? []).map((paper) => (
                  <li key={paper.id}>
                    <span>{paper.label}</span>
                    <span className="tl-when ok">{`sent ${formatDate(paper.uploadedAt ?? request.createdAt)}`}</span>
                  </li>
                ))}
                {!(request.attachments ?? []).length ? <li className="small muted">None were asked for.</li> : null}
              </ul>
              {returnStarted(request, one) && request.missingReturnDocuments.length > 0 && legs.forward ? (
                <MissingPapers
                  missing={request.missingReturnDocuments}
                  busy={busy}
                  onAttach={(code, file) => void onAttach(code, file)}
                />
              ) : null}
              <span className="small muted">Questions? Sales Admin · sa_india@example.com</span>
            </section>
          </div>
        </div>
      ) : null}

      {offered.length ? (
        <div className="card pad mt-14">
          <Eyebrow>Your steps</Eyebrow>
          <NextStep
            actions={offered}
            viewer="HOLDER"
            onAct={(action) => void onAct(action)}
            busy={busy}
            nothing={
              handingOver
                ? 'The carrier collects it from you. Sales Admin records it once it has gone.'
                : 'Nothing to do here — Sales Admin has it.'
            }
          />
        </div>
      ) : null}

      {/* More time on the demo, while it runs: the matrix names who decides. */}
      {legs.forward ? (
        <div id="more-time">
          <MoreTime leg={legs.forward} />
        </div>
      ) : null}

      <div {...PRINT_ME} className="mt-16">
        <div className="dec-head spread">
          <Eyebrow>The request</Eyebrow>
          <span {...PRINT_HIDE}>
            <PillButton size="sm" kind="soft" onClick={printDocument}>
              Print
            </PillButton>
          </span>
        </div>
        <RequestCard request={request} viewer="REQUESTOR" eyebrow={false} />
        <ApprovalChain request={request} />
      </div>

      <div className="foot">
        {foot.includes('continue') ? <Cta href={paths.editRequest(request.id, 'send')}>Continue</Cta> : null}
        {foot.includes('sendAgain') ? (
          <Cta busy={busy === 'sendAgain'} onClick={() => void onSendAgain()}>
            Change it and send it again
          </Cta>
        ) : null}
        {foot.includes('delete') ? (
          <LinkButton quiet onClick={() => void onDelete()}>
            Delete this draft
          </LinkButton>
        ) : null}
        {foot.includes('withdraw') ? (
          <LinkButton quiet onClick={() => void onWithdraw()}>
            Withdraw this request
          </LinkButton>
        ) : null}
        {foot.includes('cancel') ? (
          <LinkButton quiet onClick={() => void onAskToCancel()}>
            Something is wrong with it — ask to cancel
          </LinkButton>
        ) : null}
        {/* A declined booking's way on is a changed one: its clone is the page's one button. */}
        {foot.includes('copy') && request.status === 'REJECTED' ? (
          <Cta busy={busy === 'copy'} onClick={() => void onCopy()}>
            Clone request
          </Cta>
        ) : foot.includes('copy') ? (
          <PillButton kind="outline" busy={busy === 'copy'} onClick={() => void onCopy()}>
            Clone request
          </PillButton>
        ) : null}
      </div>
    </div>
  )
}

// ---- what the sheets hold --------------------------------------------------------

function WhenBody({ ctl, label, today }: { ctl: SheetCtl<Answer>; label: string; today: string }) {
  const [at, setAt] = useState(today)
  useEffect(() => {
    ctl.set({ at })
  }, [ctl, at])
  return (
    <Field label={label}>
      <Input type="date" value={at} max={today} onChange={setAt} />
    </Field>
  )
}

function InstallBody({ ctl, today }: { ctl: SheetCtl<Answer>; today: string }) {
  const [at, setAt] = useState(today)
  const [workOrder, setWorkOrder] = useState('')
  useEffect(() => {
    ctl.set({ at, workOrder })
  }, [ctl, at, workOrder])
  return (
    <div className="sheetcol">
      <Field label="Date it was installed">
        <Input type="date" value={at} max={today} onChange={setAt} />
      </Field>
      <Field label="Work order number" optional>
        <Input value={workOrder} onChange={setWorkOrder} placeholder="From the engineer" />
      </Field>
    </div>
  )
}

/**
 * Two answers, and both are things Sales Admin is told (28-Sep): back to
 * Chennai, or on to another customer -- which Sales Admin decides. A requester
 * never starts a movement; the desk that books every collection is the only
 * one that sees what else is on the road.
 */
const WHERE_NEXT: readonly { value: NextPlace; label: string }[] = [
  { value: 'home', label: 'Back to Chennai' },
  { value: 'onward', label: 'On to another customer — Sales Admin decides' },
]

function CollectedBody({ ctl, today }: { ctl: SheetCtl<Answer>; today: string }) {
  const [at, setAt] = useState('')
  const [waybill, setWaybill] = useState('')
  useEffect(() => {
    ctl.set({ at, ...(waybill ? { waybill } : {}) })
  }, [ctl, at, waybill])
  return (
    <div className="sheetcol">
      <Field label="Date it was collected">
        <Input type="date" value={at} onChange={setAt} max={today} />
      </Field>
      <Field label="Waybill number" optional>
        <Input value={waybill} onChange={setWaybill} placeholder="From the slip, if you have it yet." />
      </Field>
    </div>
  )
}

function FinishBody({
  ctl,
  installed,
  today,
  since,
}: {
  ctl: SheetCtl<Answer>
  installed: boolean
  today: string
  /** The day the demo started: it cannot have finished before it. */
  since: string
}) {
  const [where, setWhere] = useState<NextPlace | null>('home')
  const [finishedOn, setFinishedOn] = useState(today)
  const [outOn, setOutOn] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    ctl.set({ finishedOn, note, ...(outOn ? { outOn } : {}), ...(where ? { next: where } : {}) })
  }, [ctl, finishedOn, outOn, note, where])
  return (
    <div className="sheetcol">
      <Field label="Demo finished on" required>
        <Input type="date" value={finishedOn} min={since || undefined} max={today} onChange={setFinishedOn} />
      </Field>
      {installed ? (
        <Field label="Engineer took it out on" optional>
          <Input type="date" value={outOn} min={since || undefined} max={today} onChange={setOutOn} />
          <span className="hint">Leave blank if the engineer has not been yet; Sales Admin books one.</span>
        </Field>
      ) : null}
      <Field label="Where should it go next?" as="group">
        <Chips options={WHERE_NEXT} value={where} onPick={setWhere} />
      </Field>
      <Field label="Note" optional>
        <Input multiline value={note} onChange={setNote} placeholder="Anything Sales Admin should know." />
      </Field>
      <p className="small muted">You get a mail when the carrier is booked: hand the box over with the papers.</p>
    </div>
  )
}

function NoteBody({ ctl, placeholder }: { ctl: SheetCtl<string>; placeholder: string }) {
  const [note, setNote] = useState('')
  useEffect(() => {
    ctl.set(note)
  }, [ctl, note])
  return <Input multiline value={note} onChange={setNote} placeholder={placeholder} />
}
