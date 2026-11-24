import { describe, expect, it } from 'vitest'
import { demoCase, leg as baseLeg } from './journey/fixtures'

/** These tests date the challan nine days earlier than the shared default. */
const leg = (over: Partial<LegSummary> = {}) => baseLeg({ challanDate: '2026-09-01T09:00:00Z', ...over })
import type { CaseSummary, LegSummary, RequestSummary } from '../api/client'
import {
  ACTIVE_BUCKETS,
  saidAfterFinishing,
  bucketDetail,
  focusTarget,
  footActions,
  forwardRail,
  helloHeading,
  requestorItems,
  requestorOrder,
  requestorCsvRows,
  requestorEndingDetail,
  requestorSearchText,
  requestorStageChoices,
  requestorSub,
  REQUESTOR_PILES,
  REQUESTOR_STAGES,
  returnRail,
  staleDrafts,
  returnStarted,
  stateSentence,
  type RequestorBucket,
  type RequestorItem,
} from './requestor'

const NOW = new Date('2026-09-14T10:00:00Z')

function request(over: Partial<RequestSummary> = {}): RequestSummary {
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
    shipTo: {
      name: 'MERIDIAN PATHOLOGY LAB LTD',
      addressLines: 'Plot 12, Okhla',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110020',
      gstin: null,
      contactName: 'Katie Gorman',
      contactPhone: '9876543210',
    },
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

const ALLOWANCES = [{ name: 'Sales — Evaluation', legMaxDurationDays: 45 }]

function only(items: readonly RequestorItem[], bucket: RequestorBucket) {
  return items.filter((item) => item.bucket === bucket)
}

function items(requests: RequestSummary[], cases: CaseSummary[] = []) {
  return requestorItems({ requests, cases, allowances: ALLOWANCES, now: NOW })
}

describe('the four piles', () => {
  /**
   * Six month-old drafts sat in Needs you above the one thing that actually
   * needed Arjun, three of them addressed to the warehouse a submit would
   * refuse. "Needs you" has to mean the process is waiting, not that a form
   * was abandoned — so a draft gets a quiet pile of its own, with its age.
   */
  it('keeps a half-written draft out of Needs you, and says how old it is', () => {
    const found = items([request({ status: 'DRAFT', submittedAt: null })])
    expect(only(found, 'needsYou')).toHaveLength(0)
    expect(only(found, 'drafts')).toHaveLength(1)
    expect(found[0]?.href).toBe('/requests/req-1/edit/send')
    expect(found[0]?.chip.text).toBe('half-written · 6 days')
  })

  it('offers to clear away only the drafts nobody has touched for a month', () => {
    const found = items([
      request({ id: 'old', status: 'DRAFT', submittedAt: null, createdAt: '2026-07-01T09:00:00Z' }),
      request({ id: 'new', status: 'DRAFT', submittedAt: null, createdAt: '2026-09-12T09:00:00Z' }),
    ])
    expect(staleDrafts(found, NOW).map((item) => item.requestId)).toEqual(['old'])
  })

  it('names the Sales Admin who is holding a submitted request', () => {
    const found = items([request({ heldBy: 'Jorja Dornan' })])
    expect(only(found, 'withSalesAdmin')).toHaveLength(1)
    expect(found[0]?.chip.text).toBe('with Jorja Dornan · checking')
    expect(found[0]?.who).toBe('Jorja Dornan')
    expect(found[0]?.href).toBe('/requests/req-1')
  })

  it('names the approver while a decision is out', () => {
    const found = items([request({ status: 'PENDING_APPROVAL' })])
    expect(found[0]?.bucket).toBe('withSalesAdmin')
    expect(found[0]?.chip.text).toContain('with Feargal Butala')
  })

  /**
   * The hub said "Needs you · 1 to confirm arrived" two minutes after the box
   * left Chennai. A truck takes days, so the question could not be answered
   * and the pile stopped meaning anything.
   */
  it('leaves a box that is still in the truck alone, and says when to expect it', () => {
    const one = demoCase({}, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-11T09:00:00Z' })])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('withSalesAdmin')
    expect(found[0]?.chip.text).toBe('on its way · due around 15-Sep-2026')
  })

  it('asks once it should have arrived and nobody has said it did', () => {
    const one = demoCase({}, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-04T09:00:00Z' })])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('needsYou')
    expect(found[0]?.chip.text).toBe('should have arrived — confirm it did')
  })

  it('gives air freight two days and a lorry five', () => {
    const byAir = demoCase({}, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-11T09:00:00Z', dispatchMode: 'AIR' })])
    const byRoad = demoCase({}, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-11T09:00:00Z', dispatchMode: 'ROAD' })])
    const flown = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [byAir])
    const driven = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [byRoad])
    expect(flown[0]?.bucket).toBe('needsYou')
    expect(driven[0]?.chip.text).toBe('on its way · due around 16-Sep-2026')
  })

  it('asks for the installation when the instrument has arrived and needs one', () => {
    const one = demoCase({}, [leg({ status: 'DELIVERED', dispatchedAt: '2026-09-10T09:00:00Z', deliveredAt: '2026-09-12T09:00:00Z' })])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('needsYou')
    expect(found[0]?.chip.text).toBe('arrived — record the installation')
  })

  it('counts the demo days for a plug-and-play unit from delivery', () => {
    const one = demoCase({ requiresInstallation: false }, [
      leg({ status: 'DELIVERED', dispatchedAt: '2026-09-08T09:00:00Z', deliveredAt: '2026-09-10T09:00:00Z' }),
    ])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('outWithYou')
    expect(found[0]?.chip.text).toBe('with you · day 4 of 45')
  })

  it('hands a finished demo back to Sales Admin once it is out', () => {
    const one = demoCase({}, [
      leg({
        status: 'RELEASED',
        installedAt: '2026-09-01T09:00:00Z',
        deInstalledAt: '2026-09-12T09:00:00Z',
        releasedAt: '2026-09-13T09:00:00Z',
      }),
    ])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('withSalesAdmin')
    expect(found[0]?.chip.text).toBe('finished — Sales Admin arranges the pickup')
    expect(found[0]?.stage).toBe('Finished, with Sales Admin')
  })

  /*
   * Their own page said "the de-installation still to come from you" while
   * their list filed the row under With others: the return waits on them.
   */
  it('asks the holder for the de-installation when a finished demo was installed', () => {
    const one = demoCase({}, [leg({ status: 'RELEASED', installedAt: '2026-09-01T09:00:00Z', releasedAt: '2026-09-13T09:00:00Z' })])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('needsYou')
    expect(found[0]?.chip.text).toBe('record the de-installation')
    expect(found[0]?.stage).toBe('To record the de-installation')
  })

  it('asks the holder for a return paper that is theirs to send', () => {
    const one = demoCase(
      { returnDocumentsMissing: [{ documentTypeCode: 'CUSTOMER_FEEDBACK', label: 'Customer feedback form' }] },
      [
        leg({ status: 'RETURN_LEG_RAISED', installedAt: '2026-09-01T09:00:00Z', deInstalledAt: '2026-09-12T09:00:00Z' }),
        leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'RETURN_REQUESTED' }),
      ],
    )
    const found = items([request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' })], [one])
    expect(found[0]?.bucket).toBe('needsYou')
    expect(found[0]?.chip.text).toBe('send the customer feedback form')
    expect(found[0]?.stage).toBe('Papers to send')
  })

  /*
   * Withdrawn after the approval: the case keeps a movement that never went,
   * and the row said "being packed at Chennai" for a booking nobody wanted.
   */
  it('reads a booking whose movement never went by the booking, not the movement', () => {
    const one = demoCase({}, [leg({ status: 'CANCELLED' })])
    const found = items([request({ status: 'WITHDRAWN', demoCaseId: 'case-1' })], [one])
    expect(found[0]?.bucket).toBe('refused')
    expect(found[0]?.stage).toBe('Withdrawn')
    expect(found[0]?.ending).toBe('notGoingAhead')
  })

  it('calls a received instrument done', () => {
    const one = demoCase({ status: 'CLOSED' }, [
      leg({ direction: 'RETURN', legSequence: 2, status: 'GRN_RECORDED', grnRecordedAt: '2026-09-13T09:00:00Z' }),
    ])
    const found = items([request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' })], [one])
    expect(found[0]?.bucket).toBe('done')
    expect(found[0]?.chip.text).toBe('back at Chennai')
  })

  /*
   * Sheila's return: booked, papered, and waiting on him. It was filed under
   * With others, and his page did not offer the dispatch at all.
   */
  it('puts a booked return whose papers have gone under Needs you', () => {
    const one = demoCase({}, [
      leg({ status: 'RETURN_LEG_RAISED', installedAt: '2026-09-01T09:00:00Z' }),
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'PICKUP_BOOKED', docketSentAt: '2026-09-13T09:00:00Z' }),
    ])
    const found = items([request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' })], [one])
    expect(found[0]?.bucket).toBe('needsYou')
    expect(found[0]?.chip.text).toBe('hand it over, then record the dispatch')
    expect(bucketDetail('needsYou', found)).toBe('1 to hand to the carrier.')
  })

  it('leaves a booked return with the desk until its docket has gone', () => {
    const one = demoCase({}, [
      leg({ status: 'RETURN_LEG_RAISED', installedAt: '2026-09-01T09:00:00Z', deInstalledAt: '2026-09-11T09:00:00Z' }),
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'PICKUP_BOOKED' }),
    ])
    const found = items([request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' })], [one])
    expect(found[0]?.bucket).toBe('withSalesAdmin')
  })

  it('asks whoever passed it on to hand it to the carrier, onward', () => {
    const one = demoCase({}, [
      leg({ status: 'ONWARD_LEG_RAISED' }),
      leg({ id: 'leg-2', legSequence: 2, isOnward: true, status: 'PICKUP_BOOKED', fromCity: 'New Delhi', docketSentAt: '2026-09-13T09:00:00Z' }),
    ])
    const passed = request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' })
    const found = items([passed], [one])
    expect(found[0]?.bucket).toBe('needsYou')
    expect(found[0]?.chip.text).toBe('hand it to the carrier when they come')
    expect(stateSentence({ request: passed, one, now: NOW })).toBe(
      'Going on to another customer. Hand it to the carrier when they come.',
    )
  })

  it('tells the next customer where it is coming from, not that Chennai is packing it', () => {
    const one = demoCase({}, [
      leg({ status: 'ONWARD_LEG_RAISED' }),
      leg({ id: 'leg-2', legSequence: 2, isOnward: true, status: 'PICKUP_BOOKED', fromCity: 'New Delhi' }),
    ])
    const next = request({ id: 'req-2', status: 'APPROVED', demoCaseId: 'case-1' })
    const found = items([next], [one])
    expect(found[0]?.bucket).toBe('withSalesAdmin')
    expect(found[0]?.chip.text).toBe('being collected from New Delhi')
    expect(stateSentence({ request: next, one, now: NOW })).toBe('Approved. Being collected from New Delhi.')
  })

  it('carries the later of the booking’s and the case’s last activity', () => {
    const one = demoCase({ lastActivityAt: '2026-09-13T09:00:00Z' }, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-13T09:00:00Z' })])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1', lastActivityAt: '2026-09-10T09:00:00Z' })], [one])
    expect(found[0]?.lastActivityAt).toBe('2026-09-13T09:00:00Z')
    expect(found[0]?.createdAt).toBe('2026-09-08T09:00:00Z')
  })

  it('ends the booking of whoever passed the instrument on', () => {
    const one = demoCase({}, [
      leg({ status: 'ONWARD_LEG_RAISED' }),
      leg({ id: 'leg-2', legSequence: 2, isOnward: true, status: 'DISPATCHED', dispatchedAt: '2026-09-13T09:00:00Z' }),
    ])
    const found = items([request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' })], [one])
    expect(found[0]?.bucket).toBe('done')
    expect(found[0]?.chip.text).toBe('sent on to another customer')
  })

  /**
   * "Done" was two shelves. Eleven done, seven of them declined or
   * withdrawn, which is not the same thing as three back at Chennai: one is a
   * journey that finished and the other is a booking that never happened.
   */
  it('keeps a booking that never happened off the Done pile', () => {
    const down = items([request({ id: 'req-x', status: 'REJECTED', approver: 'Feargal Butala' })])
    expect(down[0]?.bucket).toBe('refused')
    expect(down[0]?.chip.text).toBe('declined')

    const back = items([request({ id: 'req-y', status: 'WITHDRAWN' })])
    expect(back[0]?.bucket).toBe('refused')
    expect(back[0]?.chip.text).toBe('withdrawn')
  })

  it('says how a booking stopped, rather than how many stopped', () => {
    const found = items([
      request({ id: 'req-x', status: 'REJECTED', approver: 'Feargal Butala' }),
      request({ id: 'req-y', status: 'WITHDRAWN' }),
      request({ id: 'req-z', status: 'WITHDRAWN' }),
    ])
    expect(bucketDetail('refused', found)).toBe('1 declined · 2 withdrawn.')
    expect(bucketDetail('done', found)).toBe('Nothing has finished yet.')
  })

  it('leaves a case with no booking behind it off the list', () => {
    expect(items([], [demoCase()])).toEqual([])
  })

  /** The whole point of this side of the app. */
  it('never puts a status word in front of the requestor', () => {
    const found = items(
      [
        request({ status: 'DRAFT', submittedAt: null }),
        request({ id: 'req-2', status: 'PENDING_APPROVAL' }),
        request({ id: 'req-3', status: 'APPROVED', demoCaseId: 'case-1' }),
      ],
      [demoCase({}, [leg({ status: 'IN_USE', installedAt: '2026-09-02T09:00:00Z' })])],
    )
    for (const item of found) {
      expect(item.chip.text).not.toMatch(/[A-Z]{3,}_?/)
      expect(item.chip.text).not.toMatch(/challan/i)
    }
  })
})

describe('the words above the piles', () => {
  it('greets somebody by their first name', () => {
    expect(helloHeading('Arjun Pike')).toBe('Arjun, your requests.')
    expect(helloHeading(null)).toBe('Your requests.')
  })

  it('says what is waiting, and says so in ones where there is one', () => {
    const found = items([request({ id: 'req-2' })])
    expect(requestorSub(found)).toBe('One is with somebody else.')
  })

  it('offers the first booking when there is nothing at all', () => {
    expect(requestorSub([])).toBe('Nothing yet. A request takes about four minutes.')
  })

  it('counts what is in each pile, and says what would fill an empty one', () => {
    const one = demoCase({}, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-11T09:00:00Z' })])
    const found = items(
      [request({ status: 'DRAFT', submittedAt: null }), request({ id: 'req-2', status: 'APPROVED', demoCaseId: 'case-1' })],
      [one],
    )
    expect(bucketDetail('needsYou', found)).toBe('Nothing is waiting on you.')
    expect(bucketDetail('drafts', found)).toBe('Started 08-Sep-2026. Nobody can see them.')
    expect(bucketDetail('withSalesAdmin', found)).toBe('1 on the way to you.')
    expect(bucketDetail('outWithYou', found)).toBe('Nothing is with you right now.')
    expect(bucketDetail('done', found)).toBe('Nothing has finished yet.')
    expect(bucketDetail('refused', found)).toBe('Nothing has been declined.')
  })

  it('names the nearest return-by among what is out', () => {
    const one = demoCase({}, [
      leg({ status: 'IN_USE', installedAt: '2026-09-01T09:00:00Z', legDueDate: '2026-10-16T00:00:00Z' }),
    ])
    const found = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(bucketDetail('outWithYou', found)).toBe('1 on demo. Nearest return-by 16-Oct-2026.')
  })
})

describe('a link from somewhere else', () => {
  const rows = [request({ id: 'req-9', demoCaseId: 'case-1' })]
  const cases = [demoCase({}, [leg({ id: 'leg-7' })])]

  it('takes a request id straight to the request', () => {
    expect(focusTarget({ focus: 'req-9', kind: 'request', requests: rows, cases })).toBe('/requests/req-9')
  })

  it('turns a case id into the booking behind it', () => {
    expect(focusTarget({ focus: 'case-1', kind: 'case', requests: rows, cases })).toBe('/requests/req-9')
  })

  it('turns a movement id into the booking behind it', () => {
    expect(focusTarget({ focus: 'leg-7', kind: 'leg', requests: rows, cases })).toBe('/requests/req-9')
  })

  it('resolves to nothing when it cannot be placed', () => {
    expect(focusTarget({ focus: 'nope', kind: 'case', requests: rows, cases })).toBeNull()
  })
})

describe('the one line under the heading of a request', () => {
  it('says a draft is private', () => {
    expect(stateSentence({ request: request({ status: 'DRAFT', submittedAt: null }), now: NOW })).toBe(
      'Still a draft — nobody can see it.',
    )
  })

  it('names whoever is checking it', () => {
    expect(stateSentence({ request: request({ heldBy: 'Jorja Dornan' }), now: NOW })).toBe(
      'With Jorja Dornan, who is checking it.',
    )
  })

  it('asks for the installation before it promises a date', () => {
    const one = demoCase({}, [leg({ status: 'DELIVERED', deliveredAt: '2026-09-12T09:00:00Z' })])
    expect(stateSentence({ request: request({ status: 'APPROVED', demoCaseId: 'case-1' }), one, now: NOW })).toBe(
      'Arrived 12-Sep-2026. Record the installation to start the demo window.',
    )
  })

  it('counts the demo from the installation once there is one', () => {
    const one = demoCase({}, [
      leg({ status: 'IN_USE', installedAt: '2026-09-04T09:00:00Z', legDueDate: '2026-10-19T00:00:00Z' }),
    ])
    const sentence = stateSentence({
      request: request({ status: 'APPROVED', demoCaseId: 'case-1' }),
      one,
      allowanceDays: 45,
      now: NOW,
    })
    expect(sentence).toBe('With you since 04-Sep-2026 · demo day 10 of 45 · back by 19-Oct-2026.')
  })

  it('says nothing about a challan while it comes home', () => {
    const one = demoCase({}, [
      leg({ status: 'RETURN_LEG_RAISED' }),
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'RETURN_REQUESTED', challanNumber: null }),
    ])
    expect(stateSentence({ request: request({ status: 'FULFILLED', demoCaseId: 'case-1' }), one, now: NOW })).toBe(
      'Coming back. Sales Admin is arranging the pickup.',
    )
  })
})

describe('the two journeys', () => {
  it('stands a submitted booking at the desk, with the approver still ahead', () => {
    const nodes = forwardRail({ request: request({ heldBy: 'Jorja Dornan' }), now: NOW })
    expect(nodes.map((node) => node.label)).toEqual([
      'Sent',
      'Sales Admin',
      'Feargal Butala',
      'Packed',
      'On its way',
      'With you',
      'Installed',
    ])
    expect(nodes[0]?.state).toBe('done')
    expect(nodes[1]?.state).toBe('next')
    expect(nodes[2]?.state).toBe('todo')
  })

  it('drops the installation stop for a plug-and-play instrument', () => {
    const one = demoCase({ requiresInstallation: false }, [leg({ status: 'DELIVERED', deliveredAt: '2026-09-12T09:00:00Z' })])
    const nodes = forwardRail({ request: request({ status: 'APPROVED', demoCaseId: 'case-1' }), one, now: NOW })
    expect(nodes.map((node) => node.label)).not.toContain('Installed')
    expect(nodes[nodes.length - 1]?.state).toBe('done')
  })

  it('stops the line where a refusal stopped it', () => {
    const nodes = forwardRail({ request: request({ status: 'REJECTED' }), now: NOW })
    const stopped = nodes.find((node) => node.state === 'bad')
    expect(stopped?.label).toBe('Feargal Butala')
    expect(stopped?.sub).toBe('declined')
  })

  it('keeps the trip home hidden until the demo is over', () => {
    const running = demoCase({}, [leg({ status: 'IN_USE', installedAt: '2026-09-04T09:00:00Z' })])
    expect(returnStarted(request({ status: 'APPROVED', demoCaseId: 'case-1' }), running)).toBe(false)

    const over = demoCase({}, [leg({ status: 'RELEASED', releasedAt: '2026-09-13T09:00:00Z' })])
    expect(returnStarted(request({ status: 'APPROVED', demoCaseId: 'case-1' }), over)).toBe(true)
  })

  it('draws the trip home without a single paper word', () => {
    const one = demoCase({}, [
      leg({ status: 'RETURN_LEG_RAISED', installedAt: '2026-09-04T09:00:00Z', deInstalledAt: '2026-09-12T09:00:00Z', releasedAt: '2026-09-11T09:00:00Z' }),
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'RETURN_IN_TRANSIT', dispatchedAt: '2026-09-13T09:00:00Z' }),
    ])
    const nodes = returnRail({ request: request({ status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' }), one })
    expect(nodes.map((node) => node.label)).toEqual([
      'Demo finished',
      'Return raised',
      'Pickup arranged',
      'On its way back',
      'Back at Chennai',
    ])
    expect(nodes[3]?.state).toBe('done')
    expect(nodes[4]?.state).toBe('next')
  })

  /**
   * The de-installation is not a stage of the trip home. It was drawn as one,
   * and because the return can be raised before the engineer comes or after,
   * the stop between them got ticked by whichever happened first: the rail
   * read "De-installed ✓" directly above a page saying the de-installation
   * was still owed. Seen on CASE-2026-0223, not in a test — which is why the
   * two of them now come from one computation.
   */
  it('says what the pickup is actually waiting for, rather than ticking it off', () => {
    const one = demoCase({ returnDocumentsMissing: [{ documentTypeCode: 'FSR', label: 'Field service report' }] }, [
      leg({ status: 'RETURN_LEG_RAISED', installedAt: '2026-09-04T09:00:00Z', releasedAt: '2026-09-11T09:00:00Z' }),
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'RETURN_REQUESTED' }),
    ])
    const nodes = returnRail({ request: request({ status: 'FULFILLED', demoCaseId: 'case-1' }), one })
    const waiting = nodes.find((node) => node.state === 'next')

    expect(nodes.map((node) => node.label)).not.toContain('De-installed')
    expect(waiting?.label).toBe('Pickup arranged')
    expect(waiting?.sub).toBe('waiting on one paper and the de-installation')
  })
})

describe('the quiet actions at the foot', () => {
  it('offers a draft the way on and the way out', () => {
    expect(footActions(request({ status: 'DRAFT', submittedAt: null }))).toEqual(['continue', 'delete'])
  })

  it('lets a booking be withdrawn until the box leaves', () => {
    expect(footActions(request({ status: 'PENDING_APPROVAL' }))).toEqual(['withdraw', 'copy'])
  })

  it('turns withdrawal into an ask once it is on the road', () => {
    const one = demoCase({}, [leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-11T09:00:00Z' })])
    expect(footActions(request({ status: 'APPROVED', demoCaseId: 'case-1' }), one)).toEqual(['cancel', 'copy'])
  })

  it('offers only a copy once it is over', () => {
    const one = demoCase({ status: 'CLOSED' }, [
      leg({ status: 'GRN_RECORDED', dispatchedAt: '2026-09-01T09:00:00Z', grnRecordedAt: '2026-09-13T09:00:00Z' }),
    ])
    expect(footActions(request({ status: 'FULFILLED', demoCaseId: 'case-1' }), one)).toEqual(['copy'])
  })
})

/**
 * FLOW-3. The page said "Coming back. Your part is done." directly above two
 * papers that were the requestor's to attach and a de-installation only they
 * could record — the two things the return challan was blocked on.
 *
 * It said the reassuring thing because nothing worked out the true one.
 */
describe('what the requestor is told once it is on its way home', () => {
  const returning = (over: Partial<Parameters<typeof demoCase>[0]> = {}, legOver: Partial<LegSummary> = {}) =>
    demoCase({ ...over }, [
      leg({ direction: 'FORWARD', status: 'RETURN_LEG_RAISED', installedAt: '2026-09-01T00:00:00Z', ...legOver }),
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'RETURN_REQUESTED', challanNumber: null }),
    ])

  const sentenceFor = (one: ReturnType<typeof demoCase>) =>
    stateSentence({ request: request({ status: 'FULFILLED', demoCaseId: one.id }), one, now: NOW })

  it('names what is still theirs rather than calling it done', () => {
    const one = returning({
      returnDocumentsMissing: [
        { documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report' },
        { documentTypeCode: 'CUSTOMER_FEEDBACK', label: 'Customer feedback form' },
      ],
    })
    expect(sentenceFor(one)).toBe('Coming back — 2 papers and the de-installation still to come from you.')
  })

  it('counts one paper as one paper', () => {
    const one = returning(
      { returnDocumentsMissing: [{ documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report' }] },
      { deInstalledAt: '2026-09-18T00:00:00Z' },
    )
    expect(sentenceFor(one)).toBe('Coming back — one paper still to come from you.')
  })

  /*
   * It said "Your part is done" while the box was still standing with them:
   * the carrier collects it from them, and on the way home they record that.
   */
  it('says who has it once nothing is owed, not that their part is done', () => {
    const one = returning({ returnDocumentsMissing: [] }, { deInstalledAt: '2026-09-18T00:00:00Z' })
    expect(sentenceFor(one)).toBe('Coming back. Sales Admin is arranging the pickup.')
  })

  it('tells them to hand it over and record it once the carrier is booked and the papers are with them', () => {
    const one = returning({ returnDocumentsMissing: [] }, { deInstalledAt: '2026-09-18T00:00:00Z' })
    const booked = demoCase({ returnDocumentsMissing: [] }, [
      one.legs[0]!,
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'PICKUP_BOOKED', docketSentAt: '2026-09-19T00:00:00Z' }),
    ])
    expect(sentenceFor(booked)).toBe('The carrier is booked. Hand it over when they come, then record the dispatch.')
  })

  /**
   * At RELEASED nothing has been arranged: the return has not been raised and
   * the desk still has a decision to make about where the instrument goes.
   */
  it('does not claim a pickup is being arranged before one is', () => {
    const one = demoCase({ returnDocumentsMissing: [] }, [
      leg({ status: 'RELEASED', installedAt: '2026-09-01T00:00:00Z', deInstalledAt: '2026-09-18T00:00:00Z' }),
    ])
    expect(sentenceFor(one)).toBe('Finished. Sales Admin decides where it goes next.')
  })

  it('says it is moving once it really is', () => {
    const one = returning({ returnDocumentsMissing: [] }, { deInstalledAt: '2026-09-18T00:00:00Z' })
    const moving = demoCase({ returnDocumentsMissing: [] }, [
      one.legs[0]!,
      leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'RETURN_IN_TRANSIT', dispatchedAt: '2026-09-19T00:00:00Z' }),
    ])
    expect(sentenceFor(moving)).toBe('On its way back to Chennai.')
  })
})

describe('finishing, in one act', () => {
  /**
   * The walk found "Finished. Sales Admin is arranging the pickup." said the
   * moment the demo ended — while the return had not been raised, two papers
   * were missing and the de-installation was not recorded. Nothing was being
   * arranged. These say the thing that actually happened.
   */
  /**
   * It used to say "Its trip home is raised", because answering "home" raised
   * it. A requestor does not start movements: Sales Admin is the central
   * controller, so every answer here is something the desk is told.
   */
  it('says the desk has been told it can come home', () => {
    expect(saidAfterFinishing('home', { engineerAsked: false })).toBe('Told Sales Admin it can come home.')
  })

  it('never claims a movement the requestor did not make', () => {
    for (const where of ['home', 'onward', 'desk'] as const) {
      const said = saidAfterFinishing(where, { engineerAsked: false })
      expect(`${where}: ${/raised|on its way|collected/i.test(said)}`).toBe(`${where}: false`)
    }
  })

  it('passes on what a requestor cannot do themselves', () => {
    expect(saidAfterFinishing('onward', { engineerAsked: false })).toBe('Told Sales Admin somebody else wants it.')
  })

  it('says only that, when the answer was "not sure"', () => {
    expect(saidAfterFinishing('desk', { engineerAsked: false })).toBe('Told Sales Admin you are finished.')
  })

  it('adds the engineer where one has been asked for', () => {
    expect(saidAfterFinishing('home', { engineerAsked: true })).toBe(
      'Told Sales Admin it can come home. The de-installation has been asked for.',
    )
  })

  /** A toast says what happened. Never what to do next — that is the page's. */
  it('never tells anybody what to do next', () => {
    const all = (['home', 'onward', 'desk'] as const).flatMap((where) => [
      saidAfterFinishing(where, { engineerAsked: false }),
      saidAfterFinishing(where, { engineerAsked: true }),
    ])
    for (const said of all) expect(`${said}: ${/ next| now[, .]/i.test(said)}`).toBe(`${said}: false`)
  })
})

describe('the grid over the piles', () => {
  it('offers every pile as a status, in the order they are worked, by the names they had', () => {
    expect(REQUESTOR_PILES.map((pile) => pile.label)).toEqual([
      'Needs you',
      'With others',
      'Out with you',
      'Done',
      'Half-written',
      'Not going ahead',
    ])
  })

  it('carries their own reference and purpose, never a case or a challan', () => {
    const [item] = requestorItems({ requests: [request()], cases: [], now: NOW })
    expect(item).toMatchObject({ ref: 'REQ-2026-00031', purpose: 'Sales — Evaluation' })
    expect(item?.customer).toBeTruthy()
    expect(item?.stamp).toMatch(/^sent /)
    expect(requestorSearchText(item!)).not.toMatch(/CASE-|DEMO\//)
  })

  const item = (key: string, bucket: RequestorBucket, lastActivityAt: string | null) =>
    ({ key, bucket, lastActivityAt }) as unknown as RequestorItem

  it('puts what needs them first, then whatever moved last', () => {
    const rows = [
      item('with-others-new', 'withSalesAdmin', '2026-09-14T09:00:00Z'),
      item('needs-old', 'needsYou', '2026-09-01T09:00:00Z'),
      item('done-older', 'done', '2026-08-01T09:00:00Z'),
      item('needs-new', 'needsYou', '2026-09-12T09:00:00Z'),
      item('never', 'drafts', null),
    ]
    expect([...rows].sort(requestorOrder).map((row) => row.key)).toEqual([
      'needs-new',
      'needs-old',
      'with-others-new',
      'done-older',
      'never',
    ])
  })
})

describe('their two lists', () => {
  it('draws four tiles over what is still going, the endings left to All requests', () => {
    expect(ACTIVE_BUCKETS).toEqual(['needsYou', 'withSalesAdmin', 'outWithYou', 'drafts'])
  })

  const found = items(
    [
      request({ id: 'r1', status: 'REJECTED' }),
      request({ id: 'r2', status: 'WITHDRAWN' }),
      request({ id: 'r3', status: 'SUBMITTED' }),
      request({ id: 'r4', status: 'FULFILLED', demoCaseId: 'case-1', fulfilledAt: '2026-09-12T09:00:00Z' }),
    ],
    [demoCase({ status: 'CLOSED' }, [leg({ direction: 'RETURN', legSequence: 2, status: 'GRN_RECORDED' })])],
  )

  it('keeps a round trip, a withdrawal and a refusal apart, as the desk does', () => {
    expect(found.map((item) => item.ending).sort()).toEqual(['active', 'done', 'notGoingAhead', 'turnedDown'])
    expect(requestorEndingDetail('done', found)).toBe('1 back at Chennai.')
    expect(requestorEndingDetail('turnedDown', found)).toBe('Each with the reason it was given.')
    expect(requestorEndingDetail('notGoingAhead', found)).toBe('Withdrawn before it went.')
  })

  it('offers the stages in front of it, in order, under their headings', () => {
    expect(requestorStageChoices(found)).toEqual([
      { value: 'With Sales Admin', label: 'With Sales Admin (1)', group: 'Being booked' },
      { value: 'Back at Chennai', label: 'Back at Chennai (1)', group: 'Finished' },
      { value: 'Withdrawn', label: 'Withdrawn (1)', group: 'Finished' },
      { value: 'Declined', label: 'Declined (1)', group: 'Finished' },
    ])
    expect(new Set(REQUESTOR_STAGES).size).toBe(REQUESTOR_STAGES.length)
  })

  it('says a booking that ended before anything moved left the instrument on the shelf', () => {
    const ended = found.filter((item) => item.ending === 'turnedDown' || item.ending === 'notGoingAhead')
    expect(ended.map((item) => [item.place, item.status])).toEqual([
      ['shelf', 'On the shelf'],
      ['shelf', 'On the shelf'],
    ])
  })

  it('exports in their words only: no challan and no case', () => {
    const lines = requestorCsvRows(found)
    expect(lines).toHaveLength(found.length)
    expect(lines.flat().join(' ')).not.toMatch(/CASE-\d{4}|DEMO\/\d+|RET\/\d+/)
  })
})

/*
 * Found on UAT with the demo world: every released demo read "on its way back"
 * (the trip out's dispatch was read as the trip home's), and an onward booking
 * waiting on its approver was read off the movement before it.
 */
describe('what live demo data showed', () => {
  const OUT = '2026-08-20T09:00:00Z'
  const released = (over: Partial<LegSummary> = {}) =>
    demoCase({}, [
      leg({ status: 'RELEASED', dispatchedAt: OUT, deliveredAt: OUT, installedAt: OUT, releasedAt: '2026-09-13T09:00:00Z', ...over }),
    ])

  it('keeps a released demo at the customer, and asks the holder for the de-installation', () => {
    const [found] = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [released()])
    expect(found?.chip.text).toBe('record the de-installation')
    expect(found?.stage).toBe('To record the de-installation')
    expect(
      stateSentence({ request: request({ status: 'APPROVED', demoCaseId: 'case-1' }), one: released(), now: NOW }),
    ).toBe('Finished — the de-installation still to come from you.')
  })

  it('hands it to Sales Admin once it is out, still at the customer rather than on its way', () => {
    const one = released({ deInstalledAt: '2026-09-13T08:00:00Z' })
    const [found] = items([request({ status: 'APPROVED', demoCaseId: 'case-1' })], [one])
    expect(found?.chip.text).toBe('finished — Sales Admin arranges the pickup')
  })

  it('reads an onward booking waiting on its approver as a booking, where its unit stands', () => {
    const onward = request({
      id: 'req-2',
      status: 'PENDING_APPROVAL',
      isOnwardLeg: true,
      demoCaseId: 'case-1',
      approver: 'Feargal Butala',
    })
    const [found] = items([onward], [released()])
    expect(found?.bucket).toBe('withSalesAdmin')
    expect(found?.stage).toBe('With the approver')
    // Standing free at the last customer: the case knows where the unit is.
    expect(found?.place).toBe('free')
    expect(stateSentence({ request: onward, one: released(), now: NOW })).toMatch(/^With Feargal Butala to approve/)
  })

  it('puts a booking still being checked on the shelf, not in the packing', () => {
    const [found] = items([request({ status: 'SUBMITTED' })])
    expect(found?.place).toBe('shelf')
    expect(found?.status).toBe('On the shelf')
  })
})
