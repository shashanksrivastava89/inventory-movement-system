/**
 * The step the desk owes, when it is not a transition.
 *
 * Recording an e-way bill number, sending the docket and attaching Part B of
 * the bill are things the state machine refuses a dispatch *for*. They are not
 * transitions of their own, so when every transition on a movement is blocked,
 * the server's sentence names a job that has no button. This is that button.
 *
 * The order mirrors the API's own gates (`leg-state-machine.ts`): the e-way
 * bill number, then the docket, then Part B. The refusal it answers stays on
 * the screen underneath it, so the reader sees both the wall and the door.
 */

import type { CaseLegRow, LegSummary } from '../api/client'
import { isEwayPaper } from './eway'

export interface DeskStep {
  /** Also the attachment type code, where the step is an attachment. */
  readonly key: 'PICKUP_FORM' | 'EWAY' | 'DOCKET'
  readonly label: string
}


/**
 * Why the return challan will not draw, in the API's own words.
 *
 * `GET /cases/:id/actions` reports the transition as runnable while papers are
 * still missing, because the document gate lives in the service rather than in
 * the transition table. So the screen would show a green button that fails.
 * This is that refusal, composed the way `cases.service.ts` composes it, so
 * the sentence a person reads before pressing is the sentence they would read
 * after.
 */
export function returnPapersRefusal(missing: readonly { label: string }[]): string | null {
  if (!missing.length) return null
  const labels = missing.map((paper) => paper.label).join(' and ')
  return `${labels} ${missing.length === 1 ? 'has' : 'have'} to be attached before the return challan can be drawn.`
}

export function deskStep(leg: CaseLegRow): DeskStep | null {
  /*
   * The form comes before the booking, in both directions.
   *
   * It is the paper somebody sends the carrier to be *given* a booking token,
   * so it exists before any carrier reference does — and it was only reachable
   * from inside a sheet titled "Record the pickup booking", which is the step
   * after it. Jorja went looking for it on a return and found the booking
   * instead. It needs a challan to print against, and nothing else -- and it
   * is the step only while the movement waits for its pickup. It used to be
   * asked of anything not yet booked, which included a return already on the
   * road: CASE-2026-0013's return, in transit, said "Send the pickup request".
   */
  if (leg.challanNumber && !leg.pickupFormDrawn && leg.status === 'CHALLAN_GENERATED') {
    return { key: 'PICKUP_FORM', label: 'Send the pickup request' }
  }

  // Until the pickup is booked, the table offers that as a real transition —
  // and a leg booked before DIMS recorded tokens has no token to look at, so
  // the status is what says whether the booking has happened.
  if (leg.status !== 'PICKUP_BOOKED') return null
  /*
   * The e-way bill's number before the docket. Its paper -- Part B -- often
   * comes a day or two later, so it no longer holds the docket or the
   * dispatch back (28-Sep-2026); the movement says it is owed until it comes.
   */
  if (leg.ewayBillRequired && !leg.ewayBillNumber) {
    return { key: 'EWAY', label: 'Record the e-way bill' }
  }
  if (!leg.docketSentAt) return { key: 'DOCKET', label: 'Send the docket' }
  return null
}

/**
 * Whether a booked pickup now waits on whoever is standing next to the box.
 *
 * Once the desk has booked the carrier, recorded the e-way bill and sent the
 * docket, a pickup from a customer is the holder's to hand over. On the way
 * home they record the dispatch as well (`record`); onward to another customer
 * the desk records it (`handOver`). A box leaving Chennai waits on nobody but
 * the desk.
 *
 * Sheila's return on UAT sat under "With others" on his side and "To ship" on
 * the desk's — the wrong way round on both — and his page did not offer the
 * dispatch at all, so the desk recorded it for him.
 */
export function waitsOnTheHolder(leg: CaseLegRow): 'record' | 'handOver' | null {
  if (leg.status !== 'PICKUP_BOOKED' || deskStep(leg)) return null
  if (leg.direction === 'RETURN') return 'record'
  return leg.isOnward ? 'handOver' : null
}

// ---- the envelope ------------------------------------------------------------

/**
 * Papers the courier is meant to carry. Everything else is internal.
 *
 * Mirrors `src/Dims.Api/src/domain/docket.ts`, which is the authority: the
 * server refuses a send whose warnings have not been named, and this only
 * decides what the sheet ticks and says while it is open. `desk.test.ts` reads
 * that file and fails if the two lists part company.
 */
export const TRAVELS_WITH_THE_BOX: readonly string[] = [
  'CARRIER_PICKUP_REQUEST',
  'WAYBILL_SLIP',
  'EWAY_BILL_PART_B',
  'EWAY_BILL_COPY',
]

export interface EnvelopePaper {
  readonly id: string
  readonly documentTypeCode: string
  readonly label: string
  readonly source: 'REQUEST' | 'DESK'
}

/**
 * Which papers start ticked.
 *
 * The envelope used to arrive with the customer request letter, the
 * authorisation form and the signed evaluation agreement already chosen —
 * internal papers, going out to whoever hands over the box, with nothing
 * saying they had been picked. The desk's own papers are what the courier
 * needs; a requestor's can still be chosen, and choosing it is now a decision
 * somebody made.
 */
export function docketDefaults(papers: readonly EnvelopePaper[]): string[] {
  return papers
    .filter((paper) => paper.source === 'DESK' || TRAVELS_WITH_THE_BOX.includes(paper.documentTypeCode))
    .map((paper) => paper.id)
}

export type DocketWarningCode = 'EWAY_COPY_MISSING' | 'WAYBILL_SLIP_MISSING' | 'REQUEST_PAPERS_INCLUDED'

export interface DocketWarning {
  readonly code: DocketWarningCode
  readonly message: string
  /** A wall rather than a warning: the e-way bill above the threshold. Send does not wave it through. */
  readonly blocking?: boolean
}

/** What is wrong with this envelope. Warnings, except the e-way bill, which is a wall. */
export function docketWarnings(check: {
  readonly chosen: readonly EnvelopePaper[]
  readonly ewayBillRequired: boolean
  readonly ewayBillNumber: string | null
  readonly awbNumber: string | null
}): DocketWarning[] {
  const warnings: DocketWarning[] = []
  const has = (code: string) => check.chosen.some((paper) => paper.documentTypeCode === code)

  if (check.ewayBillRequired && !check.chosen.some((paper) => isEwayPaper(paper.documentTypeCode))) {
    warnings.push({
      code: 'EWAY_COPY_MISSING',
      message: check.ewayBillNumber
        ? 'The e-way bill has to go in the envelope. A checkpoint asks for the paper, not the number.'
        : 'This consignment needs an e-way bill. Record it, with its paper, before the docket goes.',
      blocking: true,
    })
  }
  if (check.awbNumber && !has('WAYBILL_SLIP')) {
    warnings.push({
      code: 'WAYBILL_SLIP_MISSING',
      message: 'The carrier gave a waybill slip and it is not in the envelope.',
    })
  }
  const internal = check.chosen.filter((paper) => paper.source === 'REQUEST')
  if (internal.length) {
    warnings.push({
      code: 'REQUEST_PAPERS_INCLUDED',
      message:
        internal.length === 1
          ? `${internal[0]?.label} is one of ours, not the courier's. It will go to whoever hands over the box.`
          : `${internal.length} of these are internal papers. They will go to whoever hands over the box.`,
    })
  }
  return warnings
}

/**
 * Why the docket is going where it is going, when somebody stood in.
 *
 * The docket for a box standing in Chennai went to Constance in Ahmedabad,
 * because the demo room had no mailbox on file and the requestor was the
 * fallback, chosen silently. The fallback is the lane's Sales Admin now, and
 * the sentence is the server's own, verbatim, so the preview and the send
 * cannot disagree about who stood in or why.
 */
export function docketRecipientNote(recipient: { readonly note: string | null }): string | null {
  return recipient.note
}

/**
 * Who the composed To line reaches, and the rule that chose them:
 * "Murugan · the demo room contact". The sender should know why an address
 * is there before deciding whether to change it.
 */
export function docketToLine(recipient: {
  readonly to: string
  readonly toName: string | null
  readonly rule: string
}): string {
  return `${recipient.toName ?? recipient.to} · ${recipient.rule}`
}

// ---- the booking --------------------------------------------------------------

/** The pickup's facts as a sheet holds them: text, as typed. */
export interface PickupAnswer {
  boxCount: string
  weight: string
  mode: 'AIR' | 'ROAD' | null
  contactName: string
  contactPhone: string
  contactEmail: string
  /** Who is being asked. The form prints our account code with them. */
  carrier: string
}

/** A booking as the change sheet holds it: the pickup's facts, and what the carrier gave back. */
export interface BookingChange extends PickupAnswer {
  token: string
  waybill: string
}

/** A booking's change as `POST /legs/:id/booking` takes it. */
export interface BookingEdit {
  carrierCode?: string
  carrierToken?: string
  awbNumber?: string
  pickupContactName?: string
  pickupContactPhone?: string
  pickupContactEmail?: string
  boxCount?: number
  approxWeightKg?: number
  dispatchMode?: 'AIR' | 'ROAD'
}

/**
 * Only what the sheet changed, in the words `POST /legs/:id/booking` takes:
 * absent leaves a field as it is, an empty string clears it. Sending every
 * field would record a change for each one somebody merely looked at.
 */
export function bookingChanges(
  leg: Pick<
    LegSummary,
    | 'carrierCode'
    | 'carrierToken'
    | 'awbNumber'
    | 'boxCount'
    | 'approxWeightKg'
    | 'dispatchMode'
    | 'pickupContactName'
    | 'pickupContactPhone'
    | 'pickupContactEmail'
  >,
  answer: BookingChange,
): BookingEdit {
  const out: BookingEdit = {}
  const text = (field: 'carrierToken' | 'awbNumber' | 'pickupContactName' | 'pickupContactPhone' | 'pickupContactEmail', now: string, was: string | null) => {
    if (now.trim() !== (was ?? '')) out[field] = now.trim()
  }
  if (answer.carrier && answer.carrier !== leg.carrierCode) out.carrierCode = answer.carrier
  text('carrierToken', answer.token, leg.carrierToken)
  text('awbNumber', answer.waybill, leg.awbNumber)
  text('pickupContactName', answer.contactName, leg.pickupContactName)
  text('pickupContactPhone', answer.contactPhone, leg.pickupContactPhone)
  text('pickupContactEmail', answer.contactEmail.toLowerCase(), leg.pickupContactEmail)
  if (answer.boxCount.trim() && Number(answer.boxCount) !== leg.boxCount) out.boxCount = Number(answer.boxCount)
  if (answer.weight.trim() && Number(answer.weight) !== leg.approxWeightKg) out.approxWeightKg = Number(answer.weight)
  if (answer.mode && answer.mode !== leg.dispatchMode) out.dispatchMode = answer.mode
  return out
}
