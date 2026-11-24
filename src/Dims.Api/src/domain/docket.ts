/**
 * What rides the docket, what is missing from it, and what actually went.
 *
 * Three findings from the walk live here, and all three are the same mistake:
 * the screen decided something on the sender's behalf and did not say so.
 *
 *  - **The envelope ticked the requestor's papers by default.** The customer
 *    request letter, the authorisation form and the signed evaluation
 *    agreement went out to whoever hands over the box. Those are internal
 *    papers; the courier needs the challan, the waybill slip and the e-way
 *    copy. Nothing said they had been chosen.
 *
 *  - **A >₹50,000 consignment's docket went with the e-way bill *number* and
 *    no e-way *copy*.** The number was recorded, the picture of it was not
 *    attached, and no warning existed, so the box travelled without the one
 *    paper a checkpoint asks for.
 *
 *  - **"Sent with the docket" was shown against every paper on the movement**
 *    the moment `docketSentAt` was set — including Part B of the e-way bill,
 *    attached afterwards. A false statement, in the one place a person checks
 *    what an auditor will be given.
 *
 * Pure (blueprint C-1): every input is a fact the caller already has, so the
 * screen and the server can reach the same answer without a round trip.
 */

import { isEwayPaper } from './eway'

/**
 * Papers the courier is meant to carry. Everything else is internal.
 *
 * By the codes papers are actually filed under. The list used to name
 * `EWAY_BILL`, `PICKUP_REQUEST`, `PACKING_LIST` and `DELIVERY_CHALLAN`, none of
 * which is a paper anybody can attach — so a filed e-way copy read as one of
 * ours, and the challan, which leads every docket as a stored snapshot rather
 * than an attachment, was never in the list's reach anyway.
 */
export const TRAVELS_WITH_THE_BOX: readonly string[] = [
  'CARRIER_PICKUP_REQUEST',
  'WAYBILL_SLIP',
  'EWAY_BILL_PART_B',
  'EWAY_BILL_COPY',
]

export interface DocketPaperFacts {
  readonly id: string
  readonly documentTypeCode: string
  readonly label: string
  /** 'REQUEST' for the requestor's papers, 'DESK' for the desk's own. */
  readonly source: 'REQUEST' | 'DESK'
}

/**
 * Which papers start ticked.
 *
 * The desk's own papers, because those are what the courier needs. A
 * requestor's paper is never ticked by default — it can still be chosen, and
 * sometimes should be, but choosing it has to be a decision somebody made.
 */
export function docketDefaults(papers: readonly DocketPaperFacts[]): string[] {
  return papers
    .filter((paper) => paper.source === 'DESK' || TRAVELS_WITH_THE_BOX.includes(paper.documentTypeCode))
    .map((paper) => paper.id)
}

export type DocketWarningCode = 'EWAY_COPY_MISSING' | 'WAYBILL_SLIP_MISSING' | 'REQUEST_PAPERS_INCLUDED'

export interface DocketWarning {
  readonly code: DocketWarningCode
  readonly message: string
  /**
   * A wall rather than a warning: naming it does not let the docket go.
   *
   * The e-way bill above the threshold, and only that. It was acknowledged by
   * pressing Send like any other warning, which is how both legs of
   * CASE-2026-0004 left with the paper attached after the docket had gone.
   */
  readonly blocking?: boolean
}

export interface DocketCheck {
  /** Papers chosen for this envelope. */
  readonly chosen: readonly DocketPaperFacts[]
  /** Every paper the case holds, chosen or not. */
  readonly available: readonly DocketPaperFacts[]
  /** True when the consignment is over the e-way threshold. */
  readonly ewayBillRequired: boolean
  /** The number, where one has been recorded. */
  readonly ewayBillNumber: string | null
  /** The carrier's waybill, where one has been recorded. */
  readonly awbNumber: string | null
}

/**
 * What is wrong with this envelope, in the sender's words.
 *
 * Warnings, never refusals on their own: the desk sometimes has a reason, and
 * a system that will not send is a system somebody sends around. The send asks
 * for them to be acknowledged by name, which is the difference between a
 * decision and an accident, and records which ones were waved through.
 */
export function docketWarnings(check: DocketCheck): DocketWarning[] {
  const warnings: DocketWarning[] = []
  const has = (code: string) => check.chosen.some((paper) => paper.documentTypeCode === code)

  /*
   * Without a number the docket cannot go: the consignment has no e-way bill.
   * With the number and no paper it may (28-Sep-2026) -- Part B follows the
   * number by a day or two -- and the sender says so by name, as with any
   * other warning, so the paper is sent on when it comes.
   */
  if (check.ewayBillRequired && !check.chosen.some((paper) => isEwayPaper(paper.documentTypeCode))) {
    warnings.push({
      code: 'EWAY_COPY_MISSING',
      message: check.ewayBillNumber
        ? `E-way bill ${check.ewayBillNumber} is recorded and its paper is not attached yet. Send it on when Part B is ready.`
        : 'This consignment needs an e-way bill. Record its number before the docket goes.',
      blocking: !check.ewayBillNumber,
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

// ---- what actually went ----------------------------------------------------

export interface SentFacts {
  /** When this paper was uploaded. */
  readonly uploadedAt: Date
  /** Sends whose manifest names this paper. Empty when it was in none. */
  readonly inSends: readonly { readonly sentAt: Date }[]
  /** The movement's last docket, for movements that predate the manifest. */
  readonly legDocketSentAt: Date | null
  /** True when this movement has manifests at all. */
  readonly legHasManifest: boolean
}

export interface SentVerdict {
  /** When it went, where DIMS knows. */
  readonly at: Date | null
  /** False when this is inferred from timestamps rather than recorded. */
  readonly certain: boolean
}

/**
 * Whether this paper was in an envelope, and whether we actually know.
 *
 * Recorded where there is a manifest. Where there is not — a movement whose
 * docket went before these tables existed — it is inferred from the one thing
 * that is still certain: a paper uploaded *after* the docket cannot have been
 * in it. A paper uploaded before it probably was, and the screen says
 * "probably" rather than claiming it.
 */
export function sentInDocket(facts: SentFacts): SentVerdict {
  const recorded = [...facts.inSends].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())[0]
  if (recorded) return { at: recorded.sentAt, certain: true }
  if (facts.legHasManifest) return { at: null, certain: true }
  if (!facts.legDocketSentAt) return { at: null, certain: true }
  if (facts.uploadedAt.getTime() > facts.legDocketSentAt.getTime()) return { at: null, certain: true }
  return { at: facts.legDocketSentAt, certain: false }
}
