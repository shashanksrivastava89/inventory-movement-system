/**
 * One movement, out or home, from the challan to the door.
 *
 * This is the desk. It replaces two screens that between them had a 300px
 * queue, six cards, eight explanatory paragraphs and a button called "Try to
 * draw the challan" — a verb that admits the screen does not know whether it
 * will work.
 *
 * The shape is: what this movement is, where it has got to, the one thing to
 * do next, the papers, and a quiet way to cancel. What can be done comes from
 * the server's transition table; when nothing can, the reason is a sentence on
 * the page and the button that would clear it is the green one.
 */

import { useEffect, useRef, useState } from 'react'
import {
  dims,
  type CaseDetail,
  type CaseDocument,
  type CaseLegDetail,
  type DocketPreview,
  type LegAction,
  type LegSummary,
} from '../../api/client'
import { invalidate, useAction, useCaseActions, useCategories, useReadNoticesAbout, useResource } from '../../app/cache'
import {
  addCaseNumber,
  changeBooking,
  chaseCase,
  chaseMail,
  confirmArrival,
  docketBundle,
  drawPickupRequest,
  loadCarriers,
  logEngineerCall,
  pickupRequestMail,
  previewDocket,
  recordAfterTheEvent,
  recordDeInstall,
  sentFromOutlook,
} from '../../app/store/actions'
import { saveBlob } from '../../lib/saveBlob'
import { noon } from '../shared/HolderSheets'
import { JourneyHead } from '../shared/JourneyHead'
import { journeyStops } from '../../domain/journey-stops'
import { shortDay, stageOfLeg, type Tone } from '../../domain/stage'
import { goneWithoutLine, worksheetOf, type LineAct, type WorkLine } from '../../domain/worksheet'
import { chaseLabel } from '../../domain/cases'
import { useHolderSheets } from '../shared/HolderSheets'
import { useRollback } from '../shared/RollBack'
import { addressLine } from '../../domain/mail-copy'
import { addressProblem, outsideAcme, parseAddresses } from '../../domain/recipients'
import { useCase, useCaseHistory, useLeg, type LegAndCase } from '../../app/store/hooks'
import { legIdFor } from '../../domain/journey/nextStep'
import { Link, navigate, useParam, useRoute } from '../../app/router'
import { useSession } from '../../app/session'
import { paths } from '../../app/routes'
import { liveLeg } from '../../domain/journey/legs'
import {
  bookingChanges,
  docketDefaults,
  docketRecipientNote,
  docketToLine,
  docketWarnings,
  returnPapersRefusal,
  type BookingChange,
  type PickupAnswer,
} from '../../domain/desk'

/** What the docket sheet hands back: who, the words, the ticks, and what was waved through. */
interface DocketAnswer {
  /** As typed: addresses separated by commas, semicolons or spaces. */
  to: string
  cc: string
  subject: string
  body: string
  ids: string[]
  acknowledge: string[]
}

/** The pickup request, as a mail. */
interface PickupMail {
  subject: string
  body: string
  html: string
}
import { carrierName, firstNameOf, shortPlaceName } from '../../domain/journey/names'
import { railForLeg, releaseBehind } from '../../domain/journey/stations'
import { stopRows } from '../../domain/journey/stops'
import { hopLine, legHeadline } from '../../domain/cases'
import { tabOfJob } from '../../domain/desk-home'
import { formatDateTime, inr } from '../../lib/format'
import { DocumentTitle } from '../../app/router'
import { MoreTime } from '../shared/MoreTime'
import { EWAY_PAPER } from '../../domain/eway'
import {
  AttachButton,
  AttachCards,
  Check,
  Chips,
  CopyMail,
  Cta,
  driveOff,
  Eyebrow,
  Field,
  FieldMsg,
  FieldNote,
  FORM,
  Icon,
  Input,
  LinkButton,
  MissingPapers,
  Opening,
  paceOf,
  Papers,
  PillButton,
  Rail,
  required,
  Reveal,
  Tag,
  Toggle,
  tonePill,
  TruckLoader,
  useForm,
  useSheet,
  useToast,
  useViewer,
  type CardSpec,
  type FormState,
  type Paper,
  type RailPaper,
  type RailStop,
  type Rule,
  type SheetCtl,
} from '../../ui'

/**
 * Fixes that are not transitions. The screen owns these outright, so there is
 * no table to ask about them.
 */
const OWNED: ReadonlySet<string> = new Set(['ATTACH', 'DOCKET'])

/** Who collects unless somebody says otherwise. The name comes from `journey/names.ts`. */


const CONDITIONS = [
  { value: 'RECEIVED_INTACT', label: 'Received intact' },
  { value: 'RECEIVED_DAMAGED', label: 'Received damaged' },
  { value: 'SERIAL_MISMATCH', label: 'Serial mismatch' },
  { value: 'SHORT_SHIPMENT', label: 'Short shipment' },
]

/**
 * Papers the desk attaches to a movement after it has been drawn.
 *
 * The challan is not one of them and never will be: DIMS draws it, so it gets
 * a card of its own that is already full. It used to be a "Print the challan"
 * link somewhere else on the page, which made the one document the docket
 * exists for look like an optional extra step.
 */
const DESK_PAPERS = [
  { code: 'WAYBILL_SLIP', title: 'Waybill slip' },
  // One paper: the portal's bill with Part B, recorded with its number.
  { code: EWAY_PAPER, title: 'E-way bill' },
]

export function Move() {
  const papersCard = useRef<HTMLDivElement>(null)
  const viewer = useViewer()
  const id = useParam('legId')
  /**
   * One movement, not every case.
   *
   * This screen used to load the whole case list and search it for a leg,
   * because there was no endpoint that answered about one — 46 KB and a
   * second to render a page about a single box.
   *
   * A few older links hand it a *case* id instead: a notification about a
   * case, a search hit on a challan that was cancelled. This screen has always
   * accepted both, so the case lookup stays as a second attempt rather than a
   * first — it only runs when the first came back not-found.
   */
  const byLeg = useLeg(id || null)
  const notAMovement = byLeg.error?.status === 404
  const byCase = useCase(notAMovement ? id : null)
  // Both, because this screen answers to a movement id and to a case id.
  useReadNoticesAbout('MovementLeg', id || null)
  useReadNoticesAbout('DemoCase', byLeg.data?.case.id ?? (notAMovement ? id : null) ?? null)
  const sheet = useSheet()
  const toast = useToast()
  const session = useSession()
  const holder = useHolderSheets()

  const found = resolve(byLeg.data, byCase.data)
  const caseId = found?.one.id ?? null
  // Rolling back from the rail: the desk's and IT's, never the requester's.
  const rollback = useRollback(found?.leg.id ?? null, session.can('SALES_ADMIN') || session.can('SYS_ADMIN'), () =>
    byLeg.refresh(),
  )
  const actions = useCaseActions(caseId)
  const documents = useResource(caseId ? `docs:${caseId}` : null, () => dims.caseDocuments(caseId ?? ''))
  const categories = useCategories()
  const [busy, setBusy] = useState<string | null>(null)

  const act = useAction(async (run: () => Promise<unknown>) => run())
  const route = useRoute()
  const history = useCaseHistory(caseId)
  /** Every stop, with the way back to an earlier one: folded under the worksheet. */
  const [showStops, setShowStops] = useState(false)
  const [bundling, setBundling] = useState(false)

  if (!found) {
    const looking = byLeg.loading || byCase.loading
    return looking ? <Opening /> : <div className="empty">This movement is not on any open case.</div>
  }

  const { one, leg } = found
  const isReturn = leg.direction === 'RETURN'
  const category = categories.data?.find((each) => each.name === one.categoryName)
  const allowance = category?.legMaxDurationDays ?? null
  // Who actually approved it, off the decision — not a guess from the category's list.
  const approver = leg.approvedBy ?? null
  const mine = (actions.data?.[leg.id] ?? []).filter((action) => action.actor === 'SALES_ADMIN')
  /** Steps the table says can be taken right now, whoever they belong to. */
  const runnable = new Set(
    (actions.data?.[leg.id] ?? []).filter((action) => !action.blockedReason).map((action) => action.trigger),
  )
  const holderActions = (actions.data?.[leg.id] ?? []).filter((action) => action.actor === 'HOLDER')
  const missing = isReturn ? one.returnDocumentsMissing : []
  const papers = (documents.data?.documents ?? []).filter((paper) => paper.legSequence === leg.legSequence)
  /** What the envelope rules need to judge this one. */
  const envelopeFacts = {
    ewayBillRequired: leg.ewayBillRequired,
    ewayBillNumber: leg.ewayBillNumber,
    awbNumber: leg.awbNumber,
  }
  /*
   * Two sets, never one list. The desk's own papers belong on the cards it
   * put them on; the requestor's belong to the request and are read here, not
   * managed here. Mixed together, the desk lost its own work among forms
   * somebody else signed a fortnight ago.
   */
  const deskPapers = papers.filter((paper) => paper.source === 'DESK')
  const requestPapers = papers.filter((paper) => paper.source === 'REQUEST')
  const held = new Map(deskPapers.map((paper) => [paper.documentTypeCode, paper]))
  const challanLabel = isReturn ? 'Return challan' : 'Delivery challan'
  const cards: CardSpec[] = [
    ...DESK_PAPERS.map((card) => ({ ...card, paper: held.get(card.code) ?? null })),
    {
      code: 'CHALLAN',
      title: challanLabel,
      drawn: leg.challanNumber
        ? {
            name: leg.challanNumber,
            note: 'Drawn by DIMS · always in the docket',
            open: () =>
              viewer.show({
                id: leg.id,
                label: challanLabel,
                fileName: leg.challanNumber ?? challanLabel,
                url: dims.challanPrintUrl(leg.id),
                downloadUrl: dims.challanPdfUrl(leg.id),
                as: 'page',
              }),
          }
        : {
            name: 'Not drawn yet',
            note: isReturn ? 'It draws itself once the papers are in.' : 'It is drawn when the request is approved.',
          },
    },
  ]
  /** Anything the desk attached that no card asks for, including older seeds. */
  const loose = deskPapers.filter((paper) => !DESK_PAPERS.some((card) => card.code === paper.documentTypeCode))

  /*
   * What each stop on the journey holds. A stop that opens to a date is a
   * stop nobody presses twice, so each one carries what was recorded there
   * and whatever paper it produced -- the challan at approval, the carrier's
   * form at the booking, the docket at the dispatch.
   */
  const stopDetail = (node: { key: string }): RailStop => {
    const rows = stopRows(node.key, leg, {
      requestor: one.requestor,
      caseRef: one.caseRef,
      ...(approver ? { approver } : {}),
    })
    const papers: RailPaper[] = []
    const challan = leg.challanNumber
    if ((node.key === 'approved' || node.key === 'challan') && challan) {
      papers.push({
        id: `challan:${leg.id}`,
        label: challanLabel,
        fileName: challan,
        url: dims.challanPrintUrl(leg.id),
        downloadUrl: dims.challanPdfUrl(leg.id),
        as: 'page',
      })
    }
    if (node.key === 'pickup' && leg.pickupFormDrawn) {
      papers.push({
        id: `pickup:${leg.id}`,
        label: 'Pickup request',
        fileName: 'The form sent to the carrier',
        url: dims.pickupFormUrl(leg.id),
        as: 'page',
      })
    }
    if (node.key === 'picked') {
      if (leg.docketSentAt) {
        papers.push({
          id: `docket:${leg.id}`,
          label: 'The docket',
          fileName: 'What went with the box',
          url: dims.docketUrl(leg.id),
          as: 'page',
        })
      }
      for (const paper of deskPapers) papers.push(paper)
    }
    if (node.key === 'requested') for (const paper of requestPapers) papers.push(paper)
    if (node.key === 'released' || node.key === 'received') {
      for (const paper of deskPapers) papers.push(paper)
    }
    return { rows, papers }
  }

  const run = async (
    trigger: string,
    work: () => Promise<unknown>,
    done?: (result: unknown) => void,
  ): Promise<unknown> => {
    setBusy(trigger)
    const result = await act.run(work)
    setBusy(null)
    if (result !== null) {
      const pace = paceOf(trigger)
      if (pace) void driveOff(pace)
      done?.(result)
    }
    return result
  }

  // ---- the sheets ---------------------------------------------------------

  /*
   * The holder's acts the desk takes for them: the same sheets their own page
   * uses. The case-log buttons here pressed nothing, and the arrival was
   * recorded as today with no way to say otherwise.
   */
  const logCall = async (action: LegAction) => {
    const takingItOut = action.trigger === 'LOG_DEINSTALL_CALL'
    const target = legIdFor(action, leg.id)
    const answer = await holder.askCaseLog({ legId: target, takingItOut })
    if (!answer) return
    const number = answer.serviceCaseNumber
    const done = await run(action.trigger, () =>
      logEngineerCall({ legId: target, takingItOut, ...(number ? { serviceCaseNumber: number } : {}) }),
    )
    if (done !== null) toast.toast(number ? `Case ${number} recorded.` : 'Logged. Add the case number when it comes back.')
  }

  const addNumber = async () => {
    const number = await holder.askCaseNumber()
    if (!number) return
    const done = await run('ADD_CASE_NUMBER', () => addCaseNumber(leg.id, number))
    if (done !== null) toast.toast(`Case ${number} recorded.`)
  }

  const arrivedForThem = async () => {
    const answer = await holder.askArrival({
      plugAndPlay: one.requiresInstallation === false,
      askCaseNumber: (category?.needsCaseLog ?? false) && !leg.serviceCaseNumber,
    })
    if (!answer) return
    const done = await run('CONFIRM_DELIVERY', () => confirmArrival(leg.id, answer.at, answer.serviceCaseNumber))
    if (done !== null) toast.toast(`Recorded for ${one.requestor}.`)
  }

  /*
   * The booking, recorded when the carrier answers: its token, and the
   * waybill if the slip is already here. The request that asked for it is a
   * different act, with its own button — they happen on different days.
   */
  const bookPickup = async () => {
    const answer = await sheet.open<BookingAnswer>({
      eyebrow: 'Pickup',
      title: 'Record the booking',
      sub: 'The token is what the carrier gives back when the pickup is booked.',
      body: (ctl) => <BookingForm ctl={ctl} leg={leg} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Record the booking', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    const done = await run('RECORD_CARRIER_TOKEN', () =>
      dims.bookPickup(
        leg.id,
        answer.carrier,
        answer.token.trim(),
        answer.waybill.trim() || undefined,
        answer.pickupDay ? noon(answer.pickupDay) : undefined,
      ),
    )
    if (done !== null) toast.toast(`Pickup booked with ${carrierName(answer.carrier)}.`)
  }

  /*
   * The pickup request: the facts the carrier needs, composed as the mail it
   * goes in, copied from here. It opened the form in a new tab, and the
   * booking sheet it came from was gone by the time anybody came back —
   * copying the message is the first thing the desk does with it (Jorja).
   */
  const askPickup = async () => {
    await sheet.open<PickupAnswer>({
      eyebrow: 'Pickup',
      title: leg.pickupFormDrawn ? 'Send the pickup request again' : 'Send the pickup request',
      sub: 'The mail that asks the carrier for a booking. Copy it into Outlook.',
      wide: true,
      body: (ctl) => <PickupRequestForm ctl={ctl} leg={leg} onCompose={composePickup} viewer={viewer} />,
      actions: [{ label: 'Close', value: null, tone: 'sec' }],
    })
    invalidate('cases')
  }

  /** Draws the request with these facts and hands back its mail. Null, with the reason shown, when it cannot. */
  const composePickup = async (facts: PickupAnswer): Promise<PickupMail | null> => {
    try {
      await drawPickupRequest(leg.id, {
        ...(facts.carrier ? { carrierCode: facts.carrier } : {}),
        ...(facts.boxCount ? { boxCount: Number(facts.boxCount) } : {}),
        ...(facts.weight ? { approxWeightKg: Number(facts.weight) } : {}),
        ...(facts.mode ? { dispatchMode: facts.mode } : {}),
        ...(facts.contactName.trim() ? { pickupContactName: facts.contactName.trim() } : {}),
        ...(facts.contactPhone.trim() ? { pickupContactPhone: facts.contactPhone.trim() } : {}),
        ...(facts.contactEmail.trim() ? { pickupContactEmail: facts.contactEmail.trim() } : {}),
      })
      return await pickupRequestMail(leg.id)
    } catch (error) {
      toast.showError(error)
      return null
    }
  }

  /*
   * The booking, changed where it rests: a different carrier, a new token, a
   * corrected weight. Until the docket goes; after that, the rail's rollback.
   */
  const changeTheBooking = async () => {
    const answer = await sheet.open<BookingChange>({
      eyebrow: 'Pickup',
      title: 'Change the booking',
      sub: 'Before the docket goes. Each change is kept on the movement.',
      wide: true,
      body: (ctl) => <ChangeBookingForm ctl={ctl} leg={leg} />,
      actions: [
        { label: 'Keep it', value: null, tone: 'sec' },
        { label: 'Save the change', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    const done = (await run('CHANGE_BOOKING', () => changeBooking(leg.id, bookingChanges(leg, answer)))) as
      | Awaited<ReturnType<typeof changeBooking>>
      | null
    if (!done) return
    toast.toast(done.changes.length ? 'Booking changed.' : 'Nothing had changed.')
    for (const warning of done.warnings) toast.toast(warning, 'err')
  }

  /*
   * The number moves the booking on; Part B often comes a day or two later
   * (28-Sep-2026), so the paper is attached here with it or afterwards, and
   * the same sheet corrects a mistyped number.
   */
  const recordEwayBill = async () => {
    const again = !!leg.ewayBillNumber
    const answer = await sheet.open<EwayAnswer>({
      eyebrow: 'E-way bill',
      title: again ? 'The e-way bill' : 'Record the e-way bill',
      sub: 'The number moves the booking on. Attach the bill with Part B now, or when it comes.',
      body: (ctl) => <EwayForm ctl={ctl} number={leg.ewayBillNumber} attached={leg.ewayBillPartBAttached} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: again ? 'Save' : 'Record it', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    const number = answer.number.trim()
    const done = await run('EWAY', () => dims.recordEwayBill(leg.id, number, answer.file))
    if (!done) return
    if (answer.file) toast.toast(`E-way bill ${number} recorded, with its paper.`)
    else if (leg.ewayBillPartBAttached) toast.toast(`E-way bill ${number} recorded.`)
    else toast.toast(`E-way bill ${number} recorded. Attach Part B when it comes.`)
  }

  const sendDocket = async () => {
    /*
     * Previewed with the *default* selection rather than with everything,
     * because the defaults are what the sheet opens with — the envelope used
     * to arrive with the requestor's internal papers already ticked.
     */
    const opening = docketDefaults(papers)
    const preview = await previewDocket(leg.id, opening).catch((error: unknown) => {
      toast.showError(error)
      return null
    })
    if (!preview) return
    const written = await sheet.open<DocketAnswer>({
      eyebrow: 'The docket',
      title: `Send the docket to ${preview.recipient.toName ?? preview.to}`,
      sub: 'Whoever hands over the box gets the papers before the courier arrives.',
      wide: true,
      body: (ctl) => (
        <DocketForm
          ctl={ctl}
          legId={leg.id}
          preview={preview}
          papers={papers}
          opening={opening}
          envelope={envelopeFacts}
          challan={{ id: leg.id, label: challanLabel, number: leg.challanNumber }}
          viewer={viewer}
        />
      ),
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: leg.docketSentAt ? 'Send it again' : 'Send the docket', value: FORM, tone: 'primary' },
      ],
      // The one warning Send does not wave through: the e-way bill above the threshold.
      validate: (answer) =>
        answer
          ? (docketWarnings({ chosen: papers.filter((paper) => answer.ids.includes(paper.id)), ...envelopeFacts }).find(
              (warning) => warning.blocking,
            )?.message ?? null)
          : null,
    })
    if (!written) return
    const to = parseAddresses(written.to)
    const cc = parseAddresses(written.cc)
    const sent = await run('DOCKET', () =>
      dims.sendDocket(leg.id, written.ids, {
        subject: written.subject,
        // The message only: the server puts the movement's own rows under it.
        body: written.body,
        // What the sender was shown and went ahead with anyway. The server
        // refuses on anything it raised that is not named here.
        acknowledge: written.acknowledge,
        to,
        cc,
      }),
    )
    const asComposed = to.length === 1 && to[0] === preview.to.toLowerCase()
    if (sent) toast.toast(`Docket sent to ${asComposed ? (preview.recipient.toName ?? preview.to) : addressLine(to)}.`)
  }

  const recordDispatch = async () => {
    const answer = await sheet.open<{ at: string; awb: string }>({
      eyebrow: 'Dispatch',
      title: 'Record the dispatch',
      sub: one.caseClock.started ? 'The date it actually left.' : 'Starts the 180-day GST clock from this date.',
      body: (ctl) => <DispatchForm ctl={ctl} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Record the dispatch', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    await run('CONFIRM_DISPATCH', () =>
      dims.confirmDispatch(leg.id, {
        dispatchConfirmationRef: 'Recorded at the desk',
        ...(answer.at ? { at: answer.at } : {}),
        ...(answer.awb ? { awbNumber: answer.awb } : {}),
      }),
    )
    toast.toast(
      isReturn
        ? 'On its way home. The GST clock stops when Chennai receives it.'
        : `Dispatched. ${one.requestor} confirms when it arrives.`,
    )
  }

  const recordGrn = async () => {
    const answer = await sheet.open<GrnAnswer>({
      eyebrow: 'GRN',
      title: `Record the GRN for ${leg.challanNumber ?? 'this movement'}`,
      sub: `Stops the GST clock and puts ${one.serialNumber ?? 'the unit'} back on the shelf.`,
      wide: true,
      body: (ctl) => <GrnForm ctl={ctl} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Record the GRN', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    await run('RECORD_GRN', () =>
      dims.recordGrn(leg.id, {
        grnEvidenceRef: answer.reference.trim(),
        grnVerificationResult: answer.condition,
        ...(answer.note ? { grnConditionNote: answer.note } : {}),
      }),
    )
    toast.toast('Received at Chennai. The 180-day clock has stopped.')
  }

  const cancel = async () => {
    const reasons = await dims.reasonCodes('CANCELLATION').catch(() => [])
    const answer = await sheet.open<CancelAnswer>({
      eyebrow: 'Cancel this movement',
      title: `Cancel ${leg.challanNumber ?? 'this movement'}?`,
      sub: 'The number stays used and the challan stays on record as cancelled.',
      body: (ctl) => <CancelForm ctl={ctl} reasons={reasons} />,
      actions: [
        { label: 'Keep it', value: null, tone: 'sec' },
        { label: 'Cancel the movement', value: FORM, tone: 'dark' },
      ],
    })
    if (!answer) return
    const done = await run('CANCEL', () =>
      dims.cancelLeg(leg.id, {
        reasonCode: answer.reasonCode ?? '',
        ...(answer.note ? { note: answer.note } : {}),
        externalCancellationsDone: true,
      }),
    )
    if (done) {
      toast.toast(`Cancelled. ${leg.challanNumber ?? 'The movement'} stays on record.`)
      navigate(paths.today())
    }
  }

  const attach = async (code: string, file: File) => {
    setBusy(code)
    const before = leg.challanNumber
    const done = await act.run(() => dims.attachToLeg(leg.id, code, file))
    setBusy(null)
    if (done === null) return
    documents.refresh()
    /*
     * The return challan draws itself as the last paper lands, so say so when
     * it does rather than leaving the person to notice.
     *
     * Asked of the movement. This used to fetch every case the reader could
     * see — the whole list, on every paper attached — to read one number back.
     */
    const after = await dims
      .leg(leg.id)
      .then((row) => row.leg.challanNumber)
      .catch(() => null)
    if (!before && after) toast.toast(`Return challan ${after} drawn — the last paper landed.`)
    else toast.toast(`${file.name} attached.`)
  }

  /*
   * A paper can be taken back off until the docket goes; after that the list
   * is the record of what was sent, and the API says so. Removal is a soft
   * delete there — the bytes and the hash stay for an auditor.
   */
  const removePaper = async (paper: Paper) => {
    const yes = await sheet.confirm({
      eyebrow: 'Papers on this movement',
      question: `Take ${paper.fileName} off this movement?`,
      consequence: 'It stops travelling with the docket. The file itself is kept for the audit trail.',
      yes: 'Take it off',
      no: 'Leave it',
      danger: true,
    })
    if (!yes) return
    const done = await run(`rm:${paper.id}`, () => dims.removeFromLeg(leg.id, paper.id))
    if (done === null) return
    documents.refresh()
    toast.toast(`${paper.fileName} taken off.`)
  }

  const closeCase = async () => {
    const sure = await sheet.confirm({
      eyebrow: 'Close',
      question: `Close ${one.caseRef}?`,
      consequence: 'It leaves every open-case count.',
      yes: 'Close it',
      no: 'Keep it open',
    })
    if (!sure) return
    const done = await run('CLOSE', () => dims.closeCase(one.id))
    if (done) {
      toast.toast(`${one.caseRef} closed.`)
      navigate(paths.today())
    }
  }

  /*
   * The acts this screen owns, offered to whatever is showing an error. They
   * are the same acts its Next button offers, so the button in the red message
   * runs exactly the same code. Returning false says "not mine", and the
   * message is left to stand on its own rather than growing a dead button.
   */
  const onFix = (trigger: string): boolean => {
    const handlers: Readonly<Record<string, () => void>> = {
      RECORD_DEINSTALLATION: () => onAct({ trigger: 'RECORD_DEINSTALLATION' } as LegAction),
      CONFIRM_DELIVERY: () => onAct({ trigger: 'CONFIRM_DELIVERY' } as LegAction),
      GENERATE_RETURN_CHALLAN: () => onAct({ trigger: 'GENERATE_RETURN_CHALLAN' } as LegAction),
      RECORD_CARRIER_TOKEN: () => void bookPickup(),
      CONFIRM_DISPATCH: () => void recordDispatch(),
      RECORD_RETURN_DISPATCH: () => void recordDispatch(),
      RECORD_INSTALLATION: () => void recordInstallation(),
      RELEASE_FOR_MOVE: () => void finishForThem(),
      REQUEST_RETURN: () => void sendItHome(),
      RECORD_GRN: () => void recordGrn(),
      DOCKET: () => void sendDocket(),
      ATTACH: () => papersCard.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    }
    const handler = handlers[trigger]
    if (!handler) return false
    /*
     * Never offer a step the transition table would refuse from here. One
     * refusal carrying a button that earns another refusal is how somebody
     * ends up three errors deep with nothing to show for it.
     */
    if (!OWNED.has(trigger) && !runnable.has(trigger)) return false
    handler()
    return true
  }

  /**
   * The requestor's own steps, taken at the desk.
   *
   * The API allows it and records it as the act itself, which is the point:
   * somebody is on leave, the instrument is plainly back, and the desk should
   * not be stuck behind a button only they can press.
   */
  const finishForThem = async () => {
    const yes = await sheet.confirm({
      eyebrow: `For ${one.requestor}`,
      question: `Mark the demo finished for ${one.requestor}?`,
      consequence: 'Recorded as their own act, and the instrument is free to move.',
      yes: 'Mark it finished',
      no: 'Not yet',
    })
    if (!yes) return
    const done = await run('RELEASE_FOR_MOVE', () => dims.release(leg.id))
    if (done) toast.toast(`Demo finished for ${one.requestor}. It can go home or on.`)
  }

  const sendItHome = async () => {
    const yes = await sheet.confirm({
      eyebrow: `For ${one.requestor}`,
      question: `Send ${one.instrument} home to Chennai?`,
      consequence: 'Raises the return. The pickup is then yours to arrange.',
      yes: 'Send it home',
      no: 'Not yet',
    })
    if (!yes) return
    const done = await run('REQUEST_RETURN', () => dims.requestReturn(leg.id), (result) => {
      const raised = result as { returnLegId: string }
      navigate(paths.move(raised.returnLegId))
    })
    if (done) toast.toast('Return raised. The case stays open until it is back.')
  }

  const recordInstallation = async () => {
    const today = new Date().toISOString().slice(0, 10)
    const answer = await sheet.open<{ at: string; workOrder: string }>({
      eyebrow: `For ${one.requestor}`,
      title: 'Record the installation',
      sub: 'This is what starts the demo window, from the date you give.',
      body: (ctl) => <InstallForm ctl={ctl} today={today} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Record it', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer) return
    const done = await run('RECORD_INSTALLATION', () =>
      dims.recordInstallation(leg.id, {
        ...(answer.at ? { at: answer.at } : {}),
        ...(answer.workOrder ? { workOrderNumber: answer.workOrder } : {}),
      }),
    )
    if (done) toast.toast(`Installed. The demo window runs from ${answer.at}.`)
  }

  const onAct = (action: LegAction) => {
    switch (action.trigger) {
      case 'RECORD_CARRIER_TOKEN':
        return void bookPickup()
      case 'RELEASE_FOR_MOVE':
        return void finishForThem()
      case 'REQUEST_RETURN':
        return void sendItHome()
      case 'RECORD_INSTALLATION':
        return void recordInstallation()
      case 'RAISE_ONWARD_LEG':
        return navigate(paths.onward(one.id))
      case 'CONFIRM_DISPATCH':
      case 'RECORD_RETURN_DISPATCH':
        return void recordDispatch()
      case 'RECORD_GRN':
        return void recordGrn()
      case 'GENERATE_RETURN_CHALLAN':
        return void run('GENERATE_RETURN_CHALLAN', () => dims.generateReturnChallan(leg.id), (result) => {
          const drawn = result as { challanNumber: string }
          toast.toast(`Return challan ${drawn.challanNumber} drawn.`)
        })
      case 'RECORD_DEINSTALLATION':
        // Against the forward leg once the return has been raised: that is
        // where the engineer went, and where the challan looks for the fact.
        return void run('RECORD_DEINSTALLATION', () => dims.recordDeInstallation(legIdFor(action, leg.id)), () =>
          toast.toast('Recorded. The return challan draws itself once the papers are in.'),
        )
      case 'CONFIRM_DELIVERY':
        return void arrivedForThem()
      case 'LOG_SERVICE_CALL':
      case 'LOG_DEINSTALL_CALL':
        return void logCall(action)
      case 'ADD_CASE_NUMBER':
        return void addNumber()
      case 'CANCEL':
        return void cancel()
      default:
        /*
         * This used to resolve a promise and call it done, so an unhandled
         * action was a button that lit up, spun and changed nothing. If a
         * trigger reaches here it is a gap in this switch, and saying so is
         * better than pretending.
         */
        return toast.toast(`${action.label} is not done from this screen.`, 'err')
    }
  }

  // The desk's own steps are not transitions, so the page offers the button that
  // would clear a wall: a missing paper, an unrecorded number, the docket.
  const papersRefusal = returnPapersRefusal(missing)
  const changeAction = mine.find((action) => action.trigger === 'CHANGE_BOOKING') ?? null
  const cancelAction = mine.find((action) => action.trigger === 'CANCEL' && action.blockedReason === null) ?? null
  const grnReady = runnable.has('RECORD_GRN')
  const closeable = leg.status === 'GRN_RECORDED' && one.status !== 'CLOSED'
  const allActions = actions.data?.[leg.id] ?? []

  const now = new Date()
  const live = liveLeg(one.legs) ?? leg
  const legFacts = stageOfLeg(leg, one, { allowanceDays: allowance, now })
  const caseFacts = live.id === leg.id ? legFacts : stageOfLeg(live, one, { allowanceDays: allowance, now })
  const stops = journeyStops({
    one,
    facts: caseFacts,
    reader: 'desk',
    approvedBy: approver,
    allowanceDays: allowance,
    now,
  })
  const work = worksheetOf({ leg, one, mayChangeBooking: !!changeAction && changeAction.blockedReason === null, now })
  const without = goneWithoutLine(leg.goneWithout ?? [])
  const mayRecordGone = !leg.dispatchedAt && !!leg.challanNumber && !isReturn
  const goneMode = mayRecordGone && route.query.get('gone') === '1'
  const forwardLeg = [...one.legs].reverse().find((each) => each.direction === 'FORWARD' && !!each.installedAt) ?? null
  const withoutPapers = papersRefusal && runnable.size === 0

  // ---- the lines' acts -----------------------------------------------------

  /** A pickup request or a docket sent from Outlook: the day it went, and nothing else. */
  const outside = async (what: 'pickup-request' | 'docket') => {
    const today = new Date().toISOString().slice(0, 10)
    const answer = await sheet.open<{ at: string }>({
      eyebrow: what === 'docket' ? 'The docket' : 'Pickup request',
      title: 'Sent from Outlook',
      sub: 'Recorded as sent on the day it went. DIMS keeps no copy of a mail it did not compose.',
      body: (ctl) => <SentOnForm ctl={ctl} today={today} />,
      actions: [
        { label: 'Not yet', value: null, tone: 'sec' },
        { label: 'Record it as sent', value: FORM, tone: 'primary' },
      ],
    })
    if (!answer?.at) return
    const done = await run(what === 'docket' ? 'DOCKET' : 'PICKUP_FORM', () => sentFromOutlook(leg.id, what, noon(answer.at)))
    if (done !== null) toast.toast(what === 'docket' ? 'Docket recorded as sent.' : 'Pickup request recorded as sent.')
  }

  /** A chase, composed as the mail it is, from here as from the case. */
  const chase = async (kind: string) => {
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
    const done = await run(`chase:${kind}`, () => chaseCase(one.id, { kind, legId: leg.id }))
    if (done !== null) toast.toast('Reminder sent.')
  }

  /** The engineer's two facts, recorded against the leg the engineer went to. */
  const deInstalled = () => {
    const offered = allActions.find((action) => action.trigger === 'RECORD_DEINSTALLATION')
    if (offered) return onAct(offered)
    if (forwardLeg) {
      void run('RECORD_DEINSTALLATION', () => recordDeInstall(forwardLeg.id), () =>
        toast.toast('Recorded. The return challan draws itself once the papers are in.'),
      )
    }
  }
  const bookEngineer = () => {
    const offered = allActions.find((action) => action.trigger === 'LOG_DEINSTALL_CALL')
    if (offered) return void logCall(offered)
    toast.toast('The engineer is booked from the requester’s own movement.', 'err')
  }

  const downloadPapers = async () => {
    setBundling(true)
    try {
      const { blob, filename } = await docketBundle([leg.id])
      saveBlob(blob, filename)
      toast.toast(`Every paper on ${leg.challanNumber ?? 'this movement'}, with a manifest.`)
    } catch (error) {
      toast.showError(error)
    } finally {
      setBundling(false)
    }
  }

  const runLine = (what: LineAct) => {
    switch (what) {
      case 'pickup':
      case 'pickupAgain':
        return void askPickup()
      case 'pickupOutside':
        return void outside('pickup-request')
      case 'booking':
        return void bookPickup()
      case 'changeBooking':
        return void changeTheBooking()
      case 'eway':
        return void recordEwayBill()
      case 'ewayOpen': {
        const paper = deskPapers.find((each) => each.documentTypeCode === EWAY_PAPER)
        if (paper) viewer.show(paper)
        return
      }
      case 'docket':
        return void sendDocket()
      case 'docketOutside':
        return void outside('docket')
      case 'docketOpen':
        return viewer.show({ id: `docket:${leg.id}`, label: 'The docket', fileName: 'What went with the box', url: dims.docketUrl(leg.id), as: 'page' })
      case 'dispatch':
        return void recordDispatch()
      case 'grn':
        return void recordGrn()
      case 'chasePapers':
        return void chase('DOCUMENTS')
      case 'attachPapers':
        return papersCard.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      case 'deinstall':
        return deInstalled()
      case 'bookEngineer':
        return bookEngineer()
      case 'returnChallan':
        return onAct({ trigger: 'GENERATE_RETURN_CHALLAN' } as LegAction)
    }
  }

  const recordGoneNow = async (answer: GoneAnswer) => {
    const done = (await run('CONFIRM_DISPATCH', () =>
      recordAfterTheEvent(leg.id, {
        dispatchedOn: noon(answer.dispatchedOn),
        ...(answer.pickupSentOn ? { pickupRequestSentOn: noon(answer.pickupSentOn) } : {}),
        ...(answer.carrier ? { carrierCode: answer.carrier } : {}),
        ...(answer.token.trim() ? { carrierToken: answer.token.trim() } : {}),
        ...(answer.pickupDay ? { pickupDate: noon(answer.pickupDay) } : {}),
        ...(answer.eway.trim() ? { ewayBillNumber: answer.eway.replace(/\s+/g, '') } : {}),
        ...(answer.docketSentOn ? { docketSentOn: noon(answer.docketSentOn) } : {}),
        ...(answer.awb.trim() ? { awbNumber: answer.awb.trim() } : {}),
      }),
    )) as Awaited<ReturnType<typeof recordAfterTheEvent>> | null
    if (!done) return
    route.setQuery({ gone: null })
    const flags = goneWithoutLine(done.without)
    toast.toast(flags ? `Recorded. ${flags}` : 'Recorded as dispatched, with everything in.')
  }

  // ---- what the head says ----------------------------------------------------

  const challanLabelOf = isReturn ? 'Return challan' : 'Delivery challan'
  const printChallan = leg.challanNumber ? (
    <LinkButton
      onClick={() =>
        viewer.show({
          id: leg.id,
          label: challanLabelOf,
          fileName: leg.challanNumber ?? challanLabelOf,
          url: dims.challanPrintUrl(leg.id),
          downloadUrl: dims.challanPdfUrl(leg.id),
          as: 'page',
        })
      }
    >
      Print the challan
    </LinkButton>
  ) : null
  const headAct = closeable ? (
    <Cta busy={busy === 'CLOSE'} onClick={() => void closeCase()}>
      Close the case
    </Cta>
  ) : grnReady && !goneMode ? (
    <Cta busy={busy === 'RECORD_GRN'} onClick={() => void recordGrn()}>
      Record the GRN
    </Cta>
  ) : null
  const courier = carrierName(leg.carrierCode)
  const lastLines = (history.data ?? []).slice(0, 5)

  return (
    <div className="pane">
      <DocumentTitle detail={leg.challanNumber ?? one.caseRef} />
      <div className="crumbs">
        <Link href={`${paths.today()}?tab=${tabOfJob(caseFacts.job).key}`}>{tabOfJob(caseFacts.job).label}</Link>
        <span aria-hidden="true">·</span>
        <Link href={paths.case(one.id)}>{one.caseRef}</Link>
      </div>

      <JourneyHead
        title={`${one.instrument}${one.serialNumber ? ` · ${one.serialNumber}` : ''}`}
        refs={[leg.challanNumber ?? (isReturn ? 'return challan pending' : 'no challan yet')]}
        extra={printChallan}
        line={[
          hopLine(leg),
          isReturn ? `from ${shortPlaceName(leg.from)}` : `for ${shortPlaceName(leg.to)}`,
          one.requestor,
          allowance ? `${one.categoryName}, ${allowance} days` : one.categoryName,
          one.caseRef,
          leg.movementValue ? inr(Number(leg.movementValue)) : null,
          leg.renumberedFrom ? `first issued as ${leg.renumberedFrom}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        facts={legFacts}
        reader="desk"
        when={legFacts.detail}
        actions={headAct}
        from={{ place: leg.fromCity ?? shortPlaceName(leg.from), line: [shortPlaceName(leg.from), leg.fromAddress?.pincode].filter(Boolean).join(' · ') }}
        to={{ place: leg.toCity ?? shortPlaceName(leg.to), line: [shortPlaceName(leg.to), leg.toAddress?.pincode].filter(Boolean).join(' · ') }}
        how={courier ? [courier, leg.dispatchMode?.toLowerCase()].filter(Boolean).join(' · ') : 'no courier yet'}
        stops={stops}
      />

      {without ? (
        <div className="mt-14">
          <Reveal tone="red" icon="bang">
            {`${without} Kept on the movement and told to the people whose case it is.`}
          </Reveal>
        </div>
      ) : null}

      <div className="move-grid mt-14">
        <div className="move-main">
          <section className="card worksheet" aria-label={goneMode ? 'It has already gone' : work.title}>
            <div className="ws-head">
              <div>
                <h2 className="ws-title">{goneMode ? 'It has already gone' : work.title}</h2>
                <span className="ws-sub">
                  {goneMode ? 'The same lines as one form. Type what happened; leave blank what did not.' : work.sub}
                </span>
              </div>
              <span className="ws-progress">{goneMode ? 'recording after the event' : work.progress}</span>
            </div>
            {goneMode ? (
              <GoneForm leg={leg} busy={busy === 'CONFIRM_DISPATCH'} onRecord={(answer) => void recordGoneNow(answer)} />
            ) : (
              work.lines.map((each) => <WorkRow key={each.key} line={each} busy={busy} onRun={runLine} />)
            )}
            {withoutPapers ? (
              <div className="ws-foot">
                <span className="r">{papersRefusal}</span>
              </div>
            ) : null}
            <div className="ws-foot">
              <span>{goneMode ? 'A fact recorded late implies the earlier ones: a collection date is the dispatch.' : work.foot}</span>
              <span className="ws-links">
                {mayRecordGone ? (
                  <LinkButton onClick={() => route.setQuery({ gone: goneMode ? null : '1' })}>
                    {goneMode ? 'Back to the worksheet' : 'It has already gone — record it after the event'}
                  </LinkButton>
                ) : null}
                <LinkButton quiet onClick={() => setShowStops(!showStops)}>
                  {showStops ? 'Hide the stops' : 'Every stop'}
                </LinkButton>
              </span>
            </div>
            {showStops ? (
              <div className="ws-stops">
                <Rail
                  nodes={railForLeg(leg, { releasedAt: releaseBehind(one.legs, leg), installs: one.requiresInstallation !== false })}
                  eyebrow={legHeadline(leg)}
                  detail={stopDetail}
                  rollback={rollback}
                />
              </div>
            ) : null}
          </section>
          {act.refusal ? <FieldMsg kind="block" error={act.refusal} onFix={onFix} context={{ holder: one.requestor }} /> : null}

          <section className="card" ref={papersCard} aria-label="Papers on this movement">
            <div className="ws-head">
              <h2 className="ws-title sm">Papers on this movement</h2>
              <span className="ws-links">
                <span className="ws-progress">{`${papers.length + (leg.challanNumber ? 1 : 0)} on file`}</span>
                {leg.challanNumber ? (
                  <LinkButton onClick={() => void downloadPapers()}>
                    <Icon name="download" size={14} />
                    {bundling ? 'Zipping' : 'Download all (zip)'}
                  </LinkButton>
                ) : null}
              </span>
            </div>
            {missing.length ? <MissingPapers missing={missing} onAttach={(code, file) => void attach(code, file)} busy={busy} /> : null}
            <AttachCards
              cards={cards}
              busy={busy}
              locked={Boolean(leg.docketSentAt)}
              onAttach={(code, file) => void attach(code, file)}
              {...(leg.docketSentAt ? {} : { onRemove: (paper: Paper) => void removePaper(paper) })}
            />
            {loose.length ? (
              <>
                <Eyebrow className="card-eyebrow">Also in the envelope</Eyebrow>
                <Papers
                  papers={loose}
                  empty=""
                  {...(leg.docketSentAt
                    ? {}
                    : {
                        right: (paper: Paper) => (
                          <LinkButton quiet onClick={() => void removePaper(paper)}>
                            {busy === `rm:${paper.id}` ? 'Removing' : 'Remove'}
                          </LinkButton>
                        ),
                      })}
                />
              </>
            ) : null}
            {requestPapers.length ? (
              <>
                <Eyebrow className="card-eyebrow">{`Came with the request, from ${one.requestor}`}</Eyebrow>
                <Papers papers={requestPapers} empty="" />
              </>
            ) : null}
            {leg.docketSentAt ? null : (
              <div className="card-body">
                <AttachButton busy={busy === 'DISPATCH_EVIDENCE'} onFile={(file) => void attach('DISPATCH_EVIDENCE', file)}>
                  Attach another paper
                </AttachButton>
              </div>
            )}
          </section>
        </div>

        <aside className="move-aside">
          {holderActions.length ? (
            <section className="card pad aside-card">
              <h2 className="ws-title sm">{`For ${one.requestor}`}</h2>
              <p className="small muted">
                {leg.dispatchedAt
                  ? `${firstNameOf(one.requestor)}’s own steps, recorded for them when they cannot.`
                  : `${firstNameOf(one.requestor)}’s own steps, offered once the box has gone.`}
              </p>
              <div className="chips">
                {holderActions.map((action) => (
                  <PillButton
                    key={action.trigger}
                    kind="outline"
                    size="sm"
                    busy={busy === action.trigger}
                    {...(action.blockedReason ? { reason: action.blockedReason } : {})}
                    onClick={() => onAct(action)}
                  >
                    {action.label}
                  </PillButton>
                ))}
              </div>
            </section>
          ) : null}

          <section className="card pad aside-card">
            <h2 className="ws-title sm">Courier</h2>
            <dl className="kv">
              <dt>Carrier</dt>
              <dd>{courier ? [courier, leg.dispatchMode?.toLowerCase()].filter(Boolean).join(' · ') : '—'}</dd>
              <dt>Token</dt>
              <dd className="mono">{leg.carrierToken ?? (leg.pickupRequestedAt || leg.pickupFormDrawn ? 'awaited' : '—')}</dd>
              <dt>AWB</dt>
              <dd className="mono">{leg.awbNumber ?? (leg.docketSentAt && !leg.dispatchedAt ? 'on the slip' : '—')}</dd>
              <dt>Pickup</dt>
              <dd>{leg.pickupDate ? shortDay(leg.pickupDate, now) : leg.dispatchedAt ? `went ${shortDay(leg.dispatchedAt, now)}` : 'to request'}</dd>
              <dt>Hand-over</dt>
              <dd>{leg.pickupContactName ? [leg.pickupContactName, leg.pickupContactPhone].filter(Boolean).join(' · ') : '—'}</dd>
            </dl>
          </section>

          {/* The desk may ask on the holder's behalf; the matrix names who decides. */}
          <MoreTime leg={leg} />

          <section className="card pad aside-card">
            <h2 className="ws-title sm">Activity</h2>
            {lastLines.length ? (
              <ul className="activity">
                {lastLines.map((entry, index) => (
                  <li key={`${entry.at}:${index}`}>
                    <span className="a-when">{formatDateTime(entry.at).slice(0, 11)}</span>
                    <span>{entry.what}</span>
                  </li>
                ))}
              </ul>
            ) : (
              history.loading ? (
                <TruckLoader size="sm" label="Reading the history." />
              ) : (
                <span className="small muted">Nothing recorded yet.</span>
              )
            )}
          </section>

          <Link href={paths.case(one.id)} className="card casegoto">
            <span>{`The whole case · ${one.caseRef}`}</span>
            <Icon name="chevR" size={16} />
          </Link>
        </aside>
      </div>

      {cancelAction ? (
        <div className="foot">
          <LinkButton quiet onClick={() => void cancel()}>
            Cancel this movement
          </LinkButton>
        </div>
      ) : null}
    </div>
  )
}

/** One line of the worksheet: its state glyph, its name, its facts, its state and its act. */
function WorkRow({ line, busy, onRun }: { line: WorkLine; busy: string | null; onRun: (what: LineAct) => void }) {
  const look = tonePill(line.tone as Tone)
  return (
    <div className={`wline t-${line.tone}${line.done ? ' done' : ''}`}>
      <span className={`wl-dot ${look.className}`} aria-hidden="true">
        <Icon name={look.icon} size={12} stroke={2.4} />
      </span>
      <span className="wl-label">{line.label}</span>
      <span className="wl-facts">
        {line.facts.map((fact, i) => (
          <span key={`${fact}-${i}`} className="wl-fact">
            {fact}
          </span>
        ))}
      </span>
      <span className="wl-state">{line.state}</span>
      <span className="wl-act">
        {line.act ? (
          line.act.primary ? (
            <Cta busy={busy === line.act.run} onClick={() => onRun(line.act?.run ?? 'pickup')}>
              {line.act.label}
            </Cta>
          ) : (
            <PillButton kind="outline" size="sm" onClick={() => onRun(line.act?.run ?? 'pickup')}>
              {line.act.label}
            </PillButton>
          )
        ) : null}
        {line.also ? (
          <PillButton kind="outline" size="sm" onClick={() => onRun(line.also?.run ?? 'pickup')}>
            {line.also.label}
          </PillButton>
        ) : null}
      </span>
    </div>
  )
}

/** What happened, typed after the event. */
interface GoneAnswer {
  pickupSentOn: string
  carrier: string
  token: string
  pickupDay: string
  eway: string
  docketSentOn: string
  dispatchedOn: string
  awb: string
}

/**
 * "It has already gone": the same lines as one form (28-Sep). The box was
 * booked and papered from Outlook; this says what happened, and whatever is
 * left blank is kept on the movement as what it went without -- never refused.
 */
function GoneForm({ leg, busy, onRecord }: { leg: LegSummary; busy: boolean; onRecord: (answer: GoneAnswer) => void }) {
  const today = new Date().toISOString().slice(0, 10)
  const { choices, fallback } = useCarriers(leg.carrierCode)
  const [pickupOutside, setPickupOutside] = useState(!leg.pickupRequestedAt && !leg.pickupFormDrawn)
  const [docketOutside, setDocketOutside] = useState(!leg.docketSentAt)
  const [answer, setAnswer] = useState<GoneAnswer>({
    pickupSentOn: today,
    carrier: leg.carrierCode ?? '',
    token: leg.carrierToken ?? '',
    pickupDay: leg.pickupDate ? leg.pickupDate.slice(0, 10) : today,
    eway: leg.ewayBillNumber ?? '',
    docketSentOn: today,
    dispatchedOn: today,
    awb: leg.awbNumber ?? '',
  })
  const set = (next: Partial<GoneAnswer>) => setAnswer((was) => ({ ...was, ...next }))
  const carrier = answer.carrier || fallback
  const ewayOk = !answer.eway.trim() || /^\d{12}$/.test(answer.eway.replace(/\s+/g, ''))
  const reason = !answer.dispatchedOn
    ? 'Say the day it left.'
    : !carrier
      ? 'Say which carrier took it.'
      : !answer.token.trim() && !answer.awb.trim()
        ? 'Give the booking token or the airway bill.'
        : !ewayOk
          ? 'An e-way bill number is twelve digits.'
          : null

  return (
    <>
      <div className="wline t-y">
        <span className="wl-label">Pickup request</span>
        <span className="wl-facts">
          {leg.pickupRequestedAt || leg.pickupFormDrawn ? (
            <span className="wl-fact">{`sent ${shortDay(leg.pickupRequestedAt ?? leg.challanDate)}`}</span>
          ) : pickupOutside ? (
            <>
              <span className="wl-fact">sent from Outlook on</span>
              <Input type="date" max={today} value={answer.pickupSentOn} onChange={(value) => set({ pickupSentOn: value })} />
            </>
          ) : (
            <span className="wl-fact">not sent</span>
          )}
        </span>
        <span className="wl-act">
          {leg.pickupRequestedAt || leg.pickupFormDrawn ? null : (
            <Check checked={pickupOutside} onChange={setPickupOutside}>
              Sent outside DIMS
            </Check>
          )}
        </span>
      </div>
      <div className="wline t-y">
        <span className="wl-label">Booking</span>
        <span className="wl-facts">
          <Chips options={choices} value={carrier} onPick={(picked) => set({ carrier: picked ?? fallback })} small />
          <Input value={answer.token} onChange={(value) => set({ token: value })} placeholder="Booking token" />
          <span className="wl-fact">collected</span>
          <Input type="date" max={today} value={answer.pickupDay} onChange={(value) => set({ pickupDay: value })} />
        </span>
      </div>
      {leg.ewayBillRequired && !leg.ewayBillNumber ? (
        <div className="wline t-y">
          <span className="wl-label">E-way bill</span>
          <span className="wl-facts">
            <Input shape="eway" value={answer.eway} onChange={(value) => set({ eway: value })} placeholder="12 digits" />
            <span className="wl-fact">attach the bill with Part B under Papers</span>
          </span>
        </div>
      ) : null}
      <div className="wline t-y">
        <span className="wl-label">Docket</span>
        <span className="wl-facts">
          {leg.docketSentAt ? (
            <span className="wl-fact">{`sent ${shortDay(leg.docketSentAt)}`}</span>
          ) : docketOutside ? (
            <>
              <span className="wl-fact">sent from Outlook on</span>
              <Input type="date" max={today} value={answer.docketSentOn} onChange={(value) => set({ docketSentOn: value })} />
            </>
          ) : (
            <span className="wl-fact">no docket went</span>
          )}
        </span>
        <span className="wl-act">
          {leg.docketSentAt ? null : (
            <Check checked={docketOutside} onChange={setDocketOutside}>
              Sent outside DIMS
            </Check>
          )}
        </span>
      </div>
      <div className="wline t-y">
        <span className="wl-label">Dispatch</span>
        <span className="wl-facts">
          <span className="wl-fact">collected on</span>
          <Input type="date" max={today} value={answer.dispatchedOn} onChange={(value) => set({ dispatchedOn: value })} />
          <span className="wl-fact">AWB</span>
          <Input value={answer.awb} onChange={(value) => set({ awb: value })} placeholder="From the slip" />
        </span>
      </div>
      <div className="gone-flag">
        <span>
          What was skipped is kept on the movement as a flag — &ldquo;dispatched without a docket on file&rdquo; — and told to the
          people whose case it is. Nothing is refused.
        </span>
        <Cta
          busy={busy}
          reason={reason}
          onClick={() =>
            onRecord({
              ...answer,
              carrier,
              pickupSentOn: pickupOutside && !leg.pickupRequestedAt && !leg.pickupFormDrawn ? answer.pickupSentOn : '',
              docketSentOn: docketOutside && !leg.docketSentAt ? answer.docketSentOn : '',
            })
          }
        >
          Record it all
        </Cta>
      </div>
    </>
  )
}

/** The day a paper went from Outlook. */
function SentOnForm({ ctl, today }: { ctl: SheetCtl<{ at: string }>; today: string }) {
  const form = useForm<{ at: string }>(
    { at: today },
    [
      required('at', 'Say the day it went.'),
      { on: 'at', when: (v) => (v.at > today ? 'It cannot have gone in the future.' : null) },
    ],
    ctl,
  )
  return (
    <Field label="Sent on">
      <Input type="date" max={today} value={form.values.at} onChange={(at) => form.set({ at })} />
      <FieldNote>{form.msg('at')}</FieldNote>
    </Field>
  )
}


// ---- the desk's own steps --------------------------------------------------


// ---- forms -----------------------------------------------------------------

/** The page's document viewer, as a sheet is handed it. */
type Viewer = ReturnType<typeof useViewer>

/** What the carrier gave back when the pickup was booked. */
interface BookingAnswer {
  carrier: string
  token: string
  waybill: string
  /** The day the carrier said it would collect: "Blue Dart collects 28-Sep". */
  pickupDay: string
}

function isCount(value: string): boolean {
  return /^[0-9]+$/.test(value.trim())
}

function isNumber(value: string): boolean {
  return /^[0-9]+(\.[0-9]+)?$/.test(value.trim())
}

/** The pickup's facts: what the carrier needs, and who hands the box over. */
const PICKUP_RULES: readonly Rule<PickupAnswer>[] = [
  { on: 'boxCount', when: (v) => (v.boxCount && !isCount(v.boxCount) ? 'Boxes is a whole number.' : null) },
  { on: 'weight', when: (v) => (v.weight && !isNumber(v.weight) ? 'Weight is a number, in kilograms.' : null) },
  required('contactName', 'Name who the carrier asks for at the pickup.'),
  required('contactPhone', 'Give the number the carrier calls at the pickup.'),
  { on: 'contactEmail', when: (v) => (v.contactEmail.trim() ? addressProblem(parseAddresses(v.contactEmail), false) : null) },
]

/** The carriers the master offers, and the one a sheet starts on. */
function useCarriers(current: string | null) {
  const carriers = useResource('reference:carriers', loadCarriers, { maxAge: 600_000 })
  const choices = (carriers.data ?? []).map((one) => ({ value: one.key, label: one.name }))
  return { choices, fallback: current ?? choices[0]?.value ?? '' }
}

/** Boxes, weight, air or road, and who hands the box over — asked the same way wherever they are asked. */
function PickupFields({ form }: { form: FormState<PickupAnswer> }) {
  const { values, set } = form
  return (
    <>
      <Eyebrow>What the carrier needs</Eyebrow>
      <div className="doc-fields mt-10">
        <div>
          <Input shape="boxes" value={values.boxCount} onChange={(v) => set({ boxCount: v })} placeholder="Boxes" inputMode="numeric" />
          <FieldNote>{form.msg('boxCount')}</FieldNote>
        </div>
        <div>
          <Input shape="weight" value={values.weight} onChange={(v) => set({ weight: v })} placeholder="Weight, kg" inputMode="decimal" />
          <FieldNote>{form.msg('weight')}</FieldNote>
        </div>
        <Toggle
          options={[
            { value: 'AIR', label: 'Air' },
            { value: 'ROAD', label: 'Road' },
          ]}
          value={values.mode}
          onPick={(mode) => set({ mode })}
        />
      </div>
      <Eyebrow className="mt-18">Who hands it over</Eyebrow>
      <div className="doc-fields mt-10">
        <div>
          <Input value={values.contactName} onChange={(v) => set({ contactName: v })} placeholder="Name" />
          <FieldNote>{form.msg('contactName')}</FieldNote>
        </div>
        <div>
          <Input shape="mobile" value={values.contactPhone} onChange={(v) => set({ contactPhone: v })} placeholder="Mobile" />
          <FieldNote>{form.msg('contactPhone')}</FieldNote>
        </div>
        <div>
          <Input value={values.contactEmail} onChange={(v) => set({ contactEmail: v })} placeholder="Email, for the docket" />
          <FieldNote>{form.msg('contactEmail')}</FieldNote>
        </div>
      </div>
    </>
  )
}

/** The pickup's facts as the movement holds them, for a sheet to start from. */
function pickupAnswerOf(leg: LegSummary, carrier: string): PickupAnswer {
  return {
    boxCount: leg.boxCount ? String(leg.boxCount) : '',
    weight: leg.approxWeightKg ? String(leg.approxWeightKg) : '',
    mode: leg.dispatchMode,
    contactName: leg.pickupContactName ?? '',
    contactPhone: leg.pickupContactPhone ?? '',
    contactEmail: leg.pickupContactEmail ?? '',
    carrier,
  }
}

/**
 * The pickup request: the facts, the carrier, and the mail they make —
 * composed here and copied from here, the form one press away in the viewer.
 */
function PickupRequestForm({
  ctl,
  leg,
  onCompose,
  viewer,
}: {
  ctl: SheetCtl<PickupAnswer>
  leg: LegSummary
  onCompose: (facts: PickupAnswer) => Promise<PickupMail | null>
  /** The page's viewer: a sheet renders outside the viewer's provider, so it is handed in. */
  viewer: Viewer
}) {
  const { choices, fallback } = useCarriers(leg.carrierCode)
  const [mail, setMail] = useState<PickupMail | null>(null)
  const [composing, setComposing] = useState(false)
  const form = useForm<PickupAnswer>(pickupAnswerOf(leg, fallback), PICKUP_RULES, ctl)
  // Once composed, the confirmation and the copy come into view: on a short window they were below the fold.
  const composed = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!mail) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    composed.current?.scrollIntoView?.({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }, [mail])
  const carrier = form.values.carrier || fallback

  const compose = async () => {
    setComposing(true)
    const composed = await onCompose({ ...form.values, carrier })
    setComposing(false)
    if (!composed) return
    setMail(composed)
    // The facts are on the movement now: closing loses nothing, so it does not ask.
    ctl.saved()
  }

  return (
    <>
      <PickupFields form={form} />
      <Eyebrow className="mt-18">Which carrier</Eyebrow>
      <div className="mt-10">
        <Chips
          options={choices}
          value={carrier}
          onPick={(picked) => {
            form.set({ carrier: picked ?? fallback })
            // A mail shown before the change names the old carrier's account.
            setMail(null)
          }}
          small
        />
      </div>
      <div className="mt-14">
        <PillButton busy={composing} reason={form.reason} onClick={() => void compose()}>
          {mail ? 'Compose it again' : 'Compose the mail'}
        </PillButton>
      </div>
      {mail ? (
        <div className="mt-14" ref={composed}>
          <Reveal tone="green" icon="tick">
            {`Composed and recorded. Copy the message into a new mail to ${carrierName(carrier) || 'the carrier'}.`}
          </Reveal>
          <div className="mt-10">
            <CopyMail subject={mail.subject} body={mail.body} html={mail.html} lead />
          </div>
          <div className="chips mt-10">
            <LinkButton
              onClick={() =>
                viewer.show({
                  id: `pickup:${leg.id}`,
                  label: 'Pickup request',
                  fileName: 'The form sent to the carrier',
                  url: dims.pickupFormUrl(leg.id),
                  as: 'page',
                })
              }
            >
              Open the form
            </LinkButton>
            <PillButton size="sm" kind="soft" external href={dims.pickupFormDownloadUrl(leg.id)}>
              Download it
            </PillButton>
          </div>
        </div>
      ) : null}
    </>
  )
}

/** The booking, as the carrier answered: which carrier, its token, the waybill if the slip is here. */
function BookingForm({ ctl, leg }: { ctl: SheetCtl<BookingAnswer>; leg: LegSummary }) {
  const { choices, fallback } = useCarriers(leg.carrierCode)
  const form = useForm<BookingAnswer>(
    { carrier: fallback, token: leg.carrierToken ?? '', waybill: leg.awbNumber ?? '', pickupDay: leg.pickupDate?.slice(0, 10) ?? '' },
    [
      { on: 'carrier', when: (v) => (v.carrier || fallback ? null : 'Pick the carrier that booked it.') },
      {
        on: 'token',
        when: (v) => (v.token.trim() || v.waybill.trim() ? null : 'Record the booking token the carrier gave back.'),
      },
    ],
    ctl,
  )
  // The master arrives after the sheet opens; the carrier it starts on arrives with it.
  useEffect(() => {
    if (!form.values.carrier && fallback) form.set({ carrier: fallback })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fallback])

  return (
    <>
      <Field label="Carrier" as="group">
        <Chips options={choices} value={form.values.carrier || fallback} onPick={(carrier) => form.set({ carrier: carrier ?? fallback })} small />
      </Field>
      <div className="doc-fields mt-12">
        <div>
          <Input value={form.values.token} onChange={(token) => form.set({ token })} placeholder="Booking token" />
          <FieldNote>{form.msg('token')}</FieldNote>
        </div>
        <Input value={form.values.waybill} onChange={(waybill) => form.set({ waybill })} placeholder="Waybill, if on the slip" />
      </div>
      <Field label="Collects on" optional>
        <Input type="date" value={form.values.pickupDay} onChange={(pickupDay) => form.set({ pickupDay })} />
      </Field>
    </>
  )
}

/**
 * The booking, changed before the docket goes: every fact it carries, as it
 * stands. A new carrier where an e-way bill is already recorded says what
 * that costs before anybody saves.
 */
function ChangeBookingForm({ ctl, leg }: { ctl: SheetCtl<BookingChange>; leg: LegSummary }) {
  const { choices, fallback } = useCarriers(leg.carrierCode)
  const form = useForm<BookingChange>(
    { ...pickupAnswerOf(leg, fallback), token: leg.carrierToken ?? '', waybill: leg.awbNumber ?? '' },
    [
      ...PICKUP_RULES,
      { on: 'token', when: (v) => (v.token.trim() || v.waybill.trim() ? null : 'A booking keeps its token or its waybill.') },
    ],
    ctl,
  )
  const carrier = form.values.carrier || fallback
  const moved = !!leg.carrierCode && carrier !== leg.carrierCode

  return (
    <>
      <Field label="Carrier" as="group">
        <Chips options={choices} value={carrier} onPick={(picked) => form.set({ carrier: picked ?? fallback })} small />
      </Field>
      {moved && leg.ewayBillNumber ? (
        <div className="mt-8">
          <Reveal tone="yellow" icon="info">
            E-way bill {leg.ewayBillNumber} names {carrierName(leg.carrierCode)} in its Part B. Update it on the portal.
          </Reveal>
        </div>
      ) : null}
      <div className="doc-fields mt-12">
        <div>
          <Input value={form.values.token} onChange={(token) => form.set({ token })} placeholder="Booking token" />
          <FieldNote>{form.msg('token')}</FieldNote>
        </div>
        <Input value={form.values.waybill} onChange={(waybill) => form.set({ waybill })} placeholder="Waybill, if on the slip" />
      </div>
      <div className="mt-18">
        <PickupFields form={form} />
      </div>
    </>
  )
}

/**
 * The docket: who it reaches, the message, and under it the facts as a table.
 *
 * The sender writes the message. The table is the movement's — both ends in
 * full, the booking, the e-way bill, every paper ticked — so changing the
 * ticks changes the table and never what somebody wrote, and a copy for
 * Outlook is rendered by the send's own code.
 */
function DocketForm({
  ctl,
  legId,
  preview,
  papers,
  opening,
  envelope,
  challan,
  viewer,
}: {
  ctl: SheetCtl<DocketAnswer>
  legId: string
  preview: DocketPreview
  papers: readonly CaseDocument[]
  /** The papers the sheet opens with ticked. */
  opening: readonly string[]
  envelope: { ewayBillRequired: boolean; ewayBillNumber: string | null; awbNumber: string | null }
  challan: { id: string; label: string; number: string | null }
  /** The page's viewer, handed in for the same reason as the pickup sheet's. */
  viewer: Viewer
}) {
  const form = useForm<DocketAnswer>(
    {
      to: addressLine([preview.to]),
      cc: addressLine(preview.cc),
      subject: preview.subject,
      body: preview.intro,
      ids: [...opening],
      acknowledge: [],
    },
    [
      { on: 'to', when: (v) => addressProblem(parseAddresses(v.to), true) },
      { on: 'cc', when: (v) => addressProblem(parseAddresses(v.cc), false) },
      required('subject', 'The docket needs a subject.'),
      required('body', 'The docket needs a message.'),
    ],
    ctl,
  )
  const { subject, body, ids } = form.values
  const to = parseAddresses(form.values.to)
  const cc = parseAddresses(form.values.cc)
  // Anybody may be named; the sender sees who is outside Acme before the papers go.
  const outside = outsideAcme([...to, ...cc])

  /*
   * The table follows the ticks. Asked of the server, which composes the rows
   * the send will use, a moment after the last tick rather than on every one.
   */
  const [rows, setRows] = useState(preview.rows)
  const ticked = ids.join(',')
  useEffect(() => {
    if (ticked === opening.join(',')) {
      setRows(preview.rows)
      return undefined
    }
    let live = true
    const timer = window.setTimeout(() => {
      previewDocket(legId, ticked ? ticked.split(',') : [])
        .then((fresh) => {
          if (live) setRows(fresh.rows)
        })
        .catch(() => undefined)
    }, 250)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticked])

  /*
   * What is wrong with the envelope as it stands, recomputed as the ticks
   * change. The server raises the same list and refuses a send whose warnings
   * have not been named, so this is the hint and that is the gate.
   */
  const warnings = docketWarnings({
    chosen: papers.filter((paper) => ids.includes(paper.id)),
    ewayBillRequired: envelope.ewayBillRequired,
    ewayBillNumber: envelope.ewayBillNumber,
    awbNumber: envelope.awbNumber,
  })
  const note = docketRecipientNote(preview.recipient)

  /*
   * Acknowledging is not a checkbox somebody has to find: seeing the warning
   * and pressing Send is the acknowledgement, and which ones were live at that
   * moment is what goes on the manifest.
   */
  const codes = warnings.map((warning) => warning.code).join(',')
  useEffect(() => {
    form.set({ acknowledge: codes ? codes.split(',') : [] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codes])

  return (
    <>
      <Field label="To">
        <Input value={form.values.to} onChange={(value) => form.set({ to: value })} />
        <FieldNote>{form.msg('to')}</FieldNote>
        {/* Who DIMS chose and why, while the line still names them. */}
        {to.length === 1 && to[0] === preview.recipient.to.toLowerCase() ? (
          <p className="hint">{docketToLine(preview.recipient)}</p>
        ) : null}
      </Field>
      <Field label="Cc" optional>
        <Input value={form.values.cc} onChange={(value) => form.set({ cc: value })} />
        <FieldNote>{form.msg('cc')}</FieldNote>
      </Field>
      {outside.length ? (
        <div className="mt-8">
          <Reveal tone="grey" icon="info">
            Outside Acme: {outside.join(', ')}
          </Reveal>
        </div>
      ) : null}
      {note ? (
        <div className="mt-8">
          <Reveal tone="yellow" icon="info">
            {note}
          </Reveal>
        </div>
      ) : null}
      {preview.spocMissing && !note ? (
        <div className="mt-8">
          <Tag tone="red" icon="bang">
            Nobody is named at the far end
          </Tag>
        </div>
      ) : null}
      <Field label="Subject">
        <Input value={subject} onChange={(value) => form.set({ subject: value })} />
        <FieldNote>{form.msg('subject')}</FieldNote>
      </Field>
      <Field label="Message">
        <Input multiline rows={6} value={body} onChange={(value) => form.set({ body: value })} />
        <FieldNote>{form.msg('body')}</FieldNote>
      </Field>
      <Eyebrow className="mt-14">Under the message</Eyebrow>
      <div className="card facts mt-6">
        {rows.map((row) => (
          <div className="korow" key={row.label}>
            <span className="fv">
              <span className="f">{row.label}</span>
              <span className="v plain">
                {row.value.split('\n').map((line) => (
                  <span className="line" key={line}>
                    {line}
                  </span>
                ))}
              </span>
            </span>
            <span />
          </div>
        ))}
      </div>
      {/*
        * For Outlook, until DIMS sends through Graph. Each copy takes what is
        * typed above now, and the message comes back rendered with its table.
        */}
      <div className="mt-10">
        <CopyMail
          compact
          to={to}
          cc={cc}
          subject={subject}
          body={body}
          fresh={() => previewDocket(legId, [...ids], body).then((mail) => ({ subject, body: mail.body, html: mail.html }))}
        />
      </div>
      <Eyebrow className="mt-18">In the envelope</Eyebrow>
      <div className="mt-8">
        <div className="envrow">
          <Check checked onChange={() => undefined}>
            The challan
          </Check>
          {challan.number ? (
            <LinkButton
              quiet
              onClick={() =>
                viewer.show({
                  id: `challan:${challan.id}`,
                  label: challan.label,
                  fileName: challan.number ?? challan.label,
                  url: dims.challanPrintUrl(challan.id),
                  downloadUrl: dims.challanPdfUrl(challan.id),
                  as: 'page',
                })
              }
            >
              Open it
            </LinkButton>
          ) : null}
        </div>
        {papers.map((paper) => (
          <div className="envrow" key={paper.id}>
            <Check
              checked={ids.includes(paper.id)}
              onChange={(on) => form.set({ ids: on ? [...ids, paper.id] : ids.filter((each) => each !== paper.id) })}
            >
              {paper.label}
              {paper.source === 'REQUEST' ? <span className="optional"> ours, not the courier&rsquo;s</span> : null}
            </Check>
            <LinkButton quiet onClick={() => viewer.show(paper)}>
              Open it
            </LinkButton>
          </div>
        ))}
      </div>
      {warnings.length ? (
        <div className="chips mt-14">
          {warnings.map((warning) => (
            <Reveal key={warning.code} tone={warning.blocking ? 'red' : 'yellow'} icon="bang">
              {warning.message}
            </Reveal>
          ))}
        </div>
      ) : null}
    </>
  )
}

interface EwayAnswer {
  number: string
  file: File | null
}

/**
 * The e-way bill's number and its paper, asked together.
 *
 * It was a single box for the number, and the paper followed whenever somebody
 * remembered — on UAT, after the docket had gone. Neither is recorded now
 * without the other; the server refuses the number alone as well.
 */
function EwayForm({ ctl, number, attached }: { ctl: SheetCtl<EwayAnswer>; number: string | null; attached: boolean }) {
  const form = useForm<EwayAnswer>(
    { number: number ?? '', file: null },
    [
      required('number', 'The number from the portal goes here.'),
      { on: 'number', when: (v) => (/^\d{12}$/.test(v.number.trim()) ? null : 'An e-way bill number is twelve digits.') },
    ],
    ctl,
  )
  return (
    <>
      <Field label="E-way bill number">
        <Input
          shape="eway"
          value={form.values.number}
          placeholder="12 digits"
          onChange={(value) => form.set({ number: value })}
        />
        <FieldNote>{form.msg('number')}</FieldNote>
      </Field>
      <Field label="The e-way bill, with Part B" as="group" optional>
        <div className="chips">
          <AttachButton onFile={(file) => form.set({ file })}>
            {form.values.file ? 'Choose another file' : 'Choose the file'}
          </AttachButton>
          {form.values.file ? <span className="small">{form.values.file.name}</span> : null}
        </div>
        <span className="hint">
          {attached ? 'Part B is on file already.' : 'Part B often comes later. Attach it here or under Papers when it does.'}
        </span>
      </Field>
    </>
  )
}

function InstallForm({ ctl, today }: { ctl: SheetCtl<{ at: string; workOrder: string }>; today: string }) {
  const form = useForm<{ at: string; workOrder: string }>(
    { at: today, workOrder: '' },
    [
      required('at', 'The installation date is what the demo window runs from.'),
      { on: 'at', when: (v) => (v.at > today ? 'An installation cannot be in the future.' : null) },
    ],
    ctl,
  )
  return (
    <>
      <Field label="Date it was installed">
        <Input type="date" max={today} value={form.values.at} onChange={(at) => form.set({ at })} />
        <FieldNote>{form.msg('at')}</FieldNote>
      </Field>
      <Field label="Work order number" optional>
        <Input value={form.values.workOrder} onChange={(workOrder) => form.set({ workOrder })} />
      </Field>
    </>
  )
}

function DispatchForm({ ctl }: { ctl: SheetCtl<{ at: string; awb: string }> }) {
  const today = new Date().toISOString().slice(0, 10)
  const form = useForm<{ at: string; awb: string }>(
    { at: today, awb: '' },
    [
      required('at', 'The date it left is what starts the clock.'),
      { on: 'at', when: (v) => (v.at > today ? 'A dispatch cannot be in the future.' : null) },
    ],
    ctl,
  )
  return (
    <>
      <Field label="Date it left">
        <Input type="date" max={today} value={form.values.at} onChange={(at) => form.set({ at })} />
        <FieldNote>{form.msg('at')}</FieldNote>
      </Field>
      <Field label="Waybill from the slip" optional>
        <Input value={form.values.awb} onChange={(awb) => form.set({ awb })} />
      </Field>
    </>
  )
}

interface GrnAnswer {
  reference: string
  condition: string | null
  note: string
}

function GrnForm({ ctl }: { ctl: SheetCtl<GrnAnswer> }) {
  const form = useForm<GrnAnswer>(
    { reference: '', condition: null, note: '' },
    [
      required('reference', 'A GRN reference is required, it is the whole evidence trail.'),
      { on: 'condition', when: (v) => (v.condition ? null : 'Record what condition the instrument arrived in.') },
    ],
    ctl,
  )
  const answer = form.values
  const set = form.set
  return (
    <>
      <Field label="GRN reference">
        <Input value={answer.reference} onChange={(reference) => set({ reference })} placeholder="From the warehouse" />
        <FieldNote>{form.msg('reference')}</FieldNote>
      </Field>
      <Field label="Condition on arrival" as="group">
        <Chips options={CONDITIONS} value={answer.condition} onPick={(condition) => set({ condition })} small />
        <FieldNote>{form.msg('condition')}</FieldNote>
      </Field>
      {answer.condition && answer.condition !== 'RECEIVED_INTACT' ? (
        <Field label="What was wrong" optional>
          <Input multiline value={answer.note} onChange={(note) => set({ note })} />
        </Field>
      ) : null}
    </>
  )
}

interface CancelAnswer {
  reasonCode: string | null
  note: string
  acknowledged: boolean
}

function CancelForm({
  ctl,
  reasons,
}: {
  ctl: SheetCtl<CancelAnswer>
  reasons: readonly { code: string; label: string }[]
}) {
  const form = useForm<CancelAnswer>(
    { reasonCode: null, note: '', acknowledged: false },
    [
      { on: 'reasonCode', when: (v) => (v.reasonCode ? null : 'Pick why it is being cancelled.') },
      {
        on: 'acknowledged',
        when: (v) =>
          v.acknowledged ? null : 'Confirm the e-way bill and the carrier pickup are cancelled outside DIMS.',
      },
    ],
    ctl,
  )
  const answer = form.values
  const set = form.set
  return (
    <>
      <Field label="Why" as="group">
        <Chips
          options={reasons.map((reason) => ({ value: reason.code, label: reason.label }))}
          value={answer.reasonCode}
          onPick={(reasonCode) => set({ reasonCode })}
          small
        />
        <FieldNote>{form.msg('reasonCode')}</FieldNote>
      </Field>
      <Field label="Note" optional>
        <Input multiline value={answer.note} onChange={(note) => set({ note })} />
      </Field>
      <div className="mt-14">
        <Check checked={answer.acknowledged} onChange={(acknowledged) => set({ acknowledged })}>
          The e-way bill and the carrier pickup are cancelled outside DIMS
        </Check>
      </div>
    </>
  )
}

// ---- finding the movement --------------------------------------------------

/**
 * The address carries a leg id — except when it came from a search hit, which
 * for an approved request carries the case id instead.
 */
/** Whichever of the two lookups answered: the movement, or the case it stands on. */
function resolve(byLeg: LegAndCase | null, byCase: CaseDetail | null): { one: CaseDetail; leg: CaseLegDetail } | null {
  if (byLeg) return { one: byLeg.case, leg: byLeg.leg }
  if (!byCase) return null
  const leg = liveLeg(byCase.legs)
  return leg ? { one: byCase, leg } : null
}
