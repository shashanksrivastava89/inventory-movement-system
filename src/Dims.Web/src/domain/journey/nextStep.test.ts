import { describe, expect, it } from 'vitest'
import { action, leg as baseLeg, stay } from './fixtures'

/** As desk.test.ts: these are questions asked of a movement already booked. */
const leg = (over: Partial<LegSummary> = {}) =>
  baseLeg({
    status: 'PICKUP_BOOKED',
    carrierCode: 'BLUEDART',
    carrierToken: 'TOK-1',
    boxCount: 2,
    approxWeightKg: 34,
    dispatchMode: 'AIR',
    ...over,
  })
import type { CaseClock, LegAction, LegSummary, RequestSummary } from '../../api/client'
import { deriveNextStep, verbFor } from './nextStep'
import { oneThingForLeg, oneThingForRequest, shortReason } from '../oneThing'

/** The eleven labelled triggers, as the API returns them. */
const DOCKET_FIRST =
  'Send the docket first — whoever hands over the box has to have the papers before the courier arrives.'
const PAPERS_FIRST =
  'Field service report for the de-installation and Customer feedback form have to be attached before the return challan can be drawn.'

describe('what to do next', () => {
  it('makes the first runnable action the primary and the rest alternatives', () => {
    const plan = deriveNextStep(
      [action('RECORD_CARRIER_TOKEN'), action('CONFIRM_DISPATCH'), action('CANCEL')],
      'SALES_ADMIN',
    )
    expect(plan.primary?.trigger).toBe('RECORD_CARRIER_TOKEN')
    expect(plan.primaryBlocked).toBe(false)
    expect(plan.alternatives.map((one) => one.trigger)).toEqual(['CONFIRM_DISPATCH'])
    expect(plan.destructive.map((one) => one.trigger)).toEqual(['CANCEL'])
  })

  // Hiding the button leaves a person wondering what happened to it.
  it('still shows a primary when nothing can be done, with its reason', () => {
    const plan = deriveNextStep([action('CONFIRM_DISPATCH', { blockedReason: DOCKET_FIRST })], 'SALES_ADMIN')
    expect(plan.primary?.trigger).toBe('CONFIRM_DISPATCH')
    expect(plan.primaryBlocked).toBe(true)
    expect(plan.primary?.blockedReason).toBe(DOCKET_FIRST)
    expect(plan.alternatives).toHaveLength(0)
  })

  it('never offers cancelling as the thing to do next', () => {
    const plan = deriveNextStep([action('CANCEL')], 'SALES_ADMIN')
    expect(plan.primary).toBeNull()
    expect(plan.destructive.map((one) => one.trigger)).toEqual(['CANCEL'])
  })

  it('keeps only the actions this person may take', () => {
    const actions = [
      action('REQUEST_RETURN', { actor: 'HOLDER' }),
      action('RAISE_ONWARD_LEG', { actor: 'SALES_ADMIN' }),
    ]
    expect(deriveNextStep(actions, 'HOLDER').primary?.trigger).toBe('REQUEST_RETURN')
    expect(deriveNextStep(actions, 'SALES_ADMIN').primary?.trigger).toBe('RAISE_ONWARD_LEG')
  })

  /**
   * Where does this instrument go — home, or on to somebody else? That is one
   * question with two answers, and promoting whichever happens to sort first
   * turns a choice into a recommendation. Somebody reading a green button does
   * not read it as one of two options.
   *
   * So when both are on offer there is no primary at all, and the screen asks
   * the question instead.
   */
  it('offers no default when the only thing left is a choice between two answers', () => {
    const plan = deriveNextStep(
      [action('REQUEST_RETURN', { actor: 'HOLDER' }), action('RAISE_ONWARD_LEG', { actor: 'HOLDER' })],
      'HOLDER',
    )

    expect(plan.primary).toBeNull()
    expect(plan.alternatives.map((one) => one.trigger)).toEqual(['REQUEST_RETURN', 'RAISE_ONWARD_LEG'])
  })

  it('still names a primary when a real step outranks the choice', () => {
    const plan = deriveNextStep(
      [
        action('RECORD_INSTALLATION', { actor: 'HOLDER', priority: 4 }),
        action('REQUEST_RETURN', { actor: 'HOLDER', priority: 6 }),
        action('RAISE_ONWARD_LEG', { actor: 'HOLDER', priority: 7 }),
      ],
      'HOLDER',
    )

    expect(plan.primary?.trigger).toBe('RECORD_INSTALLATION')
    expect(plan.alternatives).toHaveLength(2)
  })

  it('has nothing to say when there is nothing to do', () => {
    const plan = deriveNextStep([], 'SALES_ADMIN')
    expect(plan.primary).toBeNull()
    expect(plan.primaryBlocked).toBe(false)
  })

  it('says what a button does, and falls back to the server when it has no word of its own', () => {
    expect(verbFor(action('REQUEST_RETURN'))).toBe('Send it home')
    expect(verbFor(action('RELEASE_FOR_MOVE'))).toBe('Demo finished')
    expect(verbFor(action('SOMETHING_NEW', { label: 'Do the new thing' }))).toBe('Do the new thing')
  })
})

// ---------------------------------------------------------------------------

const NOW = new Date('2026-09-14T10:00:00Z')

function clock(over: Partial<CaseClock> = {}): CaseClock {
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

describe('the one thing a row says', () => {
  it('says the verb when this person can act', () => {
    const chip = oneThingForLeg({
      actions: [action('RECORD_CARRIER_TOKEN')],
      leg: leg(),
      caseClock: clock(),
      viewer: 'SALES_ADMIN',
      now: NOW,
    })
    expect(chip.text).toBe('Record the booking')
    expect(chip.tone).toBe('yellow')
  })

  it('says why not when they cannot, and keeps the whole sentence for the title', () => {
    const chip = oneThingForLeg({
      actions: [action('GENERATE_RETURN_CHALLAN', { blockedReason: PAPERS_FIRST })],
      leg: leg(),
      caseClock: clock(),
      viewer: 'SALES_ADMIN',
      now: NOW,
    })
    expect(chip.tone).toBe('red')
    expect(chip.title).toBe(PAPERS_FIRST)
    expect(chip.text.length).toBeLessThanOrEqual(60)
  })

  it('names the person it is with when it is somebody else turn', () => {
    const chip = oneThingForLeg({
      actions: [action('CONFIRM_DELIVERY', { actor: 'HOLDER' })],
      leg: leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-11T09:00:00Z' }),
      caseClock: clock(),
      viewer: 'SALES_ADMIN',
      holder: 'Arjun Pike',
      now: NOW,
    })
    expect(chip.text).toBe('with Arjun Pike · 3 days')
    expect(chip.tone).toBe('blue')
  })

  it('falls back to the statutory clock when nobody has anything to do', () => {
    const chip = oneThingForLeg({
      actions: [],
      leg: leg({ status: 'IN_USE' }),
      caseClock: clock({ elapsedDays: 168, remainingDays: 12 }),
      viewer: 'SALES_ADMIN',
      now: NOW,
    })
    expect(chip.text).toBe('12 days of statutory life left')
    expect(chip.tone).toBe('red')
  })

  it('counts past the limit rather than down to it', () => {
    const chip = oneThingForLeg({
      actions: [],
      leg: leg({ status: 'IN_USE' }),
      caseClock: clock({ elapsedDays: 186, remainingDays: -6, breached: true }),
      viewer: 'SALES_ADMIN',
      now: NOW,
    })
    expect(chip.text).toBe('6 days past the limit')
  })

  it('shortens a blocking sentence at its first clause', () => {
    expect(shortReason(DOCKET_FIRST)).toBe('Send the docket first')
    expect(shortReason('A short one.')).toBe('A short one')
  })
})

// ---------------------------------------------------------------------------

function request(over: Partial<RequestSummary> = {}): RequestSummary {
  return {
    id: 'req-1',
    requestRef: 'REQ-2026-00006',
    status: 'SUBMITTED',
    categoryCode: 'B',
    categoryName: 'Sales — Demo / Trunk Stock',
    requestorUserId: null,
    division: 'LSG',
    requestor: 'Arjun Pike',
    customer: 'AVM LABS CLOUD LIMITED',
    city: 'Bengaluru',
    isOnwardLeg: false,
    demoCaseId: null,
    caseRef: null,
    createdAt: '2026-09-11T09:00:00Z',
    submittedAt: '2026-09-13T09:00:00Z',
    lastActivityAt: '2026-09-13T09:00:00Z',
    requiredByDate: null,
    plannedDemoDate: null,
    plannedReturnDate: null,
    returnByDate: null,
    requestingFunction: 'Sales',
    shipToPartyType: 'Customer',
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
    customerId: null,
    shipToAddressId: null,
    clonedFromRequestId: null,
    fulfilledAt: null,
    lines: [],
    reservedSerials: [],
    approver: null,
    approvalStatus: null,
    currentStep: null,
    routingMode: 'CATEGORY',
    currentRound: 1,
    attachments: [],
    ...over,
  }
}

describe('the one thing a booking says', () => {
  it('reads differently to the two people looking at it', () => {
    const sent = request()
    expect(oneThingForRequest(sent, 'SALES_ADMIN', NOW).text).toBe('Review it · yesterday')
    expect(oneThingForRequest(sent, 'REQUESTOR', NOW).text).toBe('with Sales Admin · yesterday')
  })

  it('names the reviewer once one has picked it up', () => {
    const held = request({ heldBy: 'Jorja Dornan' })
    expect(oneThingForRequest(held, 'REQUESTOR', NOW).text).toBe('with Jorja Dornan · yesterday')
  })

  /**
   * The desk is who gets asked where somebody's instrument has got to, and
   * "with the approver" is the one answer that does not help. The name was on
   * the row's own facts the whole time; the only list that said it was the
   * approver's own queue, which the desk cannot see.
   */
  it('names the approver a booking is waiting on', () => {
    const waiting = request({ status: 'PENDING_APPROVAL', approver: 'Feargal Butala' })
    expect(oneThingForRequest(waiting, 'SALES_ADMIN', NOW).text).toBe('With Feargal Butala · yesterday')
    expect(oneThingForRequest(waiting, 'REQUESTOR', NOW).text).toBe('With Feargal Butala · yesterday')
  })

  it('falls back to the stage when nobody is named', () => {
    const waiting = request({ status: 'PENDING_APPROVAL' })
    expect(oneThingForRequest(waiting, 'SALES_ADMIN', NOW).text).toBe('With the approver · yesterday')
  })

  it('counts missing papers before anything else on a draft', () => {
    const draft = request({ status: 'DRAFT', submittedAt: null })
    expect(oneThingForRequest(draft, 'REQUESTOR', NOW).text).toBe('Finish and send it')
    const short = { ...draft, missingDocuments: [{ label: 'Customer request' }] }
    expect(oneThingForRequest(short, 'REQUESTOR', NOW).text).toBe('1 paper to attach')
  })

  it('has a word for every status the API can return', () => {
    const statuses = [
      'DRAFT',
      'SUBMITTED',
      'AWAITING_STOCK',
      'VALIDATED',
      'PENDING_APPROVAL',
      'APPROVED',
      'REJECTED',
      'WITHDRAWN',
      'FULFILLED',
    ]
    for (const status of statuses) {
      const chip = oneThingForRequest(request({ status }), 'SALES_ADMIN', NOW)
      expect(chip.text, status).toBeTruthy()
      expect(chip.text.length, status).toBeLessThanOrEqual(60)
    }
  })
})

/**
 * FLOW-1, which was the most jarring thing in the whole walk.
 *
 * "Log the installation call" was the big green button at every stage of every
 * journey — on a box still in Chennai, on the day it arrived, and on a demo
 * that had already finished — because the server listed the stay actions first
 * and this function took the first runnable one.
 *
 * The four rows below are the requestor's four moments, and each one names the
 * button the page should be offering.
 */
describe('the requestor’s primary, at each stage of their journey', () => {
  const journey: [string, string, LegAction[]][] = [
    [
      'it is on the road',
      'CONFIRM_DELIVERY',
      [stay('LOG_SERVICE_CALL'), action('CONFIRM_DELIVERY', { actor: 'HOLDER', priority: 3 })],
    ],
    [
      'it has arrived',
      'RECORD_INSTALLATION',
      [stay('LOG_SERVICE_CALL'), action('RECORD_INSTALLATION', { actor: 'HOLDER', priority: 4 })],
    ],
    [
      'it is installed and running',
      'RELEASE_FOR_MOVE',
      [
        stay('LOG_SERVICE_CALL'),
        stay('RECORD_DEINSTALLATION'),
        action('RELEASE_FOR_MOVE', { actor: 'HOLDER', priority: 5 }),
      ],
    ],
    [
      'the demo is finished',
      'REQUEST_RETURN',
      [stay('RECORD_DEINSTALLATION'), action('REQUEST_RETURN', { actor: 'HOLDER', priority: 6 })],
    ],
  ]

  for (const [moment, expected, actions] of journey) {
    it(`asks for ${expected} when ${moment}`, () => {
      const plan = deriveNextStep(actions, 'HOLDER')
      expect(plan.primary?.trigger).toBe(expected)
    })
  }

  it('never makes a stay action the primary, at any stage', () => {
    for (const [, , actions] of journey) {
      const plan = deriveNextStep(actions, 'HOLDER')
      expect(plan.primary?.kind).toBe('transition')
    }
  })

  it('keeps the stay actions, quietly, where they can still be done', () => {
    const plan = deriveNextStep(
      [stay('LOG_SERVICE_CALL'), action('RECORD_INSTALLATION', { actor: 'HOLDER', priority: 4 })],
      'HOLDER',
    )

    expect(plan.stay.map((one) => one.trigger)).toEqual(['LOG_SERVICE_CALL'])
    expect(plan.alternatives).toEqual([])
  })

  /**
   * FLOW-2: after the return is raised the de-installation is still owed —
   * the return challan will not draw without it — and it is recorded against
   * the forward leg the engineer went to.
   */
  it('carries the movement a stay action belongs to, when it is not this one', () => {
    const plan = deriveNextStep([stay('RECORD_DEINSTALLATION', { targetLegId: 'forward-leg' })], 'HOLDER')
    expect(plan.primary?.targetLegId).toBe('forward-leg')
  })

  /**
   * "Meanwhile" is for what can be done *alongside* a real next step. Once the
   * return is raised the requestor has no step of their own left, only the
   * de-installation — and a heading that says "Next" with nothing under it,
   * above the one thing the page wanted, is worse than no heading at all.
   */
  it('makes a lone recording the next step rather than an aside', () => {
    const plan = deriveNextStep([stay('RECORD_DEINSTALLATION')], 'HOLDER')

    expect(plan.primary?.trigger).toBe('RECORD_DEINSTALLATION')
    expect(plan.primary?.kind).toBe('stay')
    expect(plan.stay).toEqual([])
  })

  it('keeps it an aside as long as a real step is still available', () => {
    const plan = deriveNextStep(
      [stay('RECORD_DEINSTALLATION'), action('RELEASE_FOR_MOVE', { actor: 'HOLDER', priority: 5 })],
      'HOLDER',
    )

    expect(plan.primary?.trigger).toBe('RELEASE_FOR_MOVE')
    expect(plan.stay.map((one) => one.trigger)).toEqual(['RECORD_DEINSTALLATION'])
  })

  it('has genuinely nothing to say when there is nothing at all', () => {
    const plan = deriveNextStep([], 'HOLDER')
    expect(plan.primary).toBeNull()
    expect(plan.stay).toEqual([])
    expect(plan.alternatives).toEqual([])
  })
})

describe('an act that is a question inside another act', () => {
  /**
   * On installation day the page offered "Demo finished" as the green button
   * and "Send it home" beside it — the two-step model the one-act finish sheet
   * exists to remove. The sheet asks where it goes; showing the second half of
   * its own question next to it is how a mis-click ended a booking on day one.
   */
  it('does not offer "Send it home" beside the sheet that asks where it goes', () => {
    const plan = deriveNextStep(
      [
        action('RELEASE_FOR_MOVE', { actor: 'HOLDER', priority: 60 }),
        action('REQUEST_RETURN', { actor: 'HOLDER', priority: 70 }),
      ],
      'HOLDER',
    )
    expect(plan.primary?.trigger).toBe('RELEASE_FOR_MOVE')
    expect(plan.alternatives.map((one) => one.trigger)).toEqual([])
  })

  /**
   * And gives it back the moment the demo has actually ended — which is when
   * somebody who answered "not sure" comes back to say where it goes.
   */
  it('offers it again once the demo is over', () => {
    const plan = deriveNextStep(
      [
        action('REQUEST_RETURN', { actor: 'HOLDER', priority: 70 }),
        action('RECORD_DEINSTALLATION', { actor: 'HOLDER', kind: 'stay', priority: 100 }),
      ],
      'HOLDER',
    )
    expect(plan.primary?.trigger).toBe('REQUEST_RETURN')
  })

  /** A blocked absorbing act absorbs nothing: there is no sheet to ask in. */
  it('still offers it when the finish itself cannot be taken', () => {
    const plan = deriveNextStep(
      [
        action('RELEASE_FOR_MOVE', { actor: 'HOLDER', priority: 60, blockedReason: 'Not yet installed.' }),
        action('REQUEST_RETURN', { actor: 'HOLDER', priority: 70 }),
      ],
      'HOLDER',
    )
    expect(plan.primary?.trigger).toBe('REQUEST_RETURN')
  })
})
