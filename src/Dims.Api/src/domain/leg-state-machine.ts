/**
 * The leg state machine — blueprint section 5.2.
 *
 * "Transitions are validated centrally. A transition not in this table does
 * not exist." Every transition writes a LegEvent and an AuditEvent in the same
 * database transaction as the state change; that part is the application
 * layer's job. This file owns only the question of whether a transition is
 * legal and what its guards are, so it can be tested without a database.
 */

export type LegStatus =
  | 'DRAFT'
  /**
   * With the requester's FAS reviewer, before the desk. A request routed by
   * the approval matrix passes here first; one routed the old way never does.
   * Request-only, like the four after SUBMITTED: no leg is ever in it.
   */
  | 'IN_REVIEW'
  /**
   * Sent back by a reviewer, the desk or the manager, to be changed and sent
   * again. Editable like a draft, and it carries who sent it back and why.
   */
  | 'RETURNED'
  | 'SUBMITTED'
  | 'AWAITING_STOCK'
  | 'VALIDATED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CHALLAN_GENERATED'
  | 'SIGNED'
  | 'PICKUP_BOOKED'
  | 'DISPATCHED'
  | 'DELIVERED'
  | 'INSTALLED'
  | 'IN_USE'
  | 'DUE_SOON'
  | 'OVERDUE'
  | 'RELEASED'
  | 'RETURN_LEG_RAISED'
  | 'RETURN_REQUESTED'
  | 'RETURN_IN_TRANSIT'
  | 'GRN_RECORDED'
  | 'ONWARD_LEG_RAISED'
  | 'CANCELLED'

export type LegTrigger =
  | 'CREATE_DRAFT'
  | 'SUBMIT'
  /** Submit, when the matrix names a reviewer who has to see it first. */
  | 'SUBMIT_FOR_REVIEW'
  | 'PASS_REVIEW'
  | 'SEND_BACK'
  | 'HOLD_FOR_STOCK'
  | 'STOCK_AVAILABLE'
  | 'VALIDATE_AND_RESERVE'
  | 'ROUTE_FOR_APPROVAL'
  | 'AUTO_APPROVE'
  | 'APPROVE'
  | 'REJECT'
  | 'GENERATE_CHALLAN'
  | 'UPLOAD_SIGNED'
  | 'RECORD_CARRIER_TOKEN'
  | 'CONFIRM_DISPATCH'
  | 'RECORD_RETURN_DISPATCH'
  | 'CONFIRM_DELIVERY'
  | 'RECORD_INSTALLATION'
  /**
   * Recorded against a leg without moving it. Neither changes where the
   * instrument is, so neither appears in the transition table — see
   * `stayActions` in leg-actions.ts.
   */
  | 'RECORD_DEINSTALLATION'
  | 'LOG_SERVICE_CALL'
  /** The second call to Case Log India: an engineer to take it out again. */
  | 'LOG_DEINSTALL_CALL'
  /** The number Case Log India gave back, for a call logged without one. */
  | 'ADD_CASE_NUMBER'
  /** The booking's facts, changed before the docket goes. */
  | 'CHANGE_BOOKING'
  | 'ENTER_USE'
  | 'MARK_DUE_SOON'
  | 'MARK_OVERDUE'
  | 'RELEASE_FOR_MOVE'
  | 'RAISE_ONWARD_LEG'
  | 'REQUEST_RETURN'
  | 'GENERATE_RETURN_CHALLAN'
  /** A superseded return, undone: see the transition for why nobody offers it. */
  | 'REINSTATE_HOLDER'
  | 'RECORD_GRN'
  | 'CANCEL'
  /** An overrun demo given more time by the person the matrix names. */
  | 'EXTEND_ALLOWANCE'

/**
 * A booking raised to send an instrument on from where it stands, not decided yet.
 *
 * On UAT an onward move was raised, sat with its FAS reviewer, and the case
 * went on offering "Send it to another customer" — and then "Send it home" was
 * pressed as well, so one instrument had two ways out of one place. An
 * onward booking creates its movement only when it is approved, so until then
 * the only trace of it is the request, and the guards read that.
 */
export interface PendingOnward {
  readonly requestRef: string
  readonly toCity: string | null
}

/**
 * An onward booking in any of these is still waiting to become a movement:
 * the case page's pending onward move, the guard that blocks a second one, and
 * the chase board's "decide where it goes" all read this one list.
 */
export const OPEN_ONWARD_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'RETURNED',
  'SUBMITTED',
  'AWAITING_STOCK',
  'VALIDATED',
  'PENDING_APPROVAL',
] as const

/** The refusal, in the words the person pressing the button reads. */
export function pendingOnwardReason(pending: PendingOnward | null): string {
  if (!pending) return ''
  const where = pending.toCity ? ` to ${pending.toCity}` : ' on'
  return `${pending.requestRef} is already raised to send it${where}. Withdraw it first.`
}

/** Facts a guard can test. Assembled by the application layer, never fetched here. */
export interface LegGuardContext {
  readonly requestsFrozen: boolean
  readonly mandatoryDocumentsAttached: boolean
  readonly mandatoryFieldsPresent: boolean
  readonly caseIsOpen: boolean
  readonly recordedLocationMatchesShipFrom: boolean
  readonly isOnwardLeg: boolean
  readonly isFirstLeg: boolean
  readonly documentsValidated: boolean
  readonly assetReserved: boolean
  readonly valuationResolved: boolean
  readonly everyLineHasHsnAndGst: boolean
  readonly approverResolvesToExactlyOne: boolean
  readonly onwardLegRequiresApproval: boolean
  readonly taskAlreadyDecided: boolean
  readonly approverAuthorised: boolean
  readonly rejectionReasonProvided: boolean
  readonly placeOfSupplyDerivable: boolean
  readonly issuerGstinResolved: boolean
  readonly templateActive: boolean
  readonly uploadedFileIsPdf: boolean
  readonly carrierAndTokenPresent: boolean
  readonly ewayBillRecordedIfRequired: boolean
  /**
   * The docket has gone to whoever hands over the box.
   *
   * A dispatch recorded before the papers were sent means a courier arrived at
   * a warehouse whose staff had never heard of the pickup — which is the exact
   * scramble this system exists to end.
   */
  readonly docketSent: boolean
  /*
   * Part B of the e-way bill -- the vehicle -- used to gate the first dispatch
   * here. It follows the number, often by a day or two, so from 28-Sep-2026
   * the number alone lets the box go (`ewayBillRecordedIfRequired`) and the
   * paper is owed on the movement until the GRN, which still wants it on file
   * (`ewayBillOnFileIfRequired`).
   */
  readonly installationDateNotInFuture: boolean
  readonly destinationIsOriginWarehouse: boolean
  /**
   * The instrument is physically ready to be boxed.
   *
   * True when it was never installed — a plug-and-play unit has nothing to
   * de-install — and otherwise only once the de-installation is recorded. This
   * was called deInstallationEvidenceAttached and tested for a paper, which
   * conflated two different things: whether the engineer has been, and whether
   * their report has arrived. The category's document requirements still gate
   * the paper; this gates the physical fact.
   */
  readonly deInstallationComplete: boolean
  readonly grnEvidenceRefPresent: boolean
  /**
   * The slip the pickup person handed over, filed against this movement.
   *
   * The GRN is the last thing anybody records about a journey and the point at
   * which the statutory clock stops, so it is the last chance to notice that
   * the journey's own papers never arrived. Asking here is cheap; asking an
   * auditor's question in 2032 about a movement nobody can evidence is not.
   */
  readonly waybillSlipAttached: boolean
  /**
   * The e-way bill on file, where the consignment was over the threshold.
   *
   * Either the bill itself or its Part B — they are two halves of one
   * document, Part B is already gated at dispatch, and demanding both at the
   * GRN would be asking for the same paper twice. True when no bill was needed
   * at all.
   */
  readonly ewayBillOnFileIfRequired: boolean
  readonly verificationResultRecorded: boolean
  readonly cancellationAcknowledgementsComplete: boolean
  /**
   * A request sent back is sent again with a sentence saying what changed.
   * The people who see it next saw it before, and "what is different" is the
   * first thing each of them will ask. True for a first send.
   */
  readonly changeNoteProvided: boolean
  /** The person passing a review is one of the reviewers the matrix names for it. */
  readonly reviewerAuthorised: boolean
  /** The step being sent back is one the person sending it holds. */
  readonly senderAuthorised: boolean
  readonly sendBackReasonProvided: boolean
  /**
   * The request was routed by the approval matrix. A request routed the old
   * way has no rounds to go back to: its approver declines it instead.
   */
  readonly routedByMatrix: boolean
  /** An onward booking on this case waiting to be decided, which a second way out would contradict. */
  readonly pendingOnward: PendingOnward | null
}

export interface LegTransition {
  readonly from: readonly LegStatus[]
  readonly to: LegStatus
  readonly trigger: LegTrigger
  readonly description: string
  /** Returns null when allowed, or the reason it is refused. */
  readonly guard: (c: LegGuardContext) => string | null
}

const ok = (): string | null => null

const all = (...checks: readonly (readonly [boolean, string])[]): string | null => {
  for (const [passed, message] of checks) if (!passed) return message
  return null
}

/** What sending a request asks, whether it goes to a reviewer or to the desk. */
function submitChecks(c: LegGuardContext): string | null {
  return all(
    [c.mandatoryDocumentsAttached, 'Every paper this purpose requires has to be attached first.'],
    [c.mandatoryFieldsPresent, 'Some required fields are still empty.'],
    [c.changeNoteProvided, 'Say what you changed, so the people who see it again know.'],
    [!c.isOnwardLeg || c.caseIsOpen, 'The case this onward leg belongs to is not open.'],
    [
      !c.isOnwardLeg || c.recordedLocationMatchesShipFrom,
      'The instrument is not recorded at the location this leg ships from. Contact Sales Admin.',
    ],
  )
}

/**
 * The table. Order matters only for readability — lookup is by (from, trigger).
 */
export const LEG_TRANSITIONS: readonly LegTransition[] = [
  {
    from: [],
    to: 'DRAFT',
    trigger: 'CREATE_DRAFT',
    description: 'Requestor saves a draft',
    guard: (c) => all([!c.requestsFrozen, 'New requests are paused while master data is being updated.']),
  },
  {
    // From RETURNED it is the same act done again: a resubmit is a submit,
    // which is why there is no RESUBMIT trigger with a second destination.
    from: ['DRAFT', 'RETURNED'],
    to: 'SUBMITTED',
    trigger: 'SUBMIT',
    description: 'Requestor submits',
    guard: (c) => submitChecks(c),
  },
  {
    from: ['DRAFT', 'RETURNED'],
    to: 'IN_REVIEW',
    trigger: 'SUBMIT_FOR_REVIEW',
    description: 'Sent to the FAS reviewer the approval matrix names, before the desk',
    guard: (c) => submitChecks(c),
  },
  {
    from: ['IN_REVIEW'],
    to: 'SUBMITTED',
    trigger: 'PASS_REVIEW',
    description: 'The FAS reviewer passes it on to the desk',
    guard: (c) =>
      all(
        [!c.taskAlreadyDecided, 'This review has already been decided.'],
        [c.reviewerAuthorised, 'You are not a reviewer on this request.'],
      ),
  },
  {
    /*
     * Back to whoever raised it, from any of the three people who see it
     * before it is approved. Not a refusal: the request comes back as a new
     * round, and everybody sees it again with the change note on top.
     */
    from: ['IN_REVIEW', 'SUBMITTED', 'AWAITING_STOCK', 'PENDING_APPROVAL'],
    to: 'RETURNED',
    trigger: 'SEND_BACK',
    description: 'A reviewer, the desk or the manager sends it back to be changed',
    guard: (c) =>
      all(
        [c.routedByMatrix, 'Only a request routed by the approval matrix can be sent back. Turn this one down instead.'],
        [!c.taskAlreadyDecided, 'This request has already been decided.'],
        [c.senderAuthorised, 'It is not with you, so it is not yours to send back.'],
        [c.sendBackReasonProvided, 'Say what has to change, so the person it goes back to knows.'],
      ),
  },
  {
    from: ['SUBMITTED'],
    to: 'AWAITING_STOCK',
    trigger: 'HOLD_FOR_STOCK',
    description: 'Sales Admin holds for stock',
    guard: (c) => all([c.isFirstLeg, 'Only a first leg can wait for stock; an onward leg already has its instrument.']),
  },
  {
    from: ['AWAITING_STOCK'],
    to: 'SUBMITTED',
    trigger: 'STOCK_AVAILABLE',
    description: 'Stock becomes available',
    guard: ok,
  },
  {
    from: ['SUBMITTED'],
    to: 'VALIDATED',
    trigger: 'VALIDATE_AND_RESERVE',
    description: 'The review passes the booking',
    /**
     * No HSN check here — it sits one row down, on ROUTE_FOR_APPROVAL.
     *
     * The review is where a human corrects rates against MM03, and a pass
     * routes for approval in the same act. Splitting the checks keeps the
     * refusals specific: this row refuses when the review itself is
     * incomplete, the next refuses when the challan the approval will stamp
     * could not be drawn.
     */
    guard: (c) =>
      all(
        [c.documentsValidated, 'Confirm you have read the papers, not just that they exist.'],
        [c.assetReserved, 'A unit has to be reserved for this request first.'],
        [c.valuationResolved, 'The movement value could not be resolved for every line.'],
      ),
  },
  {
    from: ['VALIDATED'],
    to: 'PENDING_APPROVAL',
    trigger: 'ROUTE_FOR_APPROVAL',
    description: 'A passed review goes for approval on its own',
    /**
     * Everything the challan will need is proven before the approver is asked,
     * because approval stamps the challan in the same transaction — an
     * approver must never approve something the system then fails to issue.
     */
    guard: (c) =>
      all(
        [c.approverResolvesToExactlyOne, 'The approval matrix does not resolve to exactly one approver for this route.'],
        [
          c.everyLineHasHsnAndGst,
          'Every line needs an HSN code and GST rate before this can go for approval — the challan is drawn the moment it is approved.',
        ],
        [c.placeOfSupplyDerivable, 'Place of supply cannot be derived without a state on the ship-to address.'],
        [c.issuerGstinResolved, 'The issuing entity has no GSTIN on file.'],
        [c.templateActive, 'No active challan template is configured.'],
      ),
  },
  {
    from: ['VALIDATED'],
    to: 'APPROVED',
    trigger: 'AUTO_APPROVE',
    description: 'Category configured so an onward leg needs no approval',
    guard: (c) =>
      all(
        [c.isOnwardLeg, 'Only an onward leg can skip approval.'],
        [!c.onwardLegRequiresApproval, 'This category requires approval for onward legs.'],
      ),
  },
  {
    from: ['PENDING_APPROVAL'],
    to: 'APPROVED',
    trigger: 'APPROVE',
    description: 'Approver approves',
    guard: (c) =>
      all(
        [!c.taskAlreadyDecided, 'This request has already been decided.'],
        [c.approverAuthorised, 'Only the approver this booking was sent to can decide it.'],
      ),
  },
  {
    // From SUBMITTED it is the review turning the booking down; from
    // PENDING_APPROVAL it is the approver. Same ending, same demand for a
    // reason, and in both cases the unit goes back on offer.
    from: ['SUBMITTED', 'PENDING_APPROVAL'],
    to: 'REJECTED',
    trigger: 'REJECT',
    description: 'The review or the approver declines it',
    guard: (c) =>
      all(
        [!c.taskAlreadyDecided, 'This request has already been decided.'],
        [c.approverAuthorised, 'Only the approver this booking was sent to can decide it.'],
        [c.rejectionReasonProvided, 'A reason is required so the requestor knows what to change.'],
      ),
  },
  {
    from: ['APPROVED'],
    to: 'CHALLAN_GENERATED',
    trigger: 'GENERATE_CHALLAN',
    description: 'The approval stamps the challan — the number is allocated here, in the same act',
    guard: (c) =>
      all(
        [c.placeOfSupplyDerivable, 'Place of supply cannot be derived without a state on the ship-to address.'],
        [c.issuerGstinResolved, 'The issuing entity has no GSTIN on file.'],
        [c.templateActive, 'No active challan template is configured.'],
        [c.everyLineHasHsnAndGst, 'A challan cannot be generated without an HSN code and GST rate on every line.'],
      ),
  },
  {
    // No longer a step anything waits on: the challan is download-only and a
    // signed copy, where a customer hands one back, is attached like any
    // other paper. The row survives so legacy legs sitting at SIGNED remain
    // legal history.
    from: ['CHALLAN_GENERATED'],
    to: 'SIGNED',
    trigger: 'UPLOAD_SIGNED',
    description: 'Signed copy recorded (legacy step)',
    guard: (c) => all([c.uploadedFileIsPdf, 'The signed challan has to be a PDF.']),
  },
  {
    // Serves forward and return legs alike: once the paper exists, somebody
    // books the pickup with the 3PL outside DIMS and records the carrier and
    // the waybill number they were given.
    from: ['CHALLAN_GENERATED', 'SIGNED'],
    to: 'PICKUP_BOOKED',
    trigger: 'RECORD_CARRIER_TOKEN',
    description: 'The pickup is booked — carrier and booking token recorded',
    guard: (c) => all([c.carrierAndTokenPresent, 'Record the carrier and the booking token they returned.']),
  },
  {
    from: ['PICKUP_BOOKED'],
    to: 'DISPATCHED',
    trigger: 'CONFIRM_DISPATCH',
    description: 'Dispatch recorded, with the date it actually left',
    guard: (c) =>
      all(
        [
          c.ewayBillRecordedIfRequired,
          'This movement is over the e-way bill threshold, so an e-way bill number is required first.',
        ],
        [
          c.docketSent,
          'Send the docket first — whoever hands over the box has to have the papers before the courier arrives.',
        ],
      ),
  },
  {
    // The return twin of CONFIRM_DISPATCH. One (from, trigger) pair can only
    // have one destination, and a return goes into transit home rather than
    // out — the application picks the trigger by the leg's direction.
    from: ['PICKUP_BOOKED'],
    to: 'RETURN_IN_TRANSIT',
    trigger: 'RECORD_RETURN_DISPATCH',
    description: 'Return dispatch recorded, with the date it actually left',
    guard: (c) =>
      all(
        [
          c.ewayBillRecordedIfRequired,
          'This movement is over the e-way bill threshold, so an e-way bill number is required first.',
        ],
        [
          c.docketSent,
          'Send the docket first — whoever hands over the box has to have the papers before the courier arrives.',
        ],
      ),
  },
  {
    from: ['DISPATCHED'],
    to: 'DELIVERED',
    trigger: 'CONFIRM_DELIVERY',
    description: 'Requestor confirms receipt',
    guard: ok,
  },
  {
    // Installs get recorded late in the real world — the engineer's report
    // lands after the ageing job has already moved the leg on — and a
    // basis-INSTALLATION category legitimately re-anchors its clock then.
    from: ['DELIVERED', 'DUE_SOON', 'OVERDUE'],
    to: 'INSTALLED',
    trigger: 'RECORD_INSTALLATION',
    description: 'Installation recorded',
    guard: (c) => all([c.installationDateNotInFuture, 'An installation date cannot be in the future.']),
  },
  {
    from: ['DELIVERED', 'INSTALLED'],
    to: 'IN_USE',
    trigger: 'ENTER_USE',
    description: 'Registered with the ageing engine at both levels',
    guard: ok,
  },
  {
    // Legs genuinely rest at DELIVERED and INSTALLED now that nothing forces
    // an explicit "start the demo" click, so the ageing job reads from there.
    from: ['DELIVERED', 'INSTALLED', 'IN_USE'],
    to: 'DUE_SOON',
    trigger: 'MARK_DUE_SOON',
    description: 'Leg ageing job',
    guard: ok,
  },
  {
    from: ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON'],
    to: 'OVERDUE',
    trigger: 'MARK_OVERDUE',
    description: 'Leg ageing job',
    guard: ok,
  },
  {
    /**
     * The holder says the demo is finished.
     *
     * Nothing moves here and no destination is chosen, which is the whole
     * point: the person at the customer site knows when the demo is over, and
     * only Sales Admin knows whether the instrument is wanted at the next
     * customer or back on the shelf. Collapsing those two decisions into one
     * action is what lets a requestor route stock around the country by
     * accident.
     */
    from: ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE'],
    to: 'RELEASED',
    trigger: 'RELEASE_FOR_MOVE',
    description: 'The holder declares the demo finished and the instrument free to move',
    guard: (c) => all([c.caseIsOpen, 'The case is not open.']),
  },
  {
    from: ['IN_USE', 'DUE_SOON', 'OVERDUE', 'RELEASED'],
    to: 'ONWARD_LEG_RAISED',
    trigger: 'RAISE_ONWARD_LEG',
    description: 'Sales Admin sends it on to the next customer — the case clock carries forward untouched',
    guard: (c) =>
      all(
        [c.caseIsOpen, 'The case is not open.'],
        [!c.destinationIsOriginWarehouse, 'A movement to the origin warehouse is a return, not an onward move.'],
        [!c.pendingOnward, pendingOnwardReason(c.pendingOnward)],
      ),
  },
  {
    // The forward leg ends here. The return itself is a new leg created as a
    // side effect at RETURN_REQUESTED, exactly as an onward move is — because
    // the return draws its own RET-series challan and a leg row carries one
    // challan number (blueprint §5.2 side effects, §6.2 DEMO_RET).
    //
    // No document gate: raising the return is how the missing papers get
    // chased, and the system raises returns itself when the statutory wall is
    // close. The papers gate the challan instead — nothing can move until
    // they are in, but the intent to move is never blocked.
    from: ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE', 'RELEASED'],
    to: 'RETURN_LEG_RAISED',
    trigger: 'REQUEST_RETURN',
    description: 'The instrument is called back to the warehouse; the forward leg is superseded',
    guard: (c) =>
      all(
        [c.destinationIsOriginWarehouse, 'A return has to be addressed to the origin warehouse.'],
        [!c.pendingOnward, pendingOnwardReason(c.pendingOnward)],
      ),
  },
  {
    // The return challan is paper, not movement: it lands at
    // CHALLAN_GENERATED like its forward twin, and the leg only goes into
    // transit when somebody records that the box actually left. This is also
    // where the moved document gate lives — a de-installation report is what
    // proves the instrument can be boxed at all.
    from: ['RETURN_REQUESTED'],
    to: 'CHALLAN_GENERATED',
    trigger: 'GENERATE_RETURN_CHALLAN',
    description: 'The return challan is drawn — the RET-series number is allocated here',
    guard: (c) =>
      all(
        [c.deInstallationComplete, 'It has to be de-installed before the return challan can be drawn.'],
        [c.placeOfSupplyDerivable, 'Place of supply cannot be derived for the return leg.'],
        [c.everyLineHasHsnAndGst, 'A challan cannot be generated without an HSN code and GST rate on every line.'],
      ),
  },
  {
    /**
     * Putting the holder back, when the leg that superseded them is cancelled.
     *
     * A unit standing at a customer is still standing there whether the leg
     * raised to move it was a return or an onward booking; when that leg is
     * cancelled before anything moved, the holder's leg has to come live again
     * rather than stay stranded at a terminal "superseded" status. This used to
     * cover only the return; an onward leg cancelled at the desk left the case
     * with no live leg at all, and the instrument could never be sent home.
     *
     * Deliberately absent from ACTION_LABELS: no screen offers this, and no
     * person performs it. It exists so that the code which cancels a
     * superseding leg moves the holder's leg through the table like everything
     * else, instead of writing a status behind the table's back.
     */
    from: ['RETURN_LEG_RAISED', 'ONWARD_LEG_RAISED'],
    to: 'RELEASED',
    trigger: 'REINSTATE_HOLDER',
    description: 'The leg that superseded the holder was cancelled; the holder keeps the instrument',
    guard: (c) => all([c.caseIsOpen, 'The case is not open.']),
  },
  {
    from: ['RETURN_IN_TRANSIT'],
    to: 'GRN_RECORDED',
    trigger: 'RECORD_GRN',
    description: 'Sales Admin records the GRN on the 3PL confirmation',
    guard: (c) =>
      all(
        [c.grnEvidenceRefPresent, 'A GRN reference is required — it is the whole evidence trail.'],
        [c.verificationResultRecorded, 'Record what condition the instrument arrived in.'],
        [c.waybillSlipAttached, 'The waybill slip for this movement has not been filed.'],
        [c.ewayBillOnFileIfRequired, 'The e-way bill for this movement has not been filed.'],
      ),
  },
  {
    /*
     * More time for a demo that has overrun, granted by the person the
     * matrix names. Out of OVERDUE and into DUE_SOON rather than IN_USE:
     * installation, release, an onward move and the return are all open from
     * DUE_SOON, and RECORD_INSTALLATION is not open from IN_USE — landing
     * there would strand a unit whose installation was never recorded. The
     * ageing job marks it overdue again against the new allowance.
     */
    from: ['OVERDUE'],
    to: 'DUE_SOON',
    trigger: 'EXTEND_ALLOWANCE',
    description: 'An extension is granted and the demo clock runs on against the new allowance',
    guard: ok,
  },
  {
    // RETURN_REQUESTED is cancellable too: a return raised and then overtaken
    // by a different decision — the onward move that came through, the
    // write-off — must not sit as a live leg forever.
    from: [
      'DRAFT',
      'IN_REVIEW',
      'RETURNED',
      'SUBMITTED',
      'AWAITING_STOCK',
      'VALIDATED',
      'PENDING_APPROVAL',
      'APPROVED',
      'CHALLAN_GENERATED',
      'SIGNED',
      'PICKUP_BOOKED',
      'RETURN_REQUESTED',
    ],
    to: 'CANCELLED',
    trigger: 'CANCEL',
    description: 'The leg is cancelled — the number, if issued, stays allocated and is never reused',
    guard: (c) =>
      all([
        c.cancellationAcknowledgementsComplete,
        'Confirm the e-way bill and the carrier pickup have been cancelled outside DIMS first.',
      ]),
  },
]

/**
 * Statuses a *later* leg has taken over from. This one is history.
 *
 * Not the same as finished. A movement that raised an onward leg or a return
 * has handed the instrument on; a cancelled or rejected one never carried it.
 * None of them is the leg a screen should be drawing.
 */
export const SUPERSEDED_LEG_STATUSES: readonly LegStatus[] = [
  'ONWARD_LEG_RAISED',
  'RETURN_LEG_RAISED',
  'REJECTED',
  'CANCELLED',
]

/** Statuses from which nothing further happens on this leg. */
export const TERMINAL_LEG_STATUSES: readonly LegStatus[] = ['GRN_RECORDED', ...SUPERSEDED_LEG_STATUSES]

/**
 * Which of a case's legs a screen is about, asked two ways.
 *
 * The same reversed `find` was written out by hand at six sites, and the sets
 * inside them did not agree: five excluded `GRN_RECORDED` and one did not,
 * with a comment explaining why — "a case sitting received and unclosed needs
 * a row too, and its last leg is a GRN". Both readings are right; they are
 * answers to two different questions, and writing them out inline is what made
 * that look like a disagreement rather than a distinction.
 *
 *   `openLegOf`     what still has something to do. Used where the question is
 *                   "whose move is it" - the chase board, the auto-return job,
 *                   the desk's own queue.
 *   `liveLegOf`     what tells the story. Keeps a received leg, because a case
 *                   that is back and not yet closed still has a row, and that
 *                   row is its trip home.
 *
 * Both take the legs in the order the database returns them: by sequence,
 * ascending. They differ in one more way, and it is the point of having two.
 * `openLegOf` can answer **nothing** - a closed case has nothing open, and a
 * board that draws a row anyway is inventing work. `liveLegOf` always answers
 * for a case that has legs, because a case always has a story.
 */
export interface LegLike {
  readonly status: string
}

export function openLegOf<T extends LegLike>(legs: readonly T[]): T | undefined {
  return [...legs].reverse().find((leg) => !TERMINAL_LEG_STATUSES.includes(leg.status as LegStatus))
}

export function liveLegOf<T extends LegLike>(legs: readonly T[]): T | undefined {
  return (
    [...legs].reverse().find((leg) => !SUPERSEDED_LEG_STATUSES.includes(leg.status as LegStatus)) ??
    legs[legs.length - 1]
  )
}

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: LegStatus | null,
    readonly trigger: LegTrigger,
    readonly reason: string,
    /** The step that would make it legal, when the table knows of one. */
    readonly step: StepToward | null = null,
  ) {
    super(reason)
    this.name = 'IllegalTransitionError'
  }
}

/** A step that stands between where a leg is and what was asked of it. */
export interface StepToward {
  readonly trigger: LegTrigger
  /** Fits after "first": "the demo has to be marked finished". */
  readonly words: string
  readonly actor: StepActor
}

/** Whose job a step is. REVIEWER is the FAS cross-check the approval matrix names. */
export type StepActor = 'HOLDER' | 'SALES_ADMIN' | 'REVIEWER'

/**
 * How each step reads inside a sentence, and whose job it is.
 *
 * Wider than ACTION_LABELS because the step in the way is not always a button
 * on the screen that was refused -- an approval is somebody else's screen
 * entirely -- and a refusal that names a step nobody can see is still worth
 * more than one that names a status nobody has heard of.
 */
const STEP_WORDS: Readonly<Partial<Record<LegTrigger, readonly [string, StepActor]>>> = {
  SUBMIT: ['the request has to be sent', 'HOLDER'],
  SUBMIT_FOR_REVIEW: ['the request has to be sent', 'HOLDER'],
  PASS_REVIEW: ['the FAS reviewer has to pass it on', 'REVIEWER'],
  VALIDATE_AND_RESERVE: ['Sales Admin has to review it', 'SALES_ADMIN'],
  ROUTE_FOR_APPROVAL: ['it has to go for approval', 'SALES_ADMIN'],
  APPROVE: ['it has to be approved', 'SALES_ADMIN'],
  AUTO_APPROVE: ['it has to be approved', 'SALES_ADMIN'],
  RECORD_CARRIER_TOKEN: ['the pickup has to be booked', 'SALES_ADMIN'],
  CONFIRM_DISPATCH: ['the dispatch has to be recorded', 'SALES_ADMIN'],
  RECORD_RETURN_DISPATCH: ['the dispatch has to be recorded', 'HOLDER'],
  CONFIRM_DELIVERY: ['somebody has to confirm it arrived', 'HOLDER'],
  RECORD_INSTALLATION: ['the installation has to be recorded', 'HOLDER'],
  LOG_DEINSTALL_CALL: ['an engineer has to be booked to take it out', 'HOLDER'],
  ENTER_USE: ['the demo has to start', 'HOLDER'],
  RELEASE_FOR_MOVE: ['the demo has to be marked finished', 'HOLDER'],
  REQUEST_RETURN: ['Sales Admin has to raise the return', 'SALES_ADMIN'],
  RAISE_ONWARD_LEG: ['the onward move has to be raised', 'SALES_ADMIN'],
  GENERATE_RETURN_CHALLAN: ['the return challan has to be drawn', 'SALES_ADMIN'],
  RECORD_GRN: ['the GRN has to be recorded', 'SALES_ADMIN'],
}

/** How the refused act reads at the front of a sentence. */
const ASKED_FOR: Readonly<Partial<Record<LegTrigger, string>>> = {
  SUBMIT: 'Sending the request',
  SUBMIT_FOR_REVIEW: 'Sending the request',
  PASS_REVIEW: 'Passing it on',
  SEND_BACK: 'Sending it back',
  EXTEND_ALLOWANCE: 'Extending the demo',
  VALIDATE_AND_RESERVE: 'Reviewing it',
  ROUTE_FOR_APPROVAL: 'Sending it for approval',
  APPROVE: 'Approving it',
  REJECT: 'Declining it',
  RECORD_CARRIER_TOKEN: 'Booking the pickup',
  CONFIRM_DISPATCH: 'Recording the dispatch',
  RECORD_RETURN_DISPATCH: 'Recording the dispatch',
  CONFIRM_DELIVERY: 'Confirming it arrived',
  RECORD_INSTALLATION: 'Recording the installation',
  ENTER_USE: 'Starting the demo',
  RELEASE_FOR_MOVE: 'Marking the demo finished',
  REQUEST_RETURN: 'Sending it home',
  RAISE_ONWARD_LEG: 'Sending it to another customer',
  GENERATE_RETURN_CHALLAN: 'Drawing the return challan',
  RECORD_GRN: 'Recording the GRN',
  CANCEL: 'Cancelling it',
}

/**
 * Triggers that end a leg rather than carry it forward.
 *
 * A path that goes through a cancellation is not a way through; it is a
 * different outcome, and offering it as the next step would be advice to
 * throw the movement away.
 */
const NOT_A_WAY_FORWARD: ReadonlySet<LegTrigger> = new Set<LegTrigger>([
  'CANCEL',
  'REJECT',
  'HOLD_FOR_STOCK',
  // Back a round, not on: advice to have it sent back is advice to start over.
  'SEND_BACK',
  // A decision somebody else takes about a demo, never the way to a step.
  'EXTEND_ALLOWANCE',
])

/**
 * Steps that happen without anybody pressing anything.
 *
 * A clock marks a leg due, delivery is enough to put it in use, and the
 * challan is stamped by the approval itself. They are walked through, because
 * the leg really does pass that way, but never named: "first, the demo has to
 * start" is advice to wait, which is not advice.
 */
const HAPPENS_BY_ITSELF: ReadonlySet<LegTrigger> = new Set<LegTrigger>([
  'ENTER_USE',
  'MARK_DUE_SOON',
  'MARK_OVERDUE',
  'STOCK_AVAILABLE',
  'AUTO_APPROVE',
  'GENERATE_CHALLAN',
  'UPLOAD_SIGNED',
  'REINSTATE_HOLDER',
])

/**
 * What has to happen first.
 *
 * Asked of the table rather than written down beside it, because a second
 * copy of the order of things is a second copy that goes stale. It walks
 * outward from where the leg stands until it reaches a status the refused
 * trigger is legal in, and answers with the first step of that walk -- the one
 * thing somebody could do now.
 *
 * Null when there is no such path. That is a real answer too: a return leg
 * will never be somewhere that a delivery can be confirmed, and saying so is
 * better than inventing a step.
 */
export function stepToward(from: LegStatus, trigger: LegTrigger): StepToward | null {
  const legalIn = new Set<LegStatus>(
    LEG_TRANSITIONS.filter((t) => t.trigger === trigger).flatMap((t) => [...t.from]),
  )
  if (!legalIn.size || legalIn.has(from)) return null

  const words = (step: LegTrigger): StepToward | null => {
    const said = STEP_WORDS[step]
    return said ? { trigger: step, words: said[0], actor: said[1] } : null
  }

  // Each status remembers the first step somebody would have to take to reach
  // it. Statuses a leg drifts into on its own remember whatever came before.
  const seen = new Map<LegStatus, LegTrigger | null>([[from, null]])
  let edge: LegStatus[] = [from]
  let depth = 0
  while (edge.length && depth <= LEG_TRANSITIONS.length) {
    const next: LegStatus[] = []
    for (const at of edge) {
      for (const t of LEG_TRANSITIONS) {
        if (NOT_A_WAY_FORWARD.has(t.trigger) || !t.from.includes(at) || seen.has(t.to)) continue
        const first = seen.get(at) ?? (HAPPENS_BY_ITSELF.has(t.trigger) ? null : t.trigger)
        seen.set(t.to, first)
        if (legalIn.has(t.to) && first) return words(first)
        next.push(t.to)
      }
    }
    edge = next
    depth += 1
  }
  return null
}

export function findTransition(from: LegStatus | null, trigger: LegTrigger): LegTransition | undefined {
  return LEG_TRANSITIONS.find(
    (t) => t.trigger === trigger && (from === null ? t.from.length === 0 : t.from.includes(from)),
  )
}

/**
 * The single entry point. Returns the target status or throws with a message
 * a user can act on. A transition not in the table does not exist.
 */
export function applyLegTransition(
  from: LegStatus | null,
  trigger: LegTrigger,
  context: Partial<LegGuardContext> = {},
): LegStatus {
  const transition = findTransition(from, trigger)
  if (!transition) {
    /*
     * The refusal used to read "A leg in RETURN_REQUESTED cannot
     * CONFIRM_DELIVERY." -- two internal names and a dead end, handed to
     * somebody who had pressed a button the screen offered them. It says
     * what has to happen first instead, worked out from the table.
     */
    const step = from === null ? null : stepToward(from, trigger)
    const asked = ASKED_FOR[trigger] ?? 'That'
    throw new IllegalTransitionError(
      from,
      trigger,
      from === null
        ? `${asked} is not how a movement starts.`
        : step
          ? `${asked} comes later — first, ${step.words}.`
          : `${asked} is not something this movement can do from here.`,
      step,
    )
  }

  const refusal = transition.guard({ ...PERMISSIVE_CONTEXT, ...context })
  if (refusal) throw new IllegalTransitionError(from, trigger, refusal)

  return transition.to
}

/**
 * Guard defaults. Every flag defaults to the value that lets a transition
 * through, so a caller states only the facts that matter to the transition it
 * is attempting. The application layer is responsible for supplying the real
 * ones; the transition table decides which it reads.
 */
const PERMISSIVE_CONTEXT: LegGuardContext = {
  requestsFrozen: false,
  mandatoryDocumentsAttached: true,
  mandatoryFieldsPresent: true,
  caseIsOpen: true,
  recordedLocationMatchesShipFrom: true,
  isOnwardLeg: false,
  isFirstLeg: true,
  documentsValidated: true,
  assetReserved: true,
  valuationResolved: true,
  everyLineHasHsnAndGst: true,
  approverResolvesToExactlyOne: true,
  onwardLegRequiresApproval: true,
  taskAlreadyDecided: false,
  approverAuthorised: true,
  rejectionReasonProvided: true,
  placeOfSupplyDerivable: true,
  issuerGstinResolved: true,
  waybillSlipAttached: true,
  ewayBillOnFileIfRequired: true,
  templateActive: true,
  uploadedFileIsPdf: true,
  carrierAndTokenPresent: true,
  ewayBillRecordedIfRequired: true,
  docketSent: true,
  installationDateNotInFuture: true,
  destinationIsOriginWarehouse: false,
  deInstallationComplete: true,
  grnEvidenceRefPresent: true,
  verificationResultRecorded: true,
  cancellationAcknowledgementsComplete: true,
  changeNoteProvided: true,
  reviewerAuthorised: true,
  senderAuthorised: true,
  sendBackReasonProvided: true,
  routedByMatrix: true,
  pendingOnward: null,
}

/**
 * What can be done to this leg next, and what is stopping the rest.
 *
 * Every screen that offers a button has to answer the same question the state
 * machine already answers, and until now each one answered it for itself with
 * a hand-written list of statuses. That is two implementations of one table,
 * and the second one is always the one that goes stale.
 *
 * So the table answers it. A blocked action is returned rather than hidden,
 * because "you cannot arrange the return until the de-installation report is
 * in" is the most useful thing a control tower can be told — hiding the button
 * leaves them wondering, and wondering is what sends them back to email.
 */
export interface LegAction {
  readonly trigger: LegTrigger
  readonly to: LegStatus
  /** The words the business uses, not the trigger name. */
  readonly label: string
  /** Null when it can be done now; the refusal, when it cannot. */
  readonly blockedReason: string | null
  /** Who does this one. The holder can end a demo; only admin routes stock. */
  readonly actor: 'HOLDER' | 'SALES_ADMIN'
  /**
   * Whether doing this moves the movement on, or only records something about
   * where it already is.
   *
   * The screen needs to know, and could not: it took the first runnable action
   * as the page's primary button, and the stay actions happened to be listed
   * first. So "Log the installation call" was the big green button at every
   * stage of every journey, including on a finished demo — while "Confirm it
   * arrived", the thing the page existed to ask for, sat beside it as a quiet
   * pill.
   */
  readonly kind: 'transition' | 'stay'
  /**
   * Where this sits in the journey. Lower is sooner; the smallest runnable
   * number is the page's next step.
   *
   * A number rather than an order in the array, because the array is built
   * from two sources and a caller that concatenates them differently gets a
   * different primary button. That is exactly what happened.
   */
  readonly priority: number
  /**
   * The leg this is actually recorded against, when that is not the leg it is
   * offered on.
   *
   * One case needs it. Once the return is raised, the de-installation still
   * has to be recordable — the return challan will not draw without it — but
   * the fact belongs to the forward leg, where the engineer went. Without
   * this the action vanished at the moment it became urgent.
   */
  readonly targetLegId?: string
}

/** Sorted after every real step, and before the cancel. */
export const STAY_PRIORITY = 100
/** Always last: it is the way out, not the way on. */
export const CANCEL_PRIORITY = 200

/**
 * Trigger to label, and the order they should be offered in.
 *
 * Ageing triggers are absent on purpose: a job fires those, and a button that
 * marks something overdue is a button that fakes the clock. So are the request
 * -stage triggers, which belong to the request screens and not to a leg — and
 * so are GENERATE_CHALLAN and UPLOAD_SIGNED now: the challan is stamped by the
 * approval itself and is download-only, so a button for it would be a button
 * for something the system already did. ENTER_USE likewise: delivery is
 * enough, nobody has to declare a demo started.
 */
const ACTION_LABELS: Readonly<Partial<Record<LegTrigger, readonly [string, 'HOLDER' | 'SALES_ADMIN']>>> = {
  RECORD_CARRIER_TOKEN: ['Record the pickup — carrier and booking token', 'SALES_ADMIN'],
  CONFIRM_DISPATCH: ['Record the dispatch', 'SALES_ADMIN'],
  /*
   * The one dispatch the holder records. They are the person standing next to
   * the box when the carrier takes it away, and recording what you watched
   * happen is not starting a movement.
   */
  RECORD_RETURN_DISPATCH: ['Record the dispatch', 'HOLDER'],
  CONFIRM_DELIVERY: ['Confirm it arrived', 'HOLDER'],
  RECORD_INSTALLATION: ['Record the installation', 'HOLDER'],
  RELEASE_FOR_MOVE: ['Demo finished — free to move', 'HOLDER'],
  /*
   * The desk's, not the holder's. A requestor never starts a movement: they
   * say the demo is finished, and Sales Admin decides what happens to the
   * instrument, because they are the only desk that sees every instrument at
   * once. Sending it home picks no destination, which is why this sat with the
   * holder — but it is still a truck, a challan and a slot somebody may be
   * waiting for.
   */
  REQUEST_RETURN: ['Send it home to Chennai', 'SALES_ADMIN'],
  RAISE_ONWARD_LEG: ['Send it to another customer', 'SALES_ADMIN'],
  GENERATE_RETURN_CHALLAN: ['Draw the return challan', 'SALES_ADMIN'],
  RECORD_GRN: ['Record the GRN', 'SALES_ADMIN'],
  CANCEL: ['Cancel this leg', 'SALES_ADMIN'],
}

const ACTION_ORDER: readonly LegTrigger[] = Object.keys(ACTION_LABELS) as LegTrigger[]

/**
 * Facts a trigger asserts about itself.
 *
 * When the question is "may this be offered", the destination has not been
 * chosen yet — it is implied by which action you pick. A return means Chennai;
 * an onward move means anywhere else. Evaluating both against one shared value
 * blocks whichever one the value does not suit, which is how a case where
 * either routing was perfectly legal ended up showing two greyed-out buttons
 * and no way forward.
 */
const TRIGGER_ASSUMPTIONS: Readonly<Partial<Record<LegTrigger, Partial<LegGuardContext>>>> = {
  REQUEST_RETURN: { destinationIsOriginWarehouse: true },
  RAISE_ONWARD_LEG: { destinationIsOriginWarehouse: false },
}

export function availableLegActions(
  from: LegStatus,
  context: Partial<LegGuardContext> = {},
): readonly LegAction[] {
  const full = { ...PERMISSIVE_CONTEXT, ...context }

  return LEG_TRANSITIONS.filter((t) => t.from.includes(from) && ACTION_LABELS[t.trigger])
    .map((t) => {
      const [label, actor] = ACTION_LABELS[t.trigger]!
      const assumed = { ...full, ...(TRIGGER_ASSUMPTIONS[t.trigger] ?? {}) }
      return {
        trigger: t.trigger,
        to: t.to,
        label,
        blockedReason: t.guard(assumed),
        actor,
        kind: 'transition' as const,
        priority: t.trigger === 'CANCEL' ? CANCEL_PRIORITY : ACTION_ORDER.indexOf(t.trigger),
      }
    })
    .sort((a, b) => a.priority - b.priority)
}
