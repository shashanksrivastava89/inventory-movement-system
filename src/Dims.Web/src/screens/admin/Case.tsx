/**
 * One case (28-Sep-2026, the canvas after Jorja's 25-Sep review).
 *
 * It opens on the journey card every journey's page shares: the instrument, the
 * case and its challans, the status in the one vocabulary with the desk's next
 * step beside it, the acts, the trip box and the stepper. Then the three clocks
 * beside what the requester has been told and what can be done for them; then
 * every movement on the case, one row per challan, each opening to its stops --
 * where an earlier stop can be rolled back to; then the record as tabs, with
 * every paper in one zip.
 *
 * Nothing on this page is a desk -- the movement page is the desk, and every
 * movement row is the way to it.
 */

import { Fragment, useState } from 'react'
import { dims, type LegAction, type LegSummary } from '../../api/client'
import { useAction, useCaseActions, useCategories, useChaseFor, useReadNoticesAbout, useRequestsForCase, useResource } from '../../app/cache'
import { useCase, useCaseHistory } from '../../app/store/hooks'
import { useSession } from '../../app/session'
import { chaseMail, confirmArrival, docketBundle, withdrawOnward } from '../../app/store/actions'
import { saveBlob } from '../../lib/saveBlob'
import { pendingOnwardLine, pendingOnwardOf } from '../../domain/onward'
import { useHolderSheets } from '../shared/HolderSheets'
import { RollbackRail } from '../shared/RollBack'
import { JourneyHead } from '../shared/JourneyHead'
import { Link, navigate, useParam } from '../../app/router'
import { paths } from '../../app/routes'
import {
  canCloseCase,
  cancelledLine,
  chaseKinds,
  chaseLabel,
  hopLine,
  isCancelledLeg,
  isClosed,
  legDates,
  legHeadline,
  liveOpenLeg,
  PICK_A_WRITE_OFF_REASON,
  WRITE_OFF_NEEDS_FINANCE,
  WRITE_OFF_REASONS,
  type WriteOffReason,
} from '../../domain/cases'
import { legIdFor, verbFor, deriveNextStep } from '../../domain/journey/nextStep'
import { carrierName, firstNameOf, shortPlaceName } from '../../domain/journey/names'
import { railForLeg, releaseBehind } from '../../domain/journey/stations'
import { stopRows } from '../../domain/journey/stops'
import { clockRows, journeyStops } from '../../domain/journey-stops'
import { stageOfLeg } from '../../domain/stage'
import { tabOfJob } from '../../domain/desk-home'
import { withTheRest } from '../../domain/today'
import { toldSchedule } from '../../domain/told'
import { formatDate, formatDateTime } from '../../lib/format'
import { DocumentTitle } from '../../app/router'
import {
  Check,
  Chips,
  ClockTable,
  CopyMail,
  Cta,
  driveOff,
  EmptyState,
  Eyebrow,
  Field,
  FieldMsg,
  FORM,
  Icon,
  Input,
  LinkButton,
  MissingPapers,
  Opening,
  Page,
  Papers,
  PillButton,
  Rail,
  StagePill,
  Tabs,
  Tag,
  TonePill,
  TruckLoader,
  useSheet,
  useTab,
  useToast,
  type SheetCtl,
} from '../../ui'
import type { RailPaper, RailStop } from '../../ui'
import { useForm } from '../../ui'
import { RequestCard } from '../shared/RequestCard'

/** Everything a write on this page can stale. */
const TOUCHED = ['cases', 'requests', 'actions:', 'case:', 'caseDocs:', 'chase']

/**
 * Doing the holder's part for them, when they cannot.
 *
 * Each takes the leg the action is *recorded against*, which is not always the
 * leg it was offered on — see `legIdFor`. A trigger with no call here is never
 * offered as a pill, so a button on this page always does something.
 */
const ON_THEIR_BEHALF: Readonly<Record<string, (legId: string) => Promise<unknown>>> = {
  RECORD_INSTALLATION: (legId) => dims.recordInstallation(legId),
  RECORD_DEINSTALLATION: (legId) => dims.recordDeInstallation(legId),
  RELEASE_FOR_MOVE: (legId) => dims.release(legId),
}

/*
 * Asked in a sheet rather than confirmed: the arrival has a date and, for a
 * purpose with a case log, a number — and it used to be recorded as today.
 */
const BY_SHEET: ReadonlySet<string> = new Set(['CONFIRM_DELIVERY'])

interface WriteOffDraft {
  reasonCode: WriteOffReason | null
  note: string
  financeNotified: boolean
}

/** How a movement that is over ended, as its row says it. */
function outcomeOf(each: LegSummary): string {
  if (each.grnRecordedAt) return 'Received at Chennai'
  if (each.installedAt) return 'Delivered · installed'
  if (each.deliveredAt) return 'Delivered'
  if (each.dispatchedAt) return 'Dispatched'
  return 'Moved on'
}

export function Case() {
  const id = useParam('id')
  const detail = useCase(id || null)
  const requests = useRequestsForCase(id || null)
  // Opening the case is as clear a signal as pressing the notice in the panel.
  useReadNoticesAbout('DemoCase', id || null)
  const actions = useCaseActions(id || null)
  const filed = useResource(id ? `caseDocs:${id}` : null, () => dims.caseDocuments(id))
  const history = useCaseHistory(id || null)
  // Its own row of the board, not the board: 30 KB of other cases on every case page.
  const chase = useChaseFor(id)
  const categories = useCategories()

  const sheet = useSheet()
  const toast = useToast()
  const session = useSession()
  const [showCancelled, setShowCancelled] = useState(false)
  const [allHistory, setAllHistory] = useState(false)
  const [record, openRecord] = useTab('request')
  /** Movements somebody has opened to their stops. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [attaching, setAttaching] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [bundling, setBundling] = useState(false)

  const one = detail.data
  const leg = one ? (liveOpenLeg(one.legs) ?? null) : null
  const legActions = leg ? (actions.data?.[leg.id] ?? []) : []
  const flagged = (chase.data?.rows ?? []).find((row) => row.caseId === id) ?? null
  const who = one?.requestor ?? 'them'

  const sendHome = useAction(() => dims.requestReturn(leg?.id ?? ''), {
    invalidate: TOUCHED,
    done: (result) => {
      toast.toast(
        result.challanNumber
          ? `Return raised. Challan ${result.challanNumber} drawn — book the pickup.`
          : `Return raised. ${result.challanBlockedOn ?? 'The challan is still to draw.'}`,
      )
      navigate(paths.move(result.returnLegId))
    },
  })

  const shut = useAction(() => dims.closeCase(id), {
    invalidate: TOUCHED,
    done: (result) => toast.toast(`${result.caseRef} is closed.`),
  })

  /*
   * An onward booking waiting on this case. Until it is approved there is no
   * movement to show, and the case used to say nothing at all.
   */
  const onward = pendingOnwardOf(requests.data ?? [])
  const takeBack = useAction(withdrawOnward, { invalidate: TOUCHED })
  const onTakeBack = async () => {
    if (!onward) return
    const draft = onward.status === 'DRAFT'
    const sure = await sheet.confirm({
      eyebrow: onward.requestRef,
      question: draft ? 'Delete this onward booking?' : 'Withdraw this onward booking?',
      consequence: draft
        ? 'Nobody has seen it yet. The case can go on or home again.'
        : 'Its reviewers and approver are told. The case can go on or home again.',
      yes: draft ? 'Delete it' : 'Withdraw it',
      no: 'Keep it',
    })
    if (!sure) return
    const done = await takeBack.run(onward)
    if (done !== null) toast.toast(draft ? `${onward.requestRef} deleted.` : `${onward.requestRef} withdrawn.`)
  }

  const forThem = useAction(
    (action: LegAction) =>
      (ON_THEIR_BEHALF[action.trigger] ?? (() => Promise.resolve(null)))(legIdFor(action, leg?.id ?? '')),
    { invalidate: TOUCHED, done: () => toast.toast(`Recorded for ${who}.`) },
  )
  const arrived = useAction(
    (input: { legId: string; at: string; serviceCaseNumber?: string | undefined; installedOn?: string | undefined }) =>
      confirmArrival(input.legId, input.at, input.serviceCaseNumber, input.installedOn),
    { invalidate: TOUCHED, done: () => toast.toast(`Recorded for ${who}.`) },
  )
  const sheets = useHolderSheets()

  const remind = useAction(
    (kind: string) => dims.followUp(id, { kind, ...(leg ? { legId: leg.id } : {}) }),
    {
      invalidate: TOUCHED,
      done: (result) => toast.toast(`Reminder sent. ${result.totalOnThisCase} on this case.`),
    },
  )

  const attach = useAction((code: string, file: File) => dims.attachToLeg(leg?.id ?? '', code, file), {
    invalidate: TOUCHED,
    done: () => toast.toast('Paper attached.'),
  })

  const writeOff = useAction(
    (body: { reasonCode: string; note?: string; financeNotified: boolean }) => dims.writeOffCase(id, body),
    {
      invalidate: TOUCHED,
      done: (result) => {
        const gone = withTheRest(one?.unitLabel ?? 'The unit', result.units.length)
        toast.toast(`${result.caseRef} closed. ${gone} written off at ${result.lastKnownPlace}.`)
        navigate(paths.cases())
      },
    },
  )

  if (!one) {
    if (detail.loading) return <Opening />
    return (
      <Page head="That case is not here.">
        <EmptyState>The link may be old, or the case may belong elsewhere.</EmptyState>
      </Page>
    )
  }

  const now = new Date()
  const purpose = categories.data?.find((each) => each.name === one.categoryName)
  const allowance = purpose?.legMaxDurationDays ?? null
  const facts = leg ? stageOfLeg(leg, one, { onward, allowanceDays: allowance, now }) : null
  const booking = [...(requests.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  const stops = facts
    ? journeyStops({
        one,
        facts,
        reader: 'desk',
        requestedAt: booking?.createdAt ?? null,
        approvedBy: one.legs.find((each) => each.direction === 'FORWARD')?.approvedBy ?? null,
        allowanceDays: allowance,
        now,
      })
    : []
  const clocks = clockRows({ one, allowanceDays: allowance, reader: 'desk', now })

  const homeward = legActions.find((action) => action.trigger === 'REQUEST_RETURN') ?? null
  const onwardAct = legActions.find((action) => action.trigger === 'RAISE_ONWARD_LEG') ?? null
  const holder = deriveNextStep(legActions, 'HOLDER')
  const theirs = [...(holder.primary ? [holder.primary] : []), ...holder.alternatives, ...holder.blocked].filter(
    (action) => action.trigger in ON_THEIR_BEHALF || BY_SHEET.has(action.trigger),
  )

  const closeable = canCloseCase(one, leg)
  const open = !isClosed(one)
  const movements = one.legs.filter((each) => !isCancelledLeg(each))
  const cancelled = one.legs.filter(isCancelledLeg)
  const origin = detail.data?.originLocation
  const railFor = (each: LegSummary) => ({
    ...(origin ? { origin } : {}),
    releasedAt: releaseBehind(one.legs, each),
    installs: one.requiresInstallation !== false,
  })
  const kinds = chaseKinds(flagged?.flags ?? [])
  const forward = [...one.legs].reverse().find((each) => each.direction === 'FORWARD' && !isCancelledLeg(each)) ?? null
  const returnRaised = one.legs.some((each) => each.direction === 'RETURN' && !isCancelledLeg(each))
  const returnDue = !!facts && ['D3', 'D4', 'E1'].includes(facts.key) && !returnRaised

  /*
   * A stop on the journey opens to what was recorded there and whatever paper
   * it produced, rather than to the date already printed under it.
   */
  const stopDetail = (each: LegSummary, node: { key: string }): RailStop => {
    const rows = stopRows(node.key, each, { requestor: one.requestor, caseRef: one.caseRef })
    const papers: RailPaper[] = []
    const onThisLeg = (filed.data?.documents ?? []).filter((paper) => paper.legSequence === each.legSequence)
    if ((node.key === 'approved' || node.key === 'challan') && each.challanNumber) {
      papers.push({
        id: `challan:${each.id}`,
        label: each.direction === 'RETURN' ? 'Return challan' : 'Delivery challan',
        fileName: each.challanNumber,
        url: dims.challanPrintUrl(each.id),
        downloadUrl: dims.challanPdfUrl(each.id),
        as: 'page',
      })
    }
    if (node.key === 'pickup' && each.pickupFormDrawn) {
      papers.push({
        id: `pickup:${each.id}`,
        label: 'Pickup request',
        fileName: 'The form sent to the carrier',
        url: dims.pickupFormUrl(each.id),
        as: 'page',
      })
    }
    if (node.key === 'picked' && each.docketSentAt) {
      papers.push({
        id: `docket:${each.id}`,
        label: 'The docket',
        fileName: 'What went with the box',
        url: dims.docketUrl(each.id),
        as: 'page',
      })
    }
    if (node.key === 'requested') {
      for (const paper of onThisLeg.filter((paper) => paper.source === 'REQUEST')) papers.push(paper)
    }
    if (node.key === 'picked' || node.key === 'released' || node.key === 'received') {
      for (const paper of onThisLeg.filter((paper) => paper.source === 'DESK')) papers.push(paper)
    }
    return { rows, papers }
  }

  // ---- acts ----------------------------------------------------------------

  const onSendHome = async () => {
    const yes = await sheet.confirm({
      eyebrow: 'Arrange the return',
      question: `Bring ${one.instrument} home to Chennai?`,
      consequence: `Raises the return. ${who} stops holding it; the pickup is yours to book.`,
      yes: 'Arrange the return',
      no: 'Not yet',
    })
    if (yes && (await sendHome.run()) !== null) void driveOff('dash')
  }

  const onClose = async () => {
    const yes = await sheet.confirm({
      eyebrow: 'Close the case',
      question: `Close ${one.caseRef}?`,
      consequence: 'It is back at Chennai and checked in, so the case stops here.',
      yes: 'Close the case',
      no: 'Leave it open',
    })
    if (yes) await shut.run()
  }

  const onBehalf = async (action: LegAction) => {
    if (action.trigger === 'CONFIRM_DELIVERY') {
      const target = leg ? legIdFor(action, leg.id) : ''
      const answer = await sheets.askArrival({
        plugAndPlay: one.requiresInstallation === false,
        askCaseNumber: (purpose?.needsCaseLog ?? false) && !one.legs.find((each) => each.id === target)?.serviceCaseNumber,
      })
      if (!answer || !target) return
      setPending(action.trigger)
      if ((await arrived.run({ legId: target, ...answer })) !== null) void driveOff('arrive')
      setPending(null)
      return
    }
    const yes = await sheet.confirm({
      eyebrow: 'On their behalf',
      question: `${verbFor(action)} for ${who}?`,
      consequence: `It is recorded against their booking, by you.`,
      yes: verbFor(action),
      no: 'Not now',
    })
    if (!yes) return
    setPending(action.trigger)
    await forThem.run(action)
    setPending(null)
  }

  const onRemind = async (kind: string) => {
    let mail: { to: string; subject: string; body: string }
    try {
      mail = await chaseMail(one.id, kind)
    } catch (error) {
      toast.showError(error)
      return
    }
    const send = await sheet.open<'send'>({
      eyebrow: 'Reminder',
      title: chaseLabel(kind),
      sub: 'Send it from here, or copy it into Outlook.',
      wide: true,
      body: <CopyMail to={[mail.to]} subject={mail.subject} body={mail.body} />,
      actions: [
        { label: 'Not now', value: null, tone: 'sec' },
        { label: 'Send the reminder', value: 'send', tone: 'primary' },
      ],
    })
    if (send !== 'send') return
    setPending(kind)
    await remind.run(kind)
    setPending(null)
  }

  /*
   * Every paper on the case, as one zip (27-Sep-2026: "all downloading
   * papers at case level"): each movement's challan as a PDF, the pickup
   * request, every upload, and a manifest.
   */
  const downloadAll = async () => {
    setBundling(true)
    try {
      const { blob, filename } = await docketBundle(one.legs.map((each) => each.id))
      saveBlob(blob, filename)
      toast.toast(`Every paper on ${one.caseRef}, with a manifest.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setBundling(false)
    }
  }

  const onWriteOff = async () => {
    // Every unit on the movement goes with the case, so the sheet counts them before anybody presses.
    const units = Math.max(1, leg?.unitCount ?? 1)
    const answer = await sheet.open<WriteOffDraft>({
      eyebrow: 'Write it off',
      title:
        units > 1
          ? `Write off ${withTheRest(one.unitLabel, units)} where they stand?`
          : `Write off ${one.unitLabel} where it stands?`,
      sub: `Closes ${one.caseRef} without a return and takes ${units > 1 ? `all ${units} units` : 'the unit'} off the register.`,
      body: (ctl) => <WriteOffBody ctl={ctl} />,
      actions: [
        { label: 'Leave it open', value: null, tone: 'sec' },
        { label: 'Write it off', value: FORM, tone: 'dark' },
      ],
    })
    if (!answer?.reasonCode) return
    const note = answer.note.trim()
    await writeOff.run({ reasonCode: answer.reasonCode, ...(note ? { note } : {}), financeNotified: true })
  }

  const toggleStops = (legId: string) =>
    setOpened((was) => {
      const next = new Set(was)
      if (next.has(legId)) next.delete(legId)
      else next.add(legId)
      return next
    })

  // ---- the head's acts ----------------------------------------------------

  /** The desk's one next step, where this page can take it; the movement page otherwise. */
  const primary = (() => {
    if (!facts || !open) return null
    if (closeable) {
      return (
        <Cta busy={shut.running} onClick={() => void onClose()}>
          Close the case
        </Cta>
      )
    }
    if (returnDue && homeward && homeward.blockedReason === null) {
      return (
        <Cta busy={sendHome.running} onClick={() => void onSendHome()}>
          Arrange the return
        </Cta>
      )
    }
    if (facts.key === 'C2') {
      return (
        <Cta busy={remind.running && pending === 'DELIVERY_CONFIRMATION'} onClick={() => void onRemind('DELIVERY_CONFIRMATION')}>
          Ask if it arrived
        </Cta>
      )
    }
    if (facts.key === 'E3') {
      return (
        <Cta busy={remind.running && pending === 'DOCUMENTS'} onClick={() => void onRemind('DOCUMENTS')}>
          Chase the papers
        </Cta>
      )
    }
    if (leg && facts.deskAct) return <Cta href={paths.move(leg.id)}>{facts.deskAct}</Cta>
    return null
  })()

  const liveDetail = (leg ? one.legs.find((each) => each.id === leg.id) : undefined) ?? null
  const trip = (() => {
    const shown = liveDetail ?? movements[movements.length - 1] ?? null
    if (!shown) return { from: { place: 'Chennai' }, to: { place: one.currentCity ?? shortPlaceName(one.currentlyAt) } }
    // A city first, everywhere: the party's name and pin code are the line under it,
    // as on the movement page. The day it left is the stepper's.
    return {
      from: {
        place: shown.fromCity ?? shortPlaceName(shown.from) ?? 'Chennai',
        line: [shortPlaceName(shown.from), shown.fromAddress?.pincode].filter(Boolean).join(' · '),
      },
      to: {
        place: shown.toCity ?? shortPlaceName(shown.to),
        line: [shortPlaceName(shown.to), shown.toAddress?.pincode].filter(Boolean).join(' · '),
      },
      how: shown.dispatchedAt
        ? shown.deliveredAt && !shown.grnRecordedAt && shown.direction === 'FORWARD'
          ? 'with the customer'
          : [carrierName(shown.carrierCode), shown.dispatchMode?.toLowerCase()].filter(Boolean).join(' · ')
        : shown.carrierCode
          ? carrierName(shown.carrierCode)
          : 'no courier yet',
    }
  })()

  const told = facts ? toldSchedule({ one, facts, now, sent: detail.data?.told ?? [] }) : []
  const lines = history.data ?? []
  const shownLines = allHistory ? lines : lines.slice(0, 12)
  const carried = liveDetail?.lines ?? []
  const challans = movements.map((each) => each.challanNumber).filter((n): n is string => Boolean(n))
  const installed = forward?.installedAt ? `installed ${formatDate(forward.installedAt)}` : null

  return (
    <Page head={<DocumentTitle detail={one.caseRef} />}>
      <div className="crumbs">
        <Link href={paths.cases()}>Cases</Link>
        {facts && facts.job !== 'done' ? (
          <>
            <span aria-hidden="true">·</span>
            <Link href={`${paths.today()}?tab=${tabOfJob(facts.job).key}`}>{tabOfJob(facts.job).label}</Link>
          </>
        ) : null}
      </div>

      {facts ? (
        <JourneyHead
          title={`${one.instrument}${one.serialNumber ? ` · ${one.serialNumber}` : ''}`}
          refs={[one.caseRef, ...challans]}
          line={[
            [shortPlaceName(forward?.to ?? one.currentlyAt), forward?.toCity].filter(Boolean).join(', '),
            one.requestor,
            one.categoryName,
            allowance ? `${allowance} days` : null,
            installed,
          ]
            .filter(Boolean)
            .join(' · ')}
          facts={facts}
          reader="desk"
          when={facts.detail}
          actions={
            <>
              {primary}
              {open && onwardAct && onwardAct.blockedReason === null && !onward ? (
                <PillButton kind="outline" href={paths.onward(one.id)}>
                  Send it on to another customer
                </PillButton>
              ) : null}
              {challans.length ? (
                <PillButton busy={bundling} onClick={() => void downloadAll()}>
                  <Icon name="download" size={15} />
                  Download all papers (zip)
                </PillButton>
              ) : null}
            </>
          }
          from={trip.from}
          to={trip.to}
          how={trip.how}
          stops={stops}
        />
      ) : (
        <div className="card pad">
          <Eyebrow>{one.caseRef}</Eyebrow>
          <EmptyState>Nothing has moved on this case yet.</EmptyState>
        </div>
      )}

      {homeward?.blockedReason && returnDue ? (
        <div className="blocked">
          <PillButton disabled>Arrange the return</PillButton>
          <span className="r">{homeward.blockedReason}</span>
        </div>
      ) : null}
      {sendHome.refusal ? <FieldMsg kind="block" error={sendHome.refusal} /> : null}
      {shut.refusal ? <FieldMsg kind="block" error={shut.refusal} /> : null}

      {onward ? (
        <div className="card pad onward-waiting mt-14">
          <span className="line">{pendingOnwardLine(onward)}</span>
          <span className="acts">
            <PillButton size="sm" href={paths.review(onward.id)}>
              Open it
            </PillButton>
            <PillButton size="sm" kind="soft" busy={takeBack.running} onClick={() => void onTakeBack()}>
              {onward.status === 'DRAFT' ? 'Delete it' : 'Withdraw it'}
            </PillButton>
          </span>
          {takeBack.refusal ? <FieldMsg kind="block" error={takeBack.refusal} /> : null}
        </div>
      ) : null}

      {(flagged?.flags.length ?? 0) || carried.length > 1 ? (
        <div className="chips mt-14">
          {carried.slice(1).map((unit) => (
            <Tag key={unit.lineNumber} tone="grey" icon="box">
              {[`With ${unit.description}`, unit.serialNumber].filter(Boolean).join(' · ')}
            </Tag>
          ))}
          {(flagged?.flags ?? []).map((flag) => (
            <Tag key={flag.code} tone={flag.severity === 'RED' ? 'red' : 'yellow'} icon="clock" title={flag.detail}>
              {flag.headline}
            </Tag>
          ))}
        </div>
      ) : null}

      <div className="case-two mt-14">
        <ClockTable rows={clocks} note="the earliest of the first two is what the desk works to" />
        <section className="card pad told">
          <h2 className="ct-title">{`For ${firstNameOf(one.requestor)} · what they are told`}</h2>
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
            <span className="small muted">Nothing is owed to {firstNameOf(one.requestor)} by a date yet.</span>
          )}
          {open ? (
            <div className="chips">
              {theirs
                .filter((action) => action.blockedReason === null)
                .map((action) => (
                  <PillButton
                    key={action.trigger}
                    kind="outline"
                    busy={(forThem.running || arrived.running) && pending === action.trigger}
                    onClick={() => void onBehalf(action)}
                  >
                    {verbFor(action)} for them
                  </PillButton>
                ))}
              {kinds.map((kind) => (
                <PillButton key={kind} kind="outline" busy={remind.running && pending === kind} onClick={() => void onRemind(kind)}>
                  {chaseLabel(kind)}
                </PillButton>
              ))}
            </div>
          ) : null}
          {theirs
            .filter((action) => action.blockedReason !== null)
            .map((action) => (
              <div className="blocked" key={action.trigger}>
                <PillButton disabled>{verbFor(action)}</PillButton>
                <span className="r">{action.blockedReason}</span>
              </div>
            ))}
          {flagged?.lastFollowUpAt ? (
            <span className="small muted">{`Last chased ${formatDate(flagged.lastFollowUpAt)} · ${flagged.followUpCount} so far.`}</span>
          ) : null}
          {forThem.refusal ? <FieldMsg kind="block" error={forThem.refusal} /> : null}
          {arrived.refusal ? <FieldMsg kind="block" error={arrived.refusal} /> : null}
          {remind.refusal ? <FieldMsg kind="block" error={remind.refusal} /> : null}
        </section>
      </div>

      {leg && one.returnDocumentsMissing.length ? (
        <div className="card mt-14">
          <Eyebrow className="card-eyebrow">Papers still owed</Eyebrow>
          <MissingPapers
            missing={one.returnDocumentsMissing}
            busy={attach.running ? attaching : null}
            onAttach={(code, file) => {
              setAttaching(code)
              void attach.run(code, file)
            }}
          />
          {attach.refusal ? (
            <div className="card-body">
              <FieldMsg kind="block" error={attach.refusal} />
            </div>
          ) : null}
        </div>
      ) : null}

      <section className="card movetable mt-14" aria-label="Movements on this case">
        <div className="mt-head">
          <h2 className="ct-title">Movements on this case</h2>
          <span className="small muted">one row per challan</span>
        </div>
        <div className="mt-row mt-h" aria-hidden="true">
          <span>Challan</span>
          <span>Leg</span>
          <span>Route</span>
          <span>Status</span>
          <span>Dates</span>
          <span />
        </div>
        {movements.map((each) => {
          const live = each.id === leg?.id
          const showing = opened.has(each.id)
          return (
            <Fragment key={each.id}>
              <div className={`mt-row${live ? ' live' : ''}`}>
                <span className="mono">{each.challanNumber ?? '—'}</span>
                <span className="mt-leg">{hopLine(each)}</span>
                <span className="mt-route">
                  <b className="from">{each.fromCity ?? shortPlaceName(each.from)}</b>
                  {' → '}
                  <b className="to">{shortPlaceName(each.to) || each.toCity}</b>
                  {[carrierName(each.carrierCode), each.awbNumber ? `AWB ${each.awbNumber}` : null]
                    .filter(Boolean)
                    .map((bit) => ` · ${bit}`)
                    .join('')}
                </span>
                <span>
                  {live && facts ? (
                    <StagePill facts={facts} reader="desk" size="sm" />
                  ) : (
                    <TonePill tone="k" size="sm">
                      {outcomeOf(each)}
                    </TonePill>
                  )}
                </span>
                <span className="small muted">{legDates(each)}</span>
                <span className="mt-acts">
                  <Link href={paths.move(each.id)}>Open</Link>
                  <LinkButton quiet onClick={() => toggleStops(each.id)}>
                    {showing ? 'Hide stops' : 'Stops'}
                  </LinkButton>
                </span>
              </div>
              {showing ? (
                <div className="mt-stops">
                  <RollbackRail
                    legId={each.id}
                    allowed={session.can('SALES_ADMIN') || session.can('SYS_ADMIN')}
                    onDone={() => detail.refresh()}
                    nodes={railForLeg(each, railFor(each))}
                    eyebrow={legHeadline(each)}
                    detail={(node) => stopDetail(each, node)}
                  />
                </div>
              ) : null}
            </Fragment>
          )
        })}
        {returnDue ? (
          <div className="mt-row ghost">
            <span className="mono">RET/—</span>
            <span className="mt-leg">Return</span>
            <span className="mt-route">
              {`${shortPlaceName(leg?.to ?? one.currentlyAt)} → Chennai demo room · not yet arranged`}
            </span>
            <span>
              <TonePill tone="g" size="sm">
                Not started
              </TonePill>
            </span>
            <span className="small muted">{facts?.when ?? ''}</span>
            <span className="mt-acts">
              {homeward && homeward.blockedReason === null ? (
                <LinkButton onClick={() => void onSendHome()}>Arrange</LinkButton>
              ) : null}
            </span>
          </div>
        ) : null}
        {!movements.length ? <EmptyState>Nothing has moved on this case yet.</EmptyState> : null}
        {cancelled.length ? (
          <div className="mt-foot">
            <span className="small muted">{cancelledLine(cancelled)}</span>{' '}
            <LinkButton quiet onClick={() => setShowCancelled(!showCancelled)}>
              {showCancelled ? 'Hide' : 'Show'}
            </LinkButton>
            {showCancelled
              ? cancelled.map((each) => (
                  <div key={each.id} className="mt-16">
                    <Eyebrow>
                      <Link href={paths.move(each.id)}>{legHeadline(each)}</Link>
                    </Eyebrow>
                    <Rail
                      nodes={railForLeg(each, railFor(each))}
                      eyebrow={legHeadline(each)}
                      detail={(node) => stopDetail(each, node)}
                    />
                  </div>
                ))
              : null}
          </div>
        ) : null}
      </section>

      <section className="card case-record mt-14" aria-label="The record">
        <div className="rec-tabs">
          <Tabs
            tabs={[
              { key: 'request', label: 'The request' },
              { key: 'papers', label: 'Papers', n: filed.data?.documents.length ?? null },
              { key: 'history', label: 'History', n: lines.length || null },
            ]}
            open={record}
            onOpen={openRecord}
          />
          {challans.length ? (
            <LinkButton onClick={() => void downloadAll()}>
              <Icon name="download" size={14} />
              {bundling ? 'Zipping' : 'Download all (zip, with manifest)'}
            </LinkButton>
          ) : null}
        </div>

        {record === 'request' ? (
          booking ? (
            <div className="card-body">
              <RequestCard request={booking} papers={false} />
            </div>
          ) : (
            <EmptyState>
              {requests.loading ? <TruckLoader size="sm" label="Finding the booking." /> : 'No booking stands behind this case.'}
            </EmptyState>
          )
        ) : null}

        {record === 'papers' ? (
          <Papers papers={filed.data?.documents ?? []} empty="Nothing has been attached on this case." />
        ) : null}

        {record === 'history' ? (
          <>
            {shownLines.length ? (
              <ol className="history">
                {shownLines.map((line, index) => (
                  <li key={`${line.at}:${index}`}>
                    <span className="h-when">{formatDateTime(line.at)}</span>
                    <span className="h-what">
                      {line.what}
                      {line.about ? <span className="note"> · {line.about}</span> : null}
                    </span>
                    <span className="h-who">{line.who ?? ''}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState>
                {history.loading ? <TruckLoader size="sm" label="Reading the history." /> : 'Nothing has been recorded yet.'}
              </EmptyState>
            )}
            {lines.length > shownLines.length || allHistory ? (
              <div className="card-body">
                <LinkButton quiet onClick={() => setAllHistory(!allHistory)}>
                  {allHistory ? 'Only the latest' : `All ${lines.length} lines`}
                </LinkButton>
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {open ? (
        <div className="foot">
          <LinkButton quiet onClick={() => void onWriteOff()}>
            Write it off
          </LinkButton>
        </div>
      ) : null}
      {writeOff.refusal ? <FieldMsg kind="block" error={writeOff.refusal} /> : null}
    </Page>
  )
}

/** Why it is not coming back, a note, and the acknowledgement the API wants. */
function WriteOffBody({ ctl }: { ctl: SheetCtl<WriteOffDraft> }) {
  const form = useForm<WriteOffDraft>(
    { reasonCode: null, note: '', financeNotified: false },
    [
      { on: 'reasonCode', when: (v) => (v.reasonCode ? null : PICK_A_WRITE_OFF_REASON) },
      { on: 'financeNotified', when: (v) => (v.financeNotified ? null : WRITE_OFF_NEEDS_FINANCE) },
    ],
    ctl,
  )
  const draft = form.values
  const change = (next: WriteOffDraft) => form.set(next)
  return (
    <>
      <Chips
        small
        options={WRITE_OFF_REASONS.map((reason) => ({ value: reason.value, label: reason.label }))}
        value={draft.reasonCode}
        onPick={(value) => change({ ...draft, reasonCode: value })}
      />
      <div className="mt-16">
        <Field label="Note" optional>
          <Input multiline rows={3} value={draft.note} onChange={(value) => change({ ...draft, note: value })} />
        </Field>
      </div>
      <div className="mt-4">
        <Check checked={draft.financeNotified} onChange={(value) => change({ ...draft, financeNotified: value })}>
          Finance has been told
        </Check>
      </div>
    </>
  )
}
