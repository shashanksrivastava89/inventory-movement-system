/**
 * The shapes a journey test needs, built once.
 *
 * Four test files carried their own `leg()` and two carried their own
 * `demoCase()`, all near-identical and none quite the same: one started at
 * CHALLAN_GENERATED and one at PICKUP_BOOKED, one gave the leg a carrier and
 * the others did not, and the challan dates differed by nine days for no
 * reason anybody could name. Adding a field to `LegSummary` meant finding all
 * six, and a test that failed because of a fixture's accident rather than the
 * code was a morning gone.
 *
 * So: one builder per shape, every field at its least interesting value, and
 * each test says what it is actually about in the override. A fixture should
 * be boring — the only thing that stands out in a test body ought to be the
 * fact under test.
 */

import type { CaseClock, CaseLegRow, CaseSummary, LegAction, LegSummary, RequestSummary } from '../../api/client'

/**
 * The day these fixtures are written against.
 *
 * Fixed rather than `new Date()`, because a clock that moves turns a passing
 * test into a failing one at midnight, and the failure names a date rather
 * than a cause.
 */
export const NOW = '2026-09-20T09:00:00.000Z'

/** A clock that has started, is well inside the limit and has stopped nothing. */
export function clock(over: Partial<CaseClock> = {}): CaseClock {
  return {
    elapsedDays: 3,
    limitDays: 180,
    remainingDays: 177,
    started: true,
    stopped: false,
    breached: false,
    dueDate: null,
    ...over,
  }
}

/**
 * A forward movement with its challan drawn and nothing else done.
 *
 * The earliest state a leg can be in that is still worth looking at: there is
 * paper, and nothing has moved. Every later state is this plus a stamp, which
 * is what makes it the right default — a test asking about dispatch says
 * `leg({ status: 'DISPATCHED', dispatchedAt: … })` and the reader sees exactly
 * what that test added.
 */
export function leg(over: Partial<LegSummary> = {}): LegSummary {
  return {
    id: 'leg-1',
    legSequence: 1,
    direction: 'FORWARD',
    isOnward: false,
    hop: 1,
    hops: 1,
    challanNumber: 'DEMO/001/26',
    status: 'CHALLAN_GENERATED',
    from: 'Chennai',
    to: 'MERIDIAN PATHOLOGY LAB LTD',
    toCity: 'New Delhi',
    fromCity: 'Chennai',
    ewayBillNumber: null,
    challanDate: '2026-09-10T09:00:00Z',
    pickupRequestedAt: null,
    ewayBillRequired: false,
    ewayBillRequestedAt: null,
    carrierCode: null,
    carrierToken: null,
    awbNumber: null,
    boxCount: null,
    approxWeightKg: null,
    dispatchMode: null,
    pickupContactName: null,
    pickupContactPhone: null,
    pickupContactEmail: null,
    pickupFormDrawn: false,
    pickupBookedAt: null,
    docketSentAt: null,
    docketTo: { to: 'x@example.com', toName: null, cc: [], spocMissing: false, rule: 'the demo room contact', note: null },
    dispatchedAt: null,
    deliveredAt: null,
    installedAt: null,
    cancellationRequestedAt: null,
    cancellationNote: null,
    deInstallRequestedAt: null,
    deInstalledAt: null,
    caseLogRequestedAt: null,
    serviceCaseNumber: null,
    releasedAt: null,
    raisedAt: null,
    releaseNote: null,
    grnRecordedAt: null,
    legDueDate: null,
    movementValue: '189871.00',
    ewayBillPartBAttached: false,
    documentTypeCodes: [],
    pickupDate: null,
    docketSentOutside: false,
    goneWithout: [],
    deInstallCaseLogRequestedAt: null,
    waitingExtension: null,
    ...over,
  }
}

/**
 * The trip home. Same shape, the other direction, the other series.
 *
 * It starts with no challan, because that is the state the return spends most
 * of its life in and the one every interesting question is about: the papers
 * the requestor owes have not arrived, so the number has not been drawn.
 */
export function returnLeg(over: Partial<LegSummary> = {}): LegSummary {
  return leg({
    id: 'leg-2',
    legSequence: 2,
    direction: 'RETURN',
    challanNumber: null,
    challanDate: null,
    status: 'RETURN_REQUESTED',
    from: 'MERIDIAN PATHOLOGY LAB LTD',
    to: 'Chennai demo room',
    toCity: 'Chennai',
    fromCity: 'New Delhi',
    ...over,
  })
}

/** An open case holding one forward leg, unless given others. */
export function demoCase(over: Partial<CaseSummary> = {}, legs: CaseLegRow[] = [leg()]): CaseSummary {
  return {
    id: 'case-1',
    caseRef: 'CASE-2026-0001',
    status: 'OPEN',
    categoryName: 'Sales — Evaluation',
    division: 'LSG',
    requestor: 'Arjun Pike',
    requestorUserId: 'u-1',
    requestorEmail: 'arjun.pike@example.com',
    instrument: 'GEL DOCUMENTATION UNIT E395',
    serialNumber: '728BR77990',
    unitLabel: '728BR77990',
    currentlyAt: 'MERIDIAN PATHOLOGY LAB LTD',
    currentCity: 'New Delhi',
    caseClock: clock(),
    createdAt: '2026-09-08T09:00:00Z',
    lastActivityAt: '2026-09-10T09:00:00Z',
    requiresInstallation: true,
    plannedReturnDate: null,
    returnDocumentsMissing: [],
    ...over,
    /**
     * Last, and reading from either source.
     *
     * `...over` used to come after `legs`, so spreading an existing case into
     * the overrides silently threw away the legs passed as the argument — and
     * the test then failed against a case that was not the one it described.
     */
    legs: over.legs ?? legs,
    legCount: (over.legs ?? legs).length,
  }
}

/** A booking sent to the desk and not yet reviewed: one line, one customer. */
export function booking(over: Partial<RequestSummary> = {}): RequestSummary {
  return {
    id: 'req-1',
    requestRef: 'REQ-2026-00031',
    status: 'SUBMITTED',
    categoryCode: 'A',
    categoryName: 'Sales — Evaluation',
    division: 'LSG',
    requestor: 'Arjun Pike',
    requestorUserId: null,
    customer: 'MERIDIAN PATHOLOGY LAB LTD',
    city: 'New Delhi',
    isOnwardLeg: false,
    demoCaseId: null,
    caseRef: null,
    createdAt: '2026-09-08T09:00:00Z',
    submittedAt: '2026-09-09T09:00:00Z',
    lastActivityAt: '2026-09-09T09:00:00Z',
    requiredByDate: null,
    plannedDemoDate: null,
    plannedReturnDate: null,
    returnByDate: null,
    requestingFunction: 'Sales',
    shipToPartyType: 'CUSTOMER',
    endUserLocation: null,
    tenderNumber: null,
    demonstrationAt: null,
    venue: null,
    boxCount: null,
    approxWeightKg: null,
    dispatchMode: null,
    pickupContactName: null,
    pickupContactPhone: null,
    pickupContactEmail: null,
    remarks: null,
    requestorEmail: 'arjun.pike@example.com',
    raisedBy: null,
    heldBy: null,
    shipTo: null,
    customerId: 'cust-1',
    shipToAddressId: 'ship-1',
    clonedFromRequestId: null,
    fulfilledAt: null,
    lines: [
      {
        id: 'line-1',
        productId: 'prod-1',
        catalogueNumber: '50984317',
        description: 'GEL DOCUMENTATION UNIT E395 REAL TIME PCR',
        quantity: 1,
        slotId: null,
        pickedFrom: null,
        struckAt: null,
        struckReason: null,
      },
    ],
    reservedSerials: [],
    approver: 'Feargal Butala',
    approvalStatus: null,
    currentStep: null,
    routingMode: 'CATEGORY',
    currentRound: 1,
    attachments: [],
    ...over,
  }
}

/**
 * One offer from the transition table: a real step, runnable now.
 *
 * Defaults to a `transition`, because that is what most of them are and
 * because a test about a stay action should have to say so — the whole
 * FLOW-1 bug was a stay action being mistaken for the journey's next step.
 */
export function action(trigger: string, over: Partial<LegAction> = {}): LegAction {
  return {
    trigger,
    to: 'SOMETHING',
    label: trigger,
    blockedReason: null,
    actor: 'SALES_ADMIN',
    kind: 'transition',
    priority: 0,
    ...over,
  }
}

/**
 * Something recorded about where the movement already is, rather than a step.
 *
 * Its priority is above every transition's, which is what keeps it out of the
 * primary slot.
 */
export function stay(trigger: string, over: Partial<LegAction> = {}): LegAction {
  return action(trigger, { to: 'SAME', kind: 'stay', priority: 100, actor: 'HOLDER', ...over })
}
