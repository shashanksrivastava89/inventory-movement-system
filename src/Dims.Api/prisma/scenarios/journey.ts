/**
 * The booking's whole life, as an ordered list of stops.
 *
 * Every state a case can rest in is a prefix of this list, which is the one
 * idea the file is built on. A scenario is not a script of its own; it is a
 * stop to walk to. "A case waiting for its docket" is *run to `docket`*, and
 * the eight steps before it are the same eight steps every other scenario
 * runs. There is one implementation of "how a booking is made", so a scenario
 * cannot drift from the product the way a hand-written fixture does.
 *
 * It also means a new scenario costs one line, and that when a step changes —
 * a new gate, a renamed field — exactly one place changes with it.
 *
 * Dates are backdated as the walk goes, so a finished case reads as three
 * weeks of work rather than as four seconds on a Tuesday. The API takes the
 * date for every step that has one and refuses a future one, which is what
 * makes an honest history possible at all.
 */

import { attach, get, patch, post, recordEwayBill, type Http } from './driver'
import type { Ground } from './cast'
import type { Unit } from './catalogue'

/**
 * The three endings that are not on the line.
 *
 * Most of what a person meets is a prefix of the walk above, which is why the
 * walk is a list. These are not: a booking that is declined, one the
 * requestor takes back, and one that goes on to a second customer instead of
 * coming home. Each branches at a named stop and is applied after the walk
 * reaches it, so the main line stays one story rather than a decision tree.
 */
export type Twist = 'withdrawn' | 'turnedDown' | 'onward'

/** The stops, in order. A scenario names the last one it reaches. */
export const STOPS = [
  'draft',
  'submitted',
  'reviewed',
  'approved',
  'pickupBooked',
  'ewayRecorded',
  'docketSent',
  'dispatched',
  'delivered',
  'installed',
  'inUse',
  'released',
  'returnRaised',
  'returnChallan',
  'returnBooked',
  'returnDocketSent',
  'returnDispatched',
  'received',
  'closed',
] as const

export type Stop = (typeof STOPS)[number]

export const reaches = (stop: Stop, at: Stop): boolean => STOPS.indexOf(stop) >= STOPS.indexOf(at)

/** Where each ending branches off. A scenario naming a twist walks to this stop. */
export const TWIST_STOP: Readonly<Record<Twist, Stop>> = {
  withdrawn: 'submitted',
  turnedDown: 'reviewed',
  onward: 'released',
}

export interface Booking {
  readonly scenario: string
  readonly stop: Stop
  /**
   * What the catalogue calls where it rests, when that is not a stop on the
   * main line — the matrix's review, a send-back, more time asked for.
   */
  rests?: string
  /** More time asked for on it, when the scenario is about that. */
  extensionId?: string
  /** Whose screen it is interesting on, when that is not its owner's. */
  openAs?: string
  requestId: string
  requestRef: string
  caseId?: string
  caseRef?: string
  legId?: string
  /** The approval waiting on somebody, while one is. */
  taskId?: string
  challanNumber?: string
  returnLegId?: string
  returnChallanNumber?: string
  readonly unit: Unit
  /**
   * More units on the same booking, each a line of its own. The case is
   * headed by `unit`; these travel with it, on its challan and in its box.
   */
  readonly alsoCarries?: readonly Unit[]
  readonly owner: string
  /** How this one ends, when it does not end on the main line. */
  readonly twist?: Twist
  /**
   * The desk sent the return docket without the waybill slip, waving the
   * warning through.
   *
   * A real path — the warning is acknowledgeable — and the one that leaves a
   * case home with its GRN refused, which is the only way "received but not
   * closed" still happens now that the GRN closes what it can.
   */
  readonly slipNotFiled?: boolean
}

export interface Walk {
  readonly http: Http
  readonly ground: Ground
  /** Day zero of this booking's story, counted back from now. */
  readonly startedDaysAgo: number
}

/** A date this many days into the booking's story, as the API wants it. */
function on(walk: Walk, dayOfJourney: number): string {
  const daysAgo = walk.startedDaysAgo - dayOfJourney
  // Never the future, and never so close to now that a later step lands before
  // an earlier one on a fast machine.
  const clamped = Math.max(daysAgo, 0)
  return new Date(Date.now() - clamped * 86_400_000 - 3_600_000).toISOString()
}

/** A date this many days from today, for the fields that hold a plan. */
function planned(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * Attaches whatever the request is still missing, asking the API rather than
 * holding a list of document codes.
 *
 * A list here would be a fourth copy of the document matrix, and the first one
 * to go stale — the requirements are configuration the business changes
 * without a release.
 */
async function satisfyPapers(walk: Walk, requestId: string, actor: string): Promise<void> {
  const detail = await get<{ missingDocuments: { documentTypeCode: string }[] }>(
    walk.http,
    'Reading the request',
    `/api/requests/${requestId}`,
    actor,
  )

  for (const paper of detail.missingDocuments) {
    await attach(
      walk.http,
      `/api/requests/${requestId}/attachments`,
      actor,
      paper.documentTypeCode,
      `${paper.documentTypeCode.toLowerCase().replace(/_/g, '-')}.pdf`,
    )
  }
}

/** The same, for the papers the trip home needs — they hang on the forward leg. */
async function satisfyReturnPapers(walk: Walk, booking: Booking, actor: string): Promise<void> {
  const detail = await get<{ missingReturnDocuments: { documentTypeCode: string }[] }>(
    walk.http,
    'Reading the request',
    `/api/requests/${booking.requestId}`,
    actor,
  )

  for (const paper of detail.missingReturnDocuments) {
    await attach(
      walk.http,
      `/api/legs/${booking.legId}/attachments`,
      actor,
      paper.documentTypeCode,
      `${paper.documentTypeCode.toLowerCase().replace(/_/g, '-')}.pdf`,
    )
  }
}

/**
 * Walks one booking from nothing to the stop it is meant to rest at.
 *
 * Each step checks whether the target is at or past it, so the list reads
 * top to bottom as the story does.
 */
export async function walkTo(walk: Walk, booking: Booking): Promise<Booking> {
  const { http, ground } = walk
  const { cast } = ground
  const stop = booking.stop
  const owner = booking.owner
  const desk = cast.salesAdmin

  // ── The booking is written ────────────────────────────────────────────────
  const shipTo = await post(http, 'Creating the ship-to', '/api/customers/ship-to', owner, {
    customerId: ground.customerId,
    partyType: 'Customer',
    name: ground.customerName,
    addressLines: 'Scenario seed address',
    city: 'New Delhi',
    state: 'Delhi',
    pincode: '110029',
    gstin: '07ZZUCZ9158Z1Z7',
    contactName: 'Dr Arvind Menon',
    contactPhone: '9812345678',
  })

  const created = await post(http, 'Creating the request', '/api/requests', owner, {
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: ground.customerId,
    shipToAddressId: (shipTo as { id: string }).id,
    shipToPartyType: 'Customer',
    endUserLocation: 'Scenario seed',
    /**
     * A plan, and the API is right to refuse one made for a date already
     * past. So the booking is planned from today and its clock is moved back
     * afterwards, in `backdate` — the story's dates are set by the events,
     * which each take their own `at`.
     */
    demoDate: planned(3),
    expectedReturnDate: planned(60),
    boxCount: 2,
    approxWeightKg: 34,
    remarks: `scenario:${booking.scenario}`,
    lines: [booking.unit, ...(booking.alsoCarries ?? [])].map((unit) => ({
      productId: unit.productId,
      quantityRequested: 1,
      preferredAssetId: unit.assetId,
    })),
  })
  booking.requestId = (created as { id: string }).id
  booking.requestRef = (created as { requestRef: string }).requestRef
  if (!reaches(stop, 'submitted')) return booking

  // ── It is sent, checked and decided ───────────────────────────────────────
  await satisfyPapers(walk, booking.requestId, owner)
  await post(http, 'Submitting', `/api/requests/${booking.requestId}/submit`, owner)
  if (!reaches(stop, 'reviewed')) return booking

  const detail = await get(http, 'Reading the request', `/api/requests/${booking.requestId}`, desk)
  const attachmentIds = (detail as { attachments: { id: string }[] }).attachments.map((one) => one.id)
  const passed = await post(http, 'Passing the review', `/api/requests/${booking.requestId}/review`, desk, {
    decision: 'PASS',
    validatedDocumentIds: attachmentIds,
  })
  /*
   * Kept before the early return: a booking resting at `reviewed` is resting
   * *on* this task, and the approver's queue is where it is interesting.
   */
  booking.taskId = (passed as { taskId?: string }).taskId
  if (!reaches(stop, 'approved')) return booking

  /**
   * A passed review routes itself, and some categories route straight to an
   * approval that is not there to be given: an onward leg whose purpose says
   * no approval is needed is stamped in the same act. Both roads end with a
   * case, a leg and a challan, so the walk takes whichever it is handed.
   */
  const stamped = (passed as { taskId?: string; autoApproved?: true }).taskId
    ? await post(
        http,
        'Approving',
        `/api/approvals/${(passed as { taskId: string }).taskId}/decide`,
        cast.approver,
        { decision: 'APPROVE' },
      )
    : passed

  booking.caseId = (stamped as { caseId: string }).caseId
  booking.caseRef = (stamped as { caseRef: string }).caseRef
  booking.legId = (stamped as { legId: string }).legId
  booking.challanNumber = (stamped as { challanNumber: string }).challanNumber
  if (!booking.legId) throw new Error(`No movement came back from the approval of ${booking.requestRef}`)
  if (!reaches(stop, 'pickupBooked')) return booking

  // ── The desk gets it on the road ──────────────────────────────────────────
  await post(http, 'Drawing the pickup request', `/api/legs/${booking.legId}/pickup-form`, desk, {
    boxCount: 2,
    approxWeightKg: 34,
    dispatchMode: 'AIR',
    pickupContactName: 'Murugan',
    pickupContactPhone: '9000000003',
  })
  await post(http, 'Recording the pickup booking', `/api/legs/${booking.legId}/pickup`, desk, {
    carrierCode: 'BLUEDART',
    carrierToken: `BD-${booking.scenario}`,
    awbNumber: `692184${String(STOPS.indexOf(stop)).padStart(5, '0')}`,
  })
  if (!reaches(stop, 'ewayRecorded')) return booking

  /**
   * The e-way bill is only owed over the threshold. Asking for the leg rather
   * than working it out from the value keeps this in step with the rule, which
   * is configuration and has moved before.
   */
  const needsEway = await legNeedsEway(walk, booking.caseId!, booking.legId!)
  // The number and the paper together, as the desk records them.
  const ewayPaper = needsEway
    ? await recordEwayBill(http, booking.legId!, desk, `3810049${String(STOPS.indexOf(stop)).padStart(5, '0')}`)
    : null
  if (!reaches(stop, 'docketSent')) return booking

  const slip = await attach(
    http,
    `/api/legs/${booking.legId}/attachments`,
    desk,
    'WAYBILL_SLIP',
    'bluedart-waybill.pdf',
  )
  /*
   * The e-way bill goes in the envelope, not in afterwards.
   *
   * It used to be attached after the docket had gone, which is the exact fault
   * the walk found — and on UAT, both legs of CASE-2026-0004 again. The send
   * refuses an envelope without it now, whatever the sender acknowledges.
   */
  const envelope = [slip.id, ...(ewayPaper ? [ewayPaper.id] : [])]
  await post(http, 'Sending the docket', `/api/legs/${booking.legId}/docket`, desk, { attachmentIds: envelope })
  if (!reaches(stop, 'dispatched')) return booking
  await post(http, 'Recording the dispatch', `/api/legs/${booking.legId}/dispatch`, desk, {
    at: on(walk, 4),
    dispatchConfirmationRef: 'scenario seed',
  })
  if (!reaches(stop, 'delivered')) return booking

  // ── It arrives and the demo runs ──────────────────────────────────────────
  await post(http, 'Confirming the arrival', `/api/legs/${booking.legId}/deliver`, owner, { at: on(walk, 7) })
  if (!reaches(stop, 'installed')) return booking

  await post(http, 'Recording the installation', `/api/legs/${booking.legId}/install`, owner, { at: on(walk, 8) })
  if (!reaches(stop, 'inUse')) return booking

  await post(http, 'Marking it in use', `/api/legs/${booking.legId}/in-use`, owner)
  if (!reaches(stop, 'released')) return booking

  // ── The holder finishes, and it comes home ────────────────────────────────
  await post(http, 'Finishing the demo', `/api/legs/${booking.legId}/release`, owner, {
    note: 'Boxed at reception',
  })
  if (!reaches(stop, 'returnRaised')) return booking

  // The desk raises it, not the holder: a requestor never starts a movement.
  const raised = await post(http, 'Raising the return', `/api/legs/${booking.legId}/request-return`, desk)
  booking.returnLegId = (raised as { returnLegId: string }).returnLegId
  if (!reaches(stop, 'returnChallan')) return booking

  /**
   * The return challan draws itself off the back of the de-installation, once
   * the papers are in. Both are real obligations and only one of them can be
   * satisfied by a PDF, which is why the order matters here.
   */
  await satisfyReturnPapers(walk, booking, desk)
  await post(http, 'Recording the de-installation', `/api/legs/${booking.legId}/de-install`, owner, {})
  booking.returnChallanNumber = await challanOf(walk, booking.caseId!, booking.returnLegId!)
  if (!reaches(stop, 'returnBooked')) return booking

  await post(http, 'Booking the return pickup', `/api/legs/${booking.returnLegId}/pickup`, desk, {
    carrierCode: 'BLUEDART',
    carrierToken: `BD-R-${booking.scenario}`,
    awbNumber: `692185${String(STOPS.indexOf(stop)).padStart(5, '0')}`,
  })
  if (!reaches(stop, 'returnDocketSent')) return booking

  /*
   * The trip home carries the same papers the trip out did.
   *
   * The seed used to send the return docket with the e-way copy alone, and the
   * send refused it: the return pickup was booked with a waybill number, so the
   * carrier gave a slip, and a slip the desk holds and does not put in the
   * envelope is the warning that exists. Which is the refusal doing its job -
   * there is nothing special about a return that should let it travel lighter.
   */
  const homeward = booking.slipNotFiled
    ? []
    : [
        (
          await attach(
            http,
            `/api/legs/${booking.returnLegId}/attachments`,
            desk,
            'WAYBILL_SLIP',
            'bluedart-return-waybill.pdf',
          )
        ).id,
      ]
  if (await legNeedsEway(walk, booking.caseId!, booking.returnLegId!)) {
    // In the envelope, not in afterwards. See the forward leg above.
    const paper = await recordEwayBill(
      http,
      booking.returnLegId!,
      desk,
      `3810050${String(STOPS.indexOf(stop)).padStart(5, '0')}`,
    )
    homeward.push(paper.id)
  }
  await post(http, 'Sending the return docket', `/api/legs/${booking.returnLegId}/docket`, desk, {
    attachmentIds: homeward,
    // Waving the warning is what a desk in a hurry does, and it is what makes
    // the GRN the last place the missing slip can be noticed.
    ...(booking.slipNotFiled ? { acknowledge: ['WAYBILL_SLIP_MISSING'] } : {}),
  })
  if (!reaches(stop, 'returnDispatched')) return booking

  // The holder records it: they are the one who watched the carrier take it away.
  await post(http, 'Dispatching the return', `/api/legs/${booking.returnLegId}/dispatch`, owner, { at: on(walk, 64) })
  if (!reaches(stop, 'received')) return booking

  /*
   * The GRN stops the clock and closes the case, because by this point there
   * is nothing left it could refuse on: the return challan gates on exactly
   * the papers closure does, so a case that got here has them all.
   *
   * Except where the slip was never filed — then the GRN refuses, and the case
   * stands home and open. That is the state S17 exists to show.
   */
  if (booking.slipNotFiled) return booking

  await post(http, 'Recording the GRN', `/api/legs/${booking.returnLegId}/grn`, desk, {
    grnEvidenceRef: `DIMS/GRN/2026/${booking.scenario}`,
    grnVerificationResult: 'RECEIVED_INTACT',
  })
  return booking
}

interface DetailLeg {
  readonly id: string
  readonly challanNumber: string | null
  readonly totalTaxable: string
}

async function legOf(walk: Walk, caseId: string, legId: string): Promise<DetailLeg> {
  const detail = await get<{ legs: DetailLeg[] }>(
    walk.http,
    'Reading the case',
    `/api/cases/${caseId}`,
    walk.ground.cast.salesAdmin,
  )
  const leg = detail.legs.find((one) => one.id === legId)
  if (!leg) throw new Error(`Case ${caseId} does not hold the movement ${legId}`)
  return leg
}

/**
 * Whether this movement owes an e-way bill.
 *
 * Worked out here from the value and the threshold, which is a copy of a rule
 * that already exists in two places, and it is worth saying why rather than
 * leaving it looking careless. `GET /cases` carries a computed
 * `ewayBillRequired` per leg; `GET /cases/:id` does not, although it is the
 * endpoint that exists to describe one case. That gap is finding A1, and it is
 * the same gap that makes five screens load the whole case list to render a
 * single row. When `GET /cases/:id` carries the flag, this reads it instead.
 */
async function legNeedsEway(walk: Walk, caseId: string, legId: string): Promise<boolean> {
  const leg = await legOf(walk, caseId, legId)
  return Number(leg.totalTaxable) > (await threshold(walk))
}

/** Read once per run: it is a setting, and it does not change mid-seed. */
let ewayThreshold: number | null = null
async function threshold(walk: Walk): Promise<number> {
  if (ewayThreshold === null) {
    const settings = await get<{ ewayBillThreshold: string }>(
      walk.http,
      'Reading the settings',
      '/api/reference/settings',
      walk.ground.cast.salesAdmin,
    )
    ewayThreshold = Number(settings.ewayBillThreshold)
  }
  return ewayThreshold
}

async function challanOf(walk: Walk, caseId: string, legId: string): Promise<string | undefined> {
  return (await legOf(walk, caseId, legId)).challanNumber ?? undefined
}

/**
 * Moves a finished booking's clock back to when its story says it happened.
 *
 * Every event the API takes an `at` for is already honest — the dispatch, the
 * arrival, the installation, the GRN — and the statutory clock counts from
 * those, so the important dates need no help. What cannot be backdated
 * through the API is the moment a *row was written*: `createdAt` defaults to
 * now, which would leave a case that took nine weeks looking four seconds
 * old, and the desk's queues sorted by age would be meaningless.
 *
 * So this touches the clock and nothing else. No status, no amount, no
 * relationship: those are facts, and a seed that invents facts behind the
 * services is a seed whose data the application could not have produced. The
 * planned dates move with it, because a plan made in July is a plan for
 * August, and left alone they would read as a plan made before the booking.
 */
export async function backdate(prisma: BackdatingClient, booking: Booking, daysAgo: number): Promise<void> {
  if (daysAgo <= 0) return
  const at = new Date(Date.now() - daysAgo * 86_400_000)
  const plus = (days: number) => new Date(at.getTime() + days * 86_400_000)

  /*
   * The paper trail moves with the events, not just the row it hangs off.
   *
   * Every step of the walk that has a date takes one, so the dispatch, the
   * arrival and the installation land where the story says. The four stamps
   * the API writes for itself - sent, checked, approved, challan drawn - do
   * not, so they stayed at today. A finished case then read "approved
   * 21-Sep, on its way 16-Aug": the paperwork a month after the truck.
   *
   * The days here are the days `walkTo` uses, so the order holds: raised on
   * day 0, sent on day 1, checked on day 2, approved and the challan drawn on
   * day 3, on the road on day 4.
   */
  await prisma.demoRequest.update({
    where: { id: booking.requestId },
    data: {
      createdAt: at,
      demoDate: plus(3),
      expectedReturnDate: plus(60),
      ...(booking.requestRef && reaches(booking.stop, 'submitted') ? { submittedAt: plus(1) } : {}),
    },
  })

  if (booking.caseId) {
    await prisma.demoCase.update({ where: { id: booking.caseId }, data: { createdAt: at } })
  }
  if (booking.legId && reaches(booking.stop, 'approved')) {
    await prisma.movementLeg.update({ where: { id: booking.legId }, data: { challanDate: plus(3) } })
  }
}

/** Just the three writers `backdate` needs, so nothing else can reach through it. */
export interface BackdatingClient {
  demoRequest: { update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown> }
  demoCase: { update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown> }
  movementLeg: { update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown> }
}

// ---------------------------------------------------------------------------
// The approval matrix's road
// ---------------------------------------------------------------------------

/** Where a matrix-routed booking is left resting. */
export type MatrixEnding = 'crossCheck' | 'sentBack' | 'deskAgain'

/**
 * The switch IT turns, turned by IT.
 *
 * The matrix is read once per submit and once per ask for more time, so the
 * seed turns it on around exactly those acts and off again after — the
 * scenario world rests with it off, like UAT, and every other scenario walks
 * the road it always has.
 */
export async function withTheMatrix<T>(walk: Walk, it: string, work: () => Promise<T>): Promise<T> {
  await post(walk.http, 'Turning the matrix on', '/api/admin/settings', it, { key: 'APPROVAL_CHAIN', value: 'true' })
  try {
    return await work()
  } finally {
    await post(walk.http, 'Turning the matrix off', '/api/admin/settings', it, { key: 'APPROVAL_CHAIN', value: 'false' })
  }
}

/**
 * A booking sent down the matrix's road and left where the scenario wants it.
 *
 *   crossCheck  sent, and resting with the FAS reviewer
 *   sentBack    the reviewer sent it back with a reason; it waits on its owner
 *   deskAgain   raised by the desk, corrected by the reviewer and passed on —
 *               so the desk's own check, skipped when nothing changes, is back
 */
export async function walkTheMatrix(
  walk: Walk,
  booking: Booking,
  people: { raisedBy: string; reviewer: string; it: string; ownerId: string },
  ending: MatrixEnding,
): Promise<Booking> {
  const { http, ground } = walk
  const by = people.raisedBy

  const shipTo = await post(http, 'Creating the ship-to', '/api/customers/ship-to', by, {
    customerId: ground.customerId,
    partyType: 'Customer',
    name: ground.customerName,
    addressLines: 'Scenario seed address',
    city: 'New Delhi',
    state: 'Delhi',
    pincode: '110029',
    gstin: '07ZZUCZ9158Z1Z7',
    contactName: 'Dr Arvind Menon',
    contactPhone: '9812345678',
  })
  const created = await post(http, 'Creating the request', '/api/requests', by, {
    ...(by !== booking.owner ? { requestorUserId: people.ownerId } : {}),
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: ground.customerId,
    shipToAddressId: (shipTo as { id: string }).id,
    shipToPartyType: 'Customer',
    endUserLocation: 'Scenario seed',
    demoDate: planned(4),
    expectedReturnDate: planned(60),
    boxCount: 2,
    approxWeightKg: 34,
    remarks: `scenario:${booking.scenario}`,
    lines: [{ productId: booking.unit.productId, quantityRequested: 1, preferredAssetId: booking.unit.assetId }],
  })
  booking.requestId = (created as { id: string }).id
  booking.requestRef = (created as { requestRef: string }).requestRef
  await satisfyPapers(walk, booking.requestId, by)

  await withTheMatrix(walk, people.it, () =>
    post(http, 'Sending it down the matrix', `/api/requests/${booking.requestId}/submit`, by),
  )

  const queue = await get<{ taskId: string; requestId: string }[]>(
    http,
    "Reading the reviewer's queue",
    '/api/approvals',
    people.reviewer,
  )
  const review = queue.find((one) => one.requestId === booking.requestId)
  if (!review) throw new Error(`${booking.requestRef} did not reach ${people.reviewer} for the cross-check`)
  booking.taskId = review.taskId
  booking.rests = ending
  if (ending === 'crossCheck') return booking

  if (ending === 'sentBack') {
    await post(http, 'Sending it back', `/api/approvals/${review.taskId}/decide`, people.reviewer, {
      decision: 'SEND_BACK',
      reason: 'Add the demo dates the customer agreed, so the approver can see the window.',
    })
    booking.taskId = undefined
    return booking
  }

  // deskAgain: the reviewer changes something before it reaches the desk.
  await patch(http, 'Correcting it', `/api/requests/${booking.requestId}`, people.reviewer, {
    remarks: `scenario:${booking.scenario} — corrected by the FAS reviewer: the end user is the pathology lab`,
  })
  await post(http, 'Passing it on', `/api/approvals/${review.taskId}/decide`, people.reviewer, { decision: 'PASS' })
  booking.taskId = undefined
  return booking
}

/**
 * A demo run past its allowance, and more time asked for on it.
 *
 * The booking walks the road it always has, dated so the installation was a
 * hundred days ago against a ninety-day allowance. More time is then asked for
 * by the person it is for, with the matrix switched on for the ask — and, for
 * the scenario that shows it granted, the matrix's extension approver says yes.
 */
export async function overrunAndAsk(
  walk: Walk,
  booking: Booking,
  people: { extension: string; it: string },
  grant: boolean,
): Promise<Booking> {
  await walkTo(walk, booking)
  const askedTo = planned(21)
  const asked = await withTheMatrix(walk, people.it, () =>
    post<{ id: string }>(walk.http, 'Asking for more time', `/api/legs/${booking.legId}/extensions`, booking.owner, {
      askedTo,
      reason: 'The customer is running a second batch of samples and wants three more weeks.',
    }),
  )
  booking.extensionId = asked.id
  booking.rests = grant ? 'moreTimeGranted' : 'moreTimeAsked'
  if (!grant) return booking

  await post(walk.http, 'Granting more time', `/api/extensions/${asked.id}/decide`, people.extension, {
    decision: 'GRANT',
    note: 'Fine — and it comes back after that.',
  })
  return booking
}

/**
 * The ending that is not on the line.
 *
 * Called once the walk has reached the twist's own stop. Each of these is a
 * real act by a real person through the API the screens call, for the same
 * reason the main line is: an ending written straight into the database is an
 * ending the product could never have produced, and the screen that renders it
 * is then the only thing that has never been tried.
 */
export async function twistAfter(walk: Walk, booking: Booking): Promise<Booking> {
  const { http, ground } = walk
  const { cast } = ground
  if (!booking.twist) return booking

  if (booking.twist === 'withdrawn') {
    await post(http, 'Withdrawing', `/api/requests/${booking.requestId}/withdraw`, booking.owner, {})
    return booking
  }

  if (booking.twist === 'turnedDown') {
    if (!booking.taskId) throw new Error(`${booking.requestRef} passed its review without raising an approval.`)
    await post(http, 'Declining it', `/api/approvals/${booking.taskId}/decide`, cast.approver, {
      decision: 'REJECT',
      reason: 'The customer has one of these on evaluation already. Ask again after it comes back.',
    })
    return booking
  }

  // ── It goes on to a second customer rather than home ──────────────────────
  const desk = cast.salesAdmin
  const shipTo = await post(http, 'Creating the second ship-to', '/api/customers/ship-to', desk, {
    customerId: ground.nextCustomerId,
    partyType: 'Customer',
    name: ground.nextCustomerName,
    addressLines: 'Scenario seed address',
    city: ground.nextCustomerCity,
    state: 'Maharashtra',
    pincode: '400012',
    gstin: '27ZZGCZ6317L1ZO',
    contactName: 'Katie Ganly',
    contactPhone: '9876500033',
  })

  /*
   * An onward move is a real booking against the case the unit is already on,
   * which is what `demoCaseId` says. Routing it anywhere else would open a
   * second case for one instrument and the statutory clock would restart,
   * which is the whole reason the field exists.
   */
  const onward = await post(http, 'Raising the onward booking', '/api/requests', desk, {
    demoCaseId: booking.caseId,
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: ground.nextCustomerId,
    shipToAddressId: (shipTo as { id: string }).id,
    shipToPartyType: 'Customer',
    endUserLocation: 'Scenario seed',
    demoDate: planned(7),
    expectedReturnDate: planned(50),
    boxCount: 2,
    approxWeightKg: 34,
    remarks: `scenario:${booking.scenario} onward`,
    lines: [{ productId: booking.unit.productId, quantityRequested: 1, preferredAssetId: booking.unit.assetId }],
  })
  const onwardId = (onward as { id: string }).id

  await satisfyPapers(walk, onwardId, desk)
  await post(http, 'Submitting the onward booking', `/api/requests/${onwardId}/submit`, desk)

  /*
   * A booking the desk raised does not come back to the desk.
   *
   * Submitting it goes straight to the approver, because the person who would
   * do the review is the person who typed it. So the state is read rather than
   * assumed: this walked into WRONG_STATE the first time by passing a review
   * that had already happened.
   */
  const detail = await get<{ status: string; attachments: { id: string }[] }>(
    http,
    'Reading the onward booking',
    `/api/requests/${onwardId}`,
    desk,
  )
  if (detail.status === 'AWAITING_REVIEW') {
    await post(http, 'Passing the onward review', `/api/requests/${onwardId}/review`, desk, {
      decision: 'PASS',
      validatedDocumentIds: detail.attachments.map((one) => one.id),
    })
  }

  const queue = await get<{ taskId: string; requestId: string }[]>(
    http,
    "Reading the approver's queue",
    '/api/approvals',
    cast.approver,
  )
  const task = queue.find((one) => one.requestId === onwardId)
  if (task) {
    await post(http, 'Approving the onward booking', `/api/approvals/${task.taskId}/decide`, cast.approver, {
      decision: 'APPROVE',
    })
  }
  return booking
}
