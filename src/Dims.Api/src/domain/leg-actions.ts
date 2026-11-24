/**
 * The facts a leg's next actions depend on, gathered in one place.
 *
 * Three screens now ask "what can be done to this leg" — the requestor's own
 * view, the chase board and the case detail — and each one used to answer it
 * with its own list of statuses. This turns the question into one call against
 * the transition table, so a new transition shows up on every screen at once
 * and a removed one disappears from every screen at once.
 *
 * Pure, like everything else in `domain/` (C-1): the caller supplies the facts,
 * this file only decides what follows from them.
 */

import { availableLegActions, STAY_PRIORITY, type LegAction, type LegStatus, type PendingOnward } from './leg-state-machine'

export interface LegFacts {
  readonly status: LegStatus
  /**
   * Which way this leg points. A pickup-booked leg has two dispatch rows in
   * the table — out into the field, or into transit home — and only the one
   * matching the leg's own direction may ever be offered.
   */
  readonly direction: 'FORWARD' | 'RETURN'
  readonly caseIsOpen: boolean
  /** Document type codes actually attached to this leg. */
  readonly attachedDocumentTypeCodes: readonly string[]
  readonly everyLineHasHsnAndGst: boolean
  readonly hasEwayBill: boolean
  readonly requiresEwayBill: boolean
  /** The docket has gone to whoever hands over the box. */
  readonly docketSent: boolean
  /**
   * This movement has already been dispatched once.
   *
   * Re-recording is how a wrong dispatch date is corrected, so the paper gates
   * that guard the first dispatch do not guard the correction.
   */
  readonly alreadyDispatched: boolean
  /** Facts about the stay, for the two stages that are not transitions. */
  readonly delivered: boolean
  /** Whether it was ever installed. A plug-and-play unit never is. */
  readonly installed: boolean
  readonly deInstalled: boolean
  readonly serviceCallLogged: boolean
  /** The number Case Log India gave back for the installation call. Absent reads as none. */
  readonly caseNumberRecorded?: boolean | undefined
  /** The second call — the engineer who takes it out. */
  readonly deInstallCallLogged: boolean
  /** Where the purpose needs a case log: A, C, G and H — evaluation, both stand-bys, tender. */
  readonly expectsInstallation: boolean
  /** An onward booking waiting on this case: neither onward nor home is offered while it waits. */
  readonly pendingOnward?: PendingOnward | null | undefined
  /**
   * The forward leg this return is bringing home, when there is one.
   *
   * A return leg needs to know about it for exactly one reason: the
   * de-installation is recorded against the *forward* leg, because that is
   * where the engineer went, and it is still owed after the return is raised —
   * the return challan will not draw without it. Offered only on the leg the
   * person is actually looking at, pointing at the leg it belongs to.
   */
  readonly heldLeg?:
    | {
        readonly id: string
        readonly installed: boolean
        readonly deInstalled: boolean
        /** Its own column: the call is logged against the leg the engineer goes to. */
        readonly deInstallCallLogged?: boolean | undefined
      }
    | undefined
}

/**
 * Statuses in which an instrument is physically at a customer.
 *
 * Two of the business's stages are not transitions at all: de-installation and
 * logging the service call. Neither moves the leg anywhere — the instrument is
 * at the customer before and after — so neither belongs in the transition
 * table, where every entry answers "what does this become". They are facts
 * about the stay, like the installation date, and they are offered here so that
 * "what can be done to this leg" still has exactly one answer.
 */
const AT_THE_CUSTOMER: readonly LegStatus[] = ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE', 'RELEASED']

/**
 * When taking the instrument out is a thing that might actually have happened.
 *
 * "Record the de-installation" used to appear the minute an instrument was
 * installed — on day zero of a ninety-day demo, asking somebody to record the
 * undoing of something they had just done. The engineer does not come back
 * until the demo is over, so neither does the question.
 *
 * `DUE_SOON` and `OVERDUE` are in because an engineer is sometimes there
 * before the paperwork catches up; and `RELEASED` because that is the normal
 * moment. Earlier than that, the finish sheet asks — "has the engineer taken
 * it out?" — which is the one place the early case comes up.
 */
const THE_DEMO_IS_OVER: readonly LegStatus[] = ['DUE_SOON', 'OVERDUE', 'RELEASED']

/**
 * Where the installation call can be asked for.
 *
 * From the moment the instrument is on its way — Jorja: "the caselog email can
 * be sent as soon as the item leaves the origin". Earlier than the arrival,
 * because Case Log India schedules an engineer from a queue and a call logged
 * the day the box lands is an engineer a week late; not before the dispatch,
 * because until then there is no date to give them. It was offered from the
 * approval, and on the way home too, where there is nothing to install.
 */
const CALL_CAN_BE_LOGGED: readonly LegStatus[] = ['DISPATCHED', ...AT_THE_CUSTOMER]

/**
 * Where the second call can be asked for.
 *
 * From the moment the demo is over — which is when the de-installation becomes
 * knowable — through the return being raised, which is where it sits while the
 * challan waits on the engineer's report.
 */
const DEINSTALL_CAN_BE_BOOKED: readonly LegStatus[] = [...THE_DEMO_IS_OVER, 'RETURN_REQUESTED']

function stayActions(facts: LegFacts): readonly LegAction[] {
  const out: LegAction[] = []

  /*
   * The booking, changed where it rests: a different carrier, a new token, a
   * corrected weight. Once the docket has gone it names this booking, and the
   * way back is the rail's rollback — said in words, not hidden.
   */
  if (facts.status === 'PICKUP_BOOKED') {
    out.push({
      trigger: 'CHANGE_BOOKING',
      to: facts.status,
      label: 'Change the booking',
      blockedReason: facts.docketSent
        ? 'The docket has gone with this booking, so it names the old one. Roll back to change it.'
        : null,
      actor: 'SALES_ADMIN',
      kind: 'stay',
      priority: STAY_PRIORITY,
    })
  }

  const callable = facts.direction === 'FORWARD' && facts.expectsInstallation && CALL_CAN_BE_LOGGED.includes(facts.status)
  /*
   * The call books the engineer who installs it, so it is asked for until the
   * installation is recorded and not after the demo is over. It was offered on
   * a released demo -- "Log the installation call" as the next step of a demo
   * that had finished, installed, with the engineer long gone.
   */
  if (callable && !facts.serviceCallLogged && !facts.installed && !THE_DEMO_IS_OVER.includes(facts.status)) {
    out.push({
      trigger: 'LOG_SERVICE_CALL',
      to: facts.status,
      label: 'Log the installation call',
      blockedReason: null,
      actor: 'HOLDER',
      kind: 'stay',
      priority: STAY_PRIORITY,
    })
  }

  /*
   * The number, for a call logged without one.
   *
   * It comes back from Case Log India days after the mail, and the delivery
   * asks for it; this is the way to add it whenever it lands after that.
   */
  if (callable && facts.serviceCallLogged && !facts.caseNumberRecorded) {
    out.push({
      trigger: 'ADD_CASE_NUMBER',
      to: facts.status,
      label: 'Add the case log number',
      blockedReason: null,
      actor: 'HOLDER',
      kind: 'stay',
      priority: STAY_PRIORITY,
    })
  }

  /**
   * The call that books the engineer to take it out.
   *
   * The same queue as the installation call and the same lead time, so it is
   * offered from the moment the demo is over rather than when somebody
   * remembers. Only where there was an installation to undo, and only until the
   * instrument is actually out.
   *
   * It needed its own columns: one pair meant this could never be logged once
   * the installation call had been, and a de-installation waiting on an
   * engineer nobody asked for is the commonest reason a return misses its
   * window.
   */
  if (
    facts.expectsInstallation &&
    // The column of the leg the engineer goes to: a return asked about it read
    // its own, which is never set, and offered the call again for ever.
    !(facts.heldLeg ? facts.heldLeg.deInstallCallLogged : facts.deInstallCallLogged) &&
    (facts.heldLeg?.installed ?? facts.installed) &&
    !(facts.heldLeg?.deInstalled ?? facts.deInstalled) &&
    DEINSTALL_CAN_BE_BOOKED.includes(facts.status)
  ) {
    out.push({
      trigger: 'LOG_DEINSTALL_CALL',
      to: facts.status,
      label: 'Book the engineer to take it out',
      blockedReason: null,
      actor: 'HOLDER',
      kind: 'stay',
      priority: STAY_PRIORITY,
      ...(facts.heldLeg ? { targetLegId: facts.heldLeg.id } : {}),
    })
  }

  /**
   * The de-installation, still askable once the return has been raised.
   *
   * It used to disappear at that moment. The forward leg went to
   * RETURN_LEG_RAISED, the live leg became the return, and the return's own
   * status is not one where anything is "at the customer" — so the action was
   * offered nowhere, while the return challan sat blocked on the very fact
   * nobody could now record. The requestor's page said "Your part is done"
   * over a list of two papers that were theirs.
   *
   * Only while the return is still waiting for it, which is to say only at
   * RETURN_REQUESTED. Once the challan is drawn the fact is already recorded —
   * the challan cannot draw without it — and on a movement that has reached
   * Chennai the question is moot. Offering it there asks somebody to record
   * the undoing of something that finished a fortnight ago.
   */
  if (facts.status === 'RETURN_REQUESTED' && facts.heldLeg?.installed && !facts.heldLeg.deInstalled) {
    out.push({
      trigger: 'RECORD_DEINSTALLATION',
      to: facts.status,
      label: 'Record the de-installation',
      blockedReason: null,
      actor: 'HOLDER',
      kind: 'stay',
      priority: STAY_PRIORITY,
      targetLegId: facts.heldLeg.id,
    })
  }

  if (!AT_THE_CUSTOMER.includes(facts.status)) return out

  /**
   * De-installation, offered only where there was an installation.
   *
   * Two changes from before. It is the holder's action, not Sales Admin's —
   * they, or the engineer standing beside them, are the ones who know it has
   * come out, and marking it as Sales Admin's meant the requestor's screen
   * filtered the button away and nobody could record it at all. And it is not
   * offered for a unit that was never installed, which was asking people to
   * confirm the undoing of something that never happened.
   */
  if (facts.installed && !facts.deInstalled && THE_DEMO_IS_OVER.includes(facts.status)) {
    out.push({
      trigger: 'RECORD_DEINSTALLATION',
      to: facts.status,
      label: 'Record the de-installation',
      blockedReason: null,
      actor: 'HOLDER',
      kind: 'stay',
      priority: STAY_PRIORITY,
    })
  }

  return out
}

/** The dispatch twin the other direction owns, per direction. */
const WRONG_DIRECTION: Record<LegFacts['direction'], readonly LegAction['trigger'][]> = {
  FORWARD: ['RECORD_RETURN_DISPATCH'],
  RETURN: ['CONFIRM_DISPATCH', 'CONFIRM_DELIVERY'],
}

/**
 * Everything that can be done to this movement, in the order it should be
 * offered.
 *
 * Sorted by priority rather than left in the order the two sources happen to
 * concatenate. That concatenation *was* the order, with the stay actions
 * first, and the screen took the first runnable one as its primary button —
 * which is why "Log the installation call" was the big green button at every
 * stage of every journey.
 */
export function actionsForLeg(facts: LegFacts): readonly LegAction[] {
  return [
    ...stayActions(facts),
    ...availableLegActions(facts.status, {
    caseIsOpen: facts.caseIsOpen,
    pendingOnward: facts.pendingOnward ?? null,
    everyLineHasHsnAndGst: facts.everyLineHasHsnAndGst,
    ewayBillRecordedIfRequired: !facts.requiresEwayBill || facts.hasEwayBill,
    // The GRN is the last chance to notice a journey's own papers never
    // arrived, and the first moment nobody has a reason to look again.
    waybillSlipAttached: facts.attachedDocumentTypeCodes.includes('WAYBILL_SLIP'),
    ewayBillOnFileIfRequired:
      !facts.requiresEwayBill ||
      facts.attachedDocumentTypeCodes.includes('EWAY_BILL_COPY') ||
      facts.attachedDocumentTypeCodes.includes('EWAY_BILL_PART_B'),
    docketSent: facts.docketSent,

    // The destination is not set here. It is implied by the trigger — a return
    // means Chennai, an onward move means anywhere else — and the transition
    // table applies that assumption per action.

    // The paper gate, told truthfully. It blocks the return challan — not the
    // return itself — and the blocked reason names the thing to go and chase.
    /**
     * Ready to be boxed: nothing was installed, or what was installed has been
     * taken out. The FSR is a separate obligation, enforced by the category's
     * return-phase document requirements.
     */
    deInstallationComplete: !facts.installed || facts.deInstalled,

    /**
     * Facts a form supplies at the moment the action is taken. Reporting these
     * as blocked would grey out every button that opens a dialogue — the
     * carrier token is typed into the pickup form, not held beforehand — so
     * they are assumed present here and enforced for real by the transition
     * when the form is submitted.
     */
    carrierAndTokenPresent: true,
    grnEvidenceRefPresent: true,
    verificationResultRecorded: true,
    installationDateNotInFuture: true,
    uploadedFileIsPdf: true,
    cancellationAcknowledgementsComplete: true,
    }).filter((a) => !WRONG_DIRECTION[facts.direction].includes(a.trigger)),
  ].sort((a, b) => a.priority - b.priority)
}

export type { LegAction }
