import { describe, expect, it } from 'vitest'
import type { RequestDetail, ReviewPanel } from '../api/client'
import {
  NO_UNIT,
  PAPERS_UNOPENED,
  RATES_MISSING,
  SAY_WHY,
  caseRedirect,
  firstOpen,
  headline,
  papersTile,
  passDoes,
  passLabel,
  passReason,
  pickupTile,
  pickupToSend,
  rateChanged,
  ratesTile,
  ratesToSend,
  seedPickup,
  seedRates,
  stanceOf,
  stateSentence,
  unitChoices,
  unitsTile,
  unitPhrase,
  unresolvedLines,
  validatedIds,
  type PickupDraft,
  type RateEdit,
} from './review'

const NOW = new Date('2026-09-14T10:00:00Z')

function paper(over: Partial<RequestDetail['attachments'][number]> = {}): RequestDetail['attachments'][number] {
  return {
    id: 'att-1',
    documentTypeCode: 'PO_COPY',
    label: 'Purchase order',
    fileName: 'po.pdf',
    contentType: 'application/pdf',
    sizeBytes: 4096,
    uploadedAt: '2026-09-11T09:00:00Z',
    validatedAt: null,
    ...over,
  }
}

function request(over: Partial<RequestDetail> = {}): RequestDetail {
  return {
    chain: [],
    changeNote: null,
    sentBack: null,
    corrections: [],
    id: 'req-1',
    requestRef: 'REQ-2026-00184',
    requestorUserId: null,
    status: 'SUBMITTED',
    categoryCode: 'A',
    categoryName: 'Sales — Evaluation',
    division: 'LSG',
    requestor: 'Arjun Pike',
    customer: 'MERIDIAN PATHOLOGY LAB LTD',
    city: 'New Delhi',
    isOnwardLeg: false,
    demoCaseId: null,
    caseRef: null,
    createdAt: '2026-09-10T09:00:00Z',
    submittedAt: '2026-09-11T09:00:00Z',
    lastActivityAt: '2026-09-11T09:00:00Z',
    requiredByDate: null,
    plannedDemoDate: null,
    plannedReturnDate: null,
    returnByDate: null,
    requestingFunction: 'SALES',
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
      addressLines: null,
      city: 'New Delhi',
      state: 'DL',
      pincode: '110020',
      gstin: null,
      contactName: null,
      contactPhone: null,
    },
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
    attachments: [paper()],
    missingDocuments: [],
    missingReturnDocuments: [],
    valuation: {
      lines: [],
      totalTaxable: '0.00',
      requiresEwayBill: false,
      ewayBillThreshold: '50000.00',
      missingHsn: [],
    },
    ...over,
  }
}

function line(over: Partial<ReviewPanel['lines'][number]> = {}): ReviewPanel['lines'][number] {
  return {
    lineId: 'line-1',
    catalogueNumber: '5903755',
    description: 'GEL DOCUMENTATION UNIT E395',
    struckAt: null,
    struckReason: null,
    unit: { assetId: 'a-1', serialNumber: '728BR77990', place: 'Chennai demo room', city: 'Chennai', onCase: null },
    contention: [],
    master: { hsnCode: '90278090', gstRate: '18' },
    reviewed: null,
    ...over,
  }
}

function panel(over: Partial<ReviewPanel> = {}, lines = [line()]): ReviewPanel {
  return {
    requestId: 'req-1',
    approverWillBe: null,
    routingMode: 'CATEGORY',
    pickup: {
      boxCount: null,
      approxWeightKg: null,
      dispatchMode: null,
      pickupContactName: null,
      pickupContactPhone: null,
      pickupContactEmail: null,
    },
    pickupDefault: { contactName: 'Kumar', contactPhone: '9000000007' },
    readiness: {
      everyLineHasHsnAndGst: true,
      linesMissingRates: [],
      placeOfSupplyDerivable: true,
      issuerGstinResolved: true,
      templateActive: true,
    },
    lines,
    ...over,
  }
}

const RATES = (over: Record<string, Partial<RateEdit>> = {}): Record<string, RateEdit> => {
  const out: Record<string, RateEdit> = { 'line-1': { hsnCode: '90278090', gstRate: '18', reason: '' } }
  for (const [id, patch] of Object.entries(over)) {
    out[id] = { hsnCode: '', gstRate: '', reason: '', ...(out[id] ?? {}), ...patch }
  }
  return out
}

const NOTHING = new Set<string>()

describe('what this screen may do', () => {
  it('judges a sent booking, watches one with an approver, and reads the rest back', () => {
    expect(stanceOf('SUBMITTED')).toBe('judge')
    expect(stanceOf('PENDING_APPROVAL')).toBe('withApprover')
    expect(stanceOf('VALIDATED')).toBe('withApprover')
    expect(stanceOf('AWAITING_STOCK')).toBe('settled')
    expect(stanceOf('REJECTED')).toBe('settled')
  })

  /** A leg exists, so it is a case now and the case page owns it. */
  it('hands a booking that already has a case over to the case', () => {
    expect(caseRedirect(request({ demoCaseId: 'case-1', status: 'APPROVED' }))).toBe('/cases/case-1')
    expect(caseRedirect(request())).toBeNull()
    // An onward booking has its case from the start, and is reviewed like any other.
    expect(caseRedirect(request({ demoCaseId: 'case-1', status: 'SUBMITTED' }))).toBeNull()
  })
})

describe('the words at the top', () => {
  it('names the first line and counts the rest', () => {
    const two = request({
      lines: [
        { id: 'l1', productId: 'p1', catalogueNumber: '5903755', description: 'GEL DOCUMENTATION UNIT E395', quantity: 1, slotId: null, pickedFrom: null, struckAt: null, struckReason: null },
        { id: 'l2', productId: 'p2', catalogueNumber: '1234567', description: 'GelImager', quantity: 1, slotId: null, pickedFrom: null, struckAt: null, struckReason: null },
      ],
    })
    expect(headline(two)).toBe('GEL DOCUMENTATION UNIT E395 + 1 more')
    expect(headline(request())).toBe('REQ-2026-00184')
  })

  /*
   * Where it is going is no longer in this sentence: it is the right-hand end
   * of the itinerary on the card below, at four times the size. Two statements
   * of the same fact at the top of one screen is the clutter the owner named.
   */
  it('says who it is from and when, in one sentence', () => {
    expect(stateSentence(request(), NOW)).toBe('From Arjun Pike · sent 3d ago.')
  })

  it('names whoever has it once it has left the desk', () => {
    const sent = request({ status: 'PENDING_APPROVAL', approver: 'Beauden Vasquez' })
    expect(stateSentence(sent, NOW)).toBe('With Beauden Vasquez · sent 3d ago.')
  })
})

/*
 * Who a pass sends it to is the server's answer now — the review panel's
 * `approverWillBe` — so all that is left here is how the button says it.
 */
describe('who signs it', () => {
  it('names the person a pass sends it to, or says it goes for approval', () => {
    expect(passLabel('Beauden Vasquez')).toBe('Pass — send to Beauden Vasquez')
    expect(passLabel(null)).toBe('Pass — send for approval')
    expect(passDoes(null)).toBe('Awards the units and sends it for approval.')
  })
})

describe('the papers', () => {
  it('counts a paper the server already recorded as opened', () => {
    const detail = request({ attachments: [paper({ validatedAt: '2026-09-12T09:00:00Z' })] })
    const tile = papersTile(detail, NOTHING)
    expect(tile.done).toBe(1)
    expect(tile.tone).toBe('green')
    expect(validatedIds(detail, NOTHING)).toEqual(['att-1'])
  })

  it('counts one opened on screen, and says how many are left', () => {
    const detail = request({ attachments: [paper(), paper({ id: 'att-2', label: 'Agreement' })] })
    expect(papersTile(detail, new Set(['att-1'])).detail).toBe('1 paper still to open.')
    expect(papersTile(detail, new Set(['att-1', 'att-2'])).detail).toBe('Every paper is opened.')
  })

  it('is green and says so when the purpose needed none', () => {
    const tile = papersTile(request({ attachments: [] }), NOTHING)
    expect(tile.tone).toBe('green')
    expect(tile.detail).toBe('Nothing was required for this purpose.')
  })
})

describe('the units', () => {
  it('counts only the lines that still have a claim to make', () => {
    const facts = panel({}, [line(), line({ lineId: 'line-2', struckAt: '2026-09-12T09:00:00Z', unit: null })])
    const tile = unitsTile(facts, {})
    expect(tile.done).toBe(1)
    expect(tile.total).toBe(1)
    expect(tile.tone).toBe('green')
  })

  it('goes red on a line with no unit, and a swap clears it', () => {
    const facts = panel({}, [line({ unit: null })])
    expect(unitsTile(facts, {}).tone).toBe('red')
    expect(unitsTile(facts, {}).detail).toBe('No unit for 5903755.')
    expect(unresolvedLines(facts, {})).toHaveLength(1)
    expect(unresolvedLines(facts, { 'line-1': { assetId: 'a-9' } })).toHaveLength(0)
    expect(unitsTile(facts, { 'line-1': { assetId: 'a-9' } }).tone).toBe('green')
  })

  it('names the rival booking rather than explaining contention', () => {
    const facts = panel({}, [
      line({ contention: [{ requestRef: 'REQ-2026-00190', requestor: 'Meera Lillis', city: 'Pune', askedAt: null }] }),
    ])
    const tile = unitsTile(facts, {})
    expect(tile.tone).toBe('yellow')
    expect(tile.detail).toBe('5903755 is also asked for by REQ-2026-00190.')
  })

  it('says where the unit stands, in one phrase', () => {
    expect(unitPhrase({ assetId: 'a-1', serialNumber: '728BR77990', place: 'Chennai demo room', city: 'Chennai', onCase: null })).toBe(
      '728BR77990 · Chennai demo room, Chennai',
    )
  })

  it('offers a unit that cannot be had, off, with the server saying why', () => {
    const choices = unitChoices([
      { assetId: 'a-1', serialNumber: 'S1', unit: 'S1', status: 'AVAILABLE', location: 'Chennai', netBookValue: '1', valueForMovement: null, why: null },
      { assetId: 'a-2', serialNumber: 'S2', unit: 'S2', status: 'RESERVED', location: 'Chennai', netBookValue: '1', valueForMovement: null, why: 'Held by Meera Lillis for REQ-2026-00190' },
    ])
    expect(choices[0]?.disabled).toBe(false)
    expect(choices[1]?.disabled).toBe(true)
    expect(choices[1]?.sub).toBe('moves at ₹1 · Held by Meera Lillis for REQ-2026-00190')
  })

  /* 29-Sep-2026: "Pick a different unit -> add movement value in this pop-up". */
  it('says what each unit moves at, the list’s value first, and names one with no serial', () => {
    const [listed, booked] = unitChoices([
      { assetId: 'a-1', serialNumber: null, unit: 'DIMS-00042', status: 'AVAILABLE', location: 'Chennai', netBookValue: '281854.23', valueForMovement: '10000', why: null },
      { assetId: 'a-2', serialNumber: '738BR34598', unit: '738BR34598', status: 'AVAILABLE', location: 'Chennai', netBookValue: '281854.23', valueForMovement: null, why: null },
    ])
    expect(listed?.label).toBe('DIMS-00042 · Chennai')
    expect(listed?.sub).toBe('moves at ₹10,000')
    expect(booked?.sub).toBe('moves at ₹2,81,854')
  })
})

describe('the rates', () => {
  it('prefills from what was reviewed before, else from the master', () => {
    const facts = panel({}, [line(), line({ lineId: 'line-2', reviewed: { hsnCode: '90271000', gstRate: '12', reason: 'Kit, not an instrument' } })])
    expect(seedRates(facts)['line-1']).toEqual({ hsnCode: '90278090', gstRate: '18', reason: '' })
    expect(seedRates(facts)['line-2']).toEqual({ hsnCode: '90271000', gstRate: '12', reason: 'Kit, not an instrument' })
  })

  it('reads 18 and 18.00 as the same rate, so a reason is not demanded for nothing', () => {
    const one = line({ master: { hsnCode: '90278090', gstRate: '18.00' } })
    expect(rateChanged(one, { hsnCode: '90278090', gstRate: '18', reason: '' })).toBe(false)
    expect(rateChanged(one, { hsnCode: '90278090', gstRate: '12', reason: '' })).toBe(true)
  })

  it('sends nothing when the master already said it', () => {
    expect(ratesToSend(panel(), RATES())).toEqual([])
  })

  it('sends a changed rate with its reason, and a rate the master never had', () => {
    expect(ratesToSend(panel(), RATES({ 'line-1': { gstRate: '12', reason: 'Kit' } }))).toEqual([
      { lineId: 'line-1', hsnCode: '90278090', gstRate: 12, reason: 'Kit' },
    ])
    const blank = panel({}, [line({ master: { hsnCode: null, gstRate: null } })])
    expect(ratesToSend(blank, RATES())).toEqual([{ lineId: 'line-1', hsnCode: '90278090', gstRate: 18 }])
  })

  it('goes red while a line has no rate, and names it', () => {
    const blank = panel({}, [line({ master: { hsnCode: null, gstRate: null } })])
    const tile = ratesTile(blank, { 'line-1': { hsnCode: '', gstRate: '', reason: '' } })
    expect(tile.tone).toBe('red')
    expect(tile.detail).toBe('5903755 has no HSN code or GST rate.')
  })

  it('carries a readiness failure the screen cannot fix, in the API sentence', () => {
    const stuck = panel({
      readiness: {
        everyLineHasHsnAndGst: true,
        linesMissingRates: [],
        placeOfSupplyDerivable: false,
        issuerGstinResolved: true,
        templateActive: true,
      },
    })
    expect(ratesTile(stuck, RATES()).detail).toBe(
      'Place of supply cannot be derived without a state on the ship-to address.',
    )
  })
})

describe('the pickup', () => {
  it('seeds the contact from the warehouse and leaves the mode unanswered', () => {
    const seeded = seedPickup(panel())
    expect(seeded.contactName).toBe('Kumar')
    expect(seeded.dispatchMode).toBe('')
    expect(pickupTile(seeded).done).toBe(2)
  })

  it('never blocks: it is grey while it is short, green when it is whole', () => {
    const whole: PickupDraft = {
      boxCount: '2',
      approxWeightKg: '14',
      dispatchMode: 'AIR',
      contactName: 'Kumar',
      contactPhone: '9000000007',
      contactEmail: 'ware@example.com',
    }
    expect(pickupTile(whole).tone).toBe('green')
    expect(pickupTile(whole).detail).toBe('2 boxes · 14 kg · air · Kumar.')
    expect(pickupTile(seedPickup(panel())).tone).toBe('grey')
    expect(pickupToSend(whole)).toEqual({
      boxCount: 2,
      approxWeightKg: 14,
      dispatchMode: 'AIR',
      pickupContactName: 'Kumar',
      pickupContactPhone: '9000000007',
      pickupContactEmail: 'ware@example.com',
    })
  })

  it('sends only what was answered', () => {
    expect(pickupToSend(seedPickup(panel()))).toEqual({
      pickupContactName: 'Kumar',
      pickupContactPhone: '9000000007',
      pickupContactEmail: '',
    })
  })

  /** An onward booking is collected from the holder: the default is them, not Chennai's Murugan. */
  it('seeds the holder as the contact on an onward booking', () => {
    const onward = { ...panel(), pickupDefault: { contactName: 'Sheila Keary', contactPhone: null, contactEmail: 'sheila@example.com' } }
    expect(seedPickup(onward)).toMatchObject({ contactName: 'Sheila Keary', contactPhone: '', contactEmail: 'sheila@example.com' })
  })
})

describe('why the green button is off', () => {
  const ready = {
    request: request({ attachments: [paper({ validatedAt: '2026-09-12T09:00:00Z' })] }),
    panel: panel(),
    opened: NOTHING,
    swaps: {},
    rates: RATES(),
  }

  it('lets it through when every tile is green', () => {
    expect(passReason(ready)).toBeNull()
  })

  /** The order is the order the API's own guards fire, so clearing one is progress. */
  it('asks for the papers first, then the unit, then the rates', () => {
    expect(passReason({ ...ready, request: request() })).toBe(PAPERS_UNOPENED)
    expect(passReason({ ...ready, panel: panel({}, [line({ unit: null })]) })).toBe(NO_UNIT)
    expect(
      passReason({
        ...ready,
        panel: panel({}, [line({ master: { hsnCode: null, gstRate: null } })]),
        rates: { 'line-1': { hsnCode: '', gstRate: '', reason: '' } },
      }),
    ).toBe(RATES_MISSING)
  })

  it('asks last why a rate differs from the master', () => {
    expect(passReason({ ...ready, rates: RATES({ 'line-1': { gstRate: '12' } }) })).toBe(SAY_WHY)
    expect(passReason({ ...ready, rates: RATES({ 'line-1': { gstRate: '12', reason: 'Kit' } }) })).toBeNull()
  })

  it('opens on the first tile that is not finished, and never on pickup', () => {
    const tiles = [
      papersTile(ready.request, NOTHING),
      unitsTile(panel({}, [line({ unit: null })]), {}),
      ratesTile(panel(), RATES()),
      pickupTile(seedPickup(panel())),
    ]
    expect(firstOpen(tiles)).toBe('units')
    expect(firstOpen([tiles[0]!, tiles[2]!, tiles[3]!])).toBe('pickup')
  })
})
