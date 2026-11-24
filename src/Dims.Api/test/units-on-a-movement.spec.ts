/**
 * Every unit on a movement moves with it.
 *
 * A booking can carry more than the unit its case is headed by. Its challan
 * draws a line for every unit held for it, and approving it commits every one;
 * but each custody write after that -- the dispatch either way, the arrival,
 * the GRN, a write-off and a rollback -- named the case's own unit alone. So
 * the second unit on a booking stood "being packed" at Chennai while the box
 * was on the road, at the customer and home again, and Inventory, Where things
 * are and Master data's Standing filter, which all read custody by one rule
 * (`domain/register.ts`), counted it there.
 *
 * Each check here reads a unit four ways -- its custody row and the three
 * screens' own endpoints -- and holds them to one standing.
 *
 * Its own bookings on units nothing has a claim on, walked by the scenario
 * walker, so the shared scenario world is left as it was.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { custodiesOf, standingOf, type Standing } from '../src/domain/register'
import { prisma } from './fixtures'
import { walkTo, type Booking, type Stop } from '../prisma/scenarios/journey'
import { attach, recordEwayBill } from '../prisma/scenarios/driver'
import { findGround, type Ground } from '../prisma/scenarios/cast'
import type { Unit } from '../prisma/scenarios/catalogue'

const DESK = 'gogan.boylan@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
let ground: Ground

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
  ground = await findGround(prisma as never)
}, 60_000)

afterAll(async () => {
  await app.close()
})

const taken: string[] = []

/** A unit at Chennai nothing has a claim on, of a product other than the ones named. */
async function unclaimedUnit(notOf: readonly string[] = []): Promise<Unit> {
  const row = await prisma.demoAsset.findFirst({
    where: {
      id: { notIn: [...taken] },
      isActive: true,
      serialNumber: { not: null },
      productId: { notIn: [...notOf] },
      product: { hsnCode: { not: null }, gstRate: { not: null }, catalogueNumber: { not: { startsWith: 'TEST-' } } },
      status: { status: 'AVAILABLE', OR: [{ currentLocationId: ground.home.id }, { currentLocationId: null }] },
      reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } } },
    },
    orderBy: { serialNumber: 'desc' },
    select: { id: true, productId: true, serialNumber: true, description1: true },
  })
  if (!row?.productId) throw new Error('No unclaimed unit left to book. Reset the test database.')
  taken.push(row.id)
  return { assetId: row.id, productId: row.productId, serialNumber: row.serialNumber ?? '', description: row.description1 ?? 'instrument' }
}

/** A booking of two units -- the case's own and one more -- walked to a stop. */
async function bookTwo(stop: Stop, name: string): Promise<{ booked: Booking; units: readonly [Unit, Unit] }> {
  const head = await unclaimedUnit()
  const more = await unclaimedUnit([head.productId])
  const booked = await walkTo(
    { http, ground, startedDaysAgo: 30 },
    { scenario: name, stop, requestId: '', requestRef: '', unit: head, alsoCarries: [more], owner: ground.cast.requestor },
  )
  return { booked, units: [head, more] }
}

/**
 * Where each unit stands, read four ways: its custody row, Inventory's row,
 * Master data's Standing filter, and Where things are -- a unit at a customer
 * among the places, one on the road among the trucks, anything else in neither.
 */
async function expectStanding(units: readonly Unit[], standing: Standing): Promise<void> {
  const map = await http.get('/api/admin/whereabouts').set(as(DESK)).expect(200)
  const atCustomers = new Set<string>(
    (map.body.states as { items: { assetId: string }[] }[]).flatMap((state) => state.items.map((item) => item.assetId)),
  )
  const onTheRoad = new Set<string>((map.body.inTransit as { assetId: string }[]).map((item) => item.assetId))

  for (const unit of units) {
    const said = `${unit.serialNumber} (${unit.description})`
    const custody = await prisma.assetStatus.findUniqueOrThrow({ where: { assetId: unit.assetId } })
    expect(standingOf(custody.status), `${said}: custody ${custody.status}`).toBe(standing)

    const inventory = await http.get('/api/assets').query({ q: unit.serialNumber }).set(as(DESK)).expect(200)
    const row = (inventory.body.rows as { id: string; status: string }[]).find((one) => one.id === unit.assetId)
    expect(standingOf(row?.status), `${said}: Inventory says ${row?.status}`).toBe(standing)

    const master = await http
      .get('/api/admin/master/assets')
      .query({ q: unit.serialNumber, standing: custodiesOf(standing).join(',') })
      .set(as(DESK))
      .expect(200)
    expect((master.body.rows as { id: string }[]).map((one) => one.id), `${said}: Master data's Standing filter`).toContain(
      unit.assetId,
    )

    expect(atCustomers.has(unit.assetId), `${said}: at a customer on Where things are`).toBe(standing === 'customer')
    expect(onTheRoad.has(unit.assetId), `${said}: on the road on Where things are`).toBe(standing === 'road')
  }
}

/** Each unit's custody row, in the order given. */
async function custodyOf(units: readonly Unit[]) {
  return Promise.all(
    units.map((unit) =>
      prisma.assetStatus.findUniqueOrThrow({
        where: { assetId: unit.assetId },
        select: { status: true, currentCaseId: true, currentLegId: true },
      }),
    ),
  )
}

/** The units on a movement's challan, sorted: which line each is on is not the point. */
async function linesOf(legId: string): Promise<string[]> {
  const lines = await prisma.movementLegLine.findMany({ where: { movementLegId: legId } })
  return lines.map((line) => line.assetId ?? '').sort()
}

const idsOf = (units: readonly Unit[]) => units.map((unit) => unit.assetId).sort()

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

/** A booking to the next customer, collected from the holder at the first. */
function toTheNextCustomer(): Record<string, unknown> {
  return {
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: ground.nextCustomerId,
    shipTo: {
      customerId: ground.nextCustomerId,
      partyType: 'Customer',
      name: ground.nextCustomerName,
      addressLines: '12 Parel Road',
      city: 'Mumbai',
      state: 'Maharashtra',
      pincode: '400012',
      contactName: 'Katie Ganly',
      contactPhone: '9876500033',
    },
    shipToPartyType: 'Customer',
    demoDate: day(5),
    expectedReturnDate: day(40),
    pickupContactName: 'Arjun Pike',
    pickupContactPhone: '9812345678',
    pickupContactEmail: 'arjun.pike@example.com',
  }
}

/**
 * A booking raised, sent, passed where it waits on the desk and approved where
 * it waits on an approver -- whichever of those its road has -- and the
 * movement its approval opened.
 */
async function raiseAndApprove(body: Record<string, unknown>, raisedBy: string): Promise<{ requestId: string; legId: string }> {
  const made = await http.post('/api/requests').set(as(raisedBy)).send(body).expect(201)
  const requestId = made.body.id as string
  const detail = await http.get(`/api/requests/${requestId}`).set(as(raisedBy)).expect(200)
  for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
    await attach(http, `/api/requests/${requestId}/attachments`, raisedBy, paper.documentTypeCode, 'paper.pdf')
  }
  await http.post(`/api/requests/${requestId}/submit`).set(as(raisedBy)).send({}).expect(201)
  const sent = await http.get(`/api/requests/${requestId}`).set(as(DESK)).expect(200)
  if (sent.body.status === 'AWAITING_REVIEW' || sent.body.status === 'SUBMITTED') {
    await http
      .post(`/api/requests/${requestId}/review`)
      .set(as(DESK))
      .send({ decision: 'PASS', validatedDocumentIds: (sent.body.attachments as { id: string }[]).map((one) => one.id) })
      .expect(201)
  }
  const queue = await http.get('/api/approvals').set(as(ground.cast.approver)).expect(200)
  const task = (queue.body as { taskId: string; requestId: string }[]).find((one) => one.requestId === requestId)
  if (task) {
    await http.post(`/api/approvals/${task.taskId}/decide`).set(as(ground.cast.approver)).send({ decision: 'APPROVE' }).expect(201)
  }
  const leg = await prisma.movementLeg.findFirstOrThrow({
    where: { demoRequestId: requestId, direction: 'FORWARD' },
    select: { id: true },
  })
  return { requestId, legId: leg.id }
}

/** The desk gets a movement on the road: the pickup asked for and booked, the e-way bill, the docket, the dispatch. */
async function sendOff(legId: string, name: string, pickupRequest = true): Promise<void> {
  if (pickupRequest) {
    await http
      .post(`/api/legs/${legId}/pickup-form`)
      .set(as(DESK))
      .send({ boxCount: 2, approxWeightKg: 30, dispatchMode: 'ROAD', carrierCode: 'BLUEDART' })
      .expect(201)
  }
  await http
    .post(`/api/legs/${legId}/pickup`)
    .set(as(DESK))
    .send({ carrierCode: 'BLUEDART', carrierToken: `BD-${name}`, awbNumber: '69218600001' })
    .expect(201)
  const eway = await recordEwayBill(http, legId, DESK, '381005100001')
  const slip = await attach(http, `/api/legs/${legId}/attachments`, DESK, 'WAYBILL_SLIP', 'bluedart-waybill.pdf')
  await http.post(`/api/legs/${legId}/docket`).set(as(DESK)).send({ attachmentIds: [slip.id, eway.id] }).expect(201)
  await http.post(`/api/legs/${legId}/dispatch`).set(as(DESK)).send({}).expect(201)
}

/**
 * The movement's demo, finished and sent home: the arrival and the release
 * recorded for the holder, the return raised, its papers filed, and the trip
 * home booked, sent and received. Returns the return movement.
 */
async function bringHome(legId: string, caseId: string, name: string): Promise<string> {
  await http.post(`/api/legs/${legId}/deliver`).set(as(DESK)).send({}).expect(201)
  await http.post(`/api/legs/${legId}/release`).set(as(DESK)).send({ note: 'Boxed at reception' }).expect(201)
  const raised = await http.post(`/api/legs/${legId}/request-return`).set(as(DESK)).expect(201)
  const returnLegId = raised.body.returnLegId as string
  const kase = await http.get(`/api/cases/${caseId}`).set(as(DESK)).expect(200)
  for (const paper of kase.body.returnDocumentsMissing as { documentTypeCode: string }[]) {
    // The last paper to land draws the return challan that was waiting on it.
    await attach(http, `/api/legs/${legId}/attachments`, DESK, paper.documentTypeCode, 'paper.pdf')
  }
  const drawn = await prisma.movementLeg.findUniqueOrThrow({ where: { id: returnLegId }, select: { challanNumber: true } })
  expect(drawn.challanNumber, 'the return challan is drawn').toBeTruthy()

  await sendOff(returnLegId, `R-${name}`, false)
  await http
    .post(`/api/legs/${returnLegId}/grn`)
    .set(as(DESK))
    .send({ grnEvidenceRef: `DIMS/GRN/2026/${name}`, grnVerificationResult: 'RECEIVED_INTACT' })
    .expect(201)
  return returnLegId
}

/**
 * Units standing on a movement that was handed on to the next one. Nothing
 * can send a unit anywhere from there: the movement is superseded.
 */
async function leftBehind(units: readonly Unit[]): Promise<string[]> {
  const rows = await prisma.assetStatus.findMany({
    where: { assetId: { in: units.map((unit) => unit.assetId) } },
    select: { assetId: true, status: true, currentLeg: { select: { legSequence: true, status: true } } },
  })
  return rows
    .filter((row) => row.currentLeg?.status === 'ONWARD_LEG_RAISED')
    .map((row) => {
      const unit = units.find((one) => one.assetId === row.assetId)!
      return `${unit.serialNumber} (${unit.description}): ${row.status} on movement ${row.currentLeg!.legSequence}, handed on`
    })
}

describe('a booking of two units, out of Chennai', () => {
  let booked: Booking
  let units: readonly [Unit, Unit]
  beforeAll(async () => {
    ;({ booked, units } = await bookTwo('docketSent', 'MU-OUT'))
  }, 180_000)

  it('draws a line for each and commits both at the approval', async () => {
    expect(await linesOf(booked.legId!)).toEqual(idsOf(units))
    const view = await http.get(`/api/legs/${booked.legId}`).set(as(DESK)).expect(200)
    expect(view.body.leg.unitCount).toBe(2)
    expect((await custodyOf(units)).map((one) => one.status)).toEqual(['COMMITTED', 'COMMITTED'])
    await expectStanding(units, 'packing')
  })

  it('puts both on the road when the box leaves, on the case and the movement', async () => {
    await http
      .post(`/api/legs/${booked.legId}/dispatch`)
      .set(as(DESK))
      .send({ dispatchConfirmationRef: 'two units, one box' })
      .expect(201)
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'IN_TRANSIT_OUT', currentCaseId: booked.caseId, currentLegId: booked.legId })
    }
    await expectStanding(units, 'road')
  })

  it('stands both at the customer when it arrives', async () => {
    await http.post(`/api/legs/${booked.legId}/deliver`).set(as(ground.cast.requestor)).send({}).expect(201)
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'AT_DESTINATION', currentCaseId: booked.caseId, currentLegId: booked.legId })
    }
    await expectStanding(units, 'customer')
  })

  it('takes both off the register when the case is written off, and says so', async () => {
    const written = await http
      .post(`/api/cases/${booked.caseId}/write-off`)
      .set(as(DESK))
      .send({ reasonCode: 'LOST', note: 'Both boxes went missing at the lab', financeNotified: true })
      .expect(201)
    const serials = units.map((unit) => unit.serialNumber)
    expect(written.body.units).toEqual(serials)

    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'INACTIVE', currentCaseId: null, currentLegId: null })
    }
    const assets = await prisma.demoAsset.findMany({ where: { id: { in: units.map((unit) => unit.assetId) } } })
    expect(assets.map((asset) => asset.isActive)).toEqual([false, false])

    // Finance's entry is per unit, so the trail names every one.
    const trail = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: booked.caseId, action: 'ASSET_WRITTEN_OFF' } })
    expect(JSON.parse(trail.newValue ?? '{}').units).toEqual(serials)

    // Off the register is off every screen that counts it.
    for (const unit of units) {
      const inventory = await http.get('/api/assets').query({ q: unit.serialNumber }).set(as(DESK)).expect(200)
      expect((inventory.body.rows as { id: string }[]).map((one) => one.id)).not.toContain(unit.assetId)
      const master = await http.get('/api/admin/master/assets').query({ q: unit.serialNumber }).set(as(DESK)).expect(200)
      expect((master.body.rows as { id: string }[]).map((one) => one.id)).not.toContain(unit.assetId)
    }
  })
})

describe('a booking of two units, the trip home', () => {
  let booked: Booking
  let units: readonly [Unit, Unit]
  beforeAll(async () => {
    ;({ booked, units } = await bookTwo('returnDocketSent', 'MU-HOME'))
  }, 240_000)

  it('stands both at the customer, on the movement that took them there, while the trip home is booked', async () => {
    expect(await linesOf(booked.returnLegId!)).toEqual(idsOf(units))
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'AT_DESTINATION', currentCaseId: booked.caseId, currentLegId: booked.legId })
    }
    await expectStanding(units, 'customer')
  })

  it('puts both on the road home when the holder records the dispatch', async () => {
    await http.post(`/api/legs/${booked.returnLegId}/dispatch`).set(as(ground.cast.requestor)).send({}).expect(201)
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'IN_TRANSIT_IN', currentCaseId: booked.caseId, currentLegId: booked.returnLegId })
    }
    await expectStanding(units, 'road')
  })

  it('stands both at the customer again when that dispatch is rolled back', async () => {
    await http
      .post(`/api/legs/${booked.returnLegId}/rollback`)
      .set(as(DESK))
      .send({ to: 'pickup', reason: 'The carrier did not come after all' })
      .expect(201)
    // Back with the holder, on the movement that took them there, as before the box left.
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'AT_DESTINATION', currentCaseId: booked.caseId, currentLegId: booked.legId })
    }
    await expectStanding(units, 'customer')

    await http.post(`/api/legs/${booked.returnLegId}/dispatch`).set(as(ground.cast.requestor)).send({}).expect(201)
    expect((await custodyOf(units)).map((one) => one.status)).toEqual(['IN_TRANSIT_IN', 'IN_TRANSIT_IN'])
  })

  it('puts both back on the shelf, off the case, at the GRN', async () => {
    await http
      .post(`/api/legs/${booked.returnLegId}/grn`)
      .set(as(DESK))
      .send({ grnEvidenceRef: 'DIMS/GRN/2026/MU-HOME', grnVerificationResult: 'RECEIVED_INTACT' })
      .expect(201)
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'AVAILABLE', currentCaseId: null, currentLegId: null })
    }
    await expectStanding(units, 'shelf')
    const kase = await prisma.demoCase.findUniqueOrThrow({ where: { id: booked.caseId } })
    expect(kase.status).toBe('CLOSED')
  })
})

describe('a booking of two units, rolled back past its approval', () => {
  let booked: Booking
  let units: readonly [Unit, Unit]
  beforeAll(async () => {
    ;({ booked, units } = await bookTwo('pickupBooked', 'MU-BACK'))
  }, 180_000)

  it('holds both again for the approver, and commits both to the new challan', async () => {
    await http
      .post(`/api/legs/${booked.legId}/rollback`)
      .set(as(DESK))
      .send({ to: 'requested', reason: 'Approved against the wrong customer' })
      .expect(201)
    expect((await custodyOf(units)).map((one) => one.status)).toEqual(['RESERVED', 'RESERVED'])
    await expectStanding(units, 'packing')

    const request = await prisma.demoRequest.findUniqueOrThrow({ where: { id: booked.requestId } })
    const task = await prisma.approvalTask.findFirstOrThrow({
      where: { demoRequestId: booked.requestId, round: request.currentRound, level: 'APPROVE', status: 'PENDING' },
    })
    const approved = await http
      .post(`/api/approvals/${task.id}/decide`)
      .set(as(ground.cast.approver))
      .send({ decision: 'APPROVE' })
      .expect(201)
    expect(await linesOf(approved.body.legId)).toEqual(idsOf(units))
    expect((await custodyOf(units)).map((one) => one.status)).toEqual(['COMMITTED', 'COMMITTED'])
  })
})

/*
 * The two ways a released booking could go on from where it stands: the desk
 * sending the box on to the next customer, and another booking taking one of
 * its units from the lab it is standing in. Either hands the released movement
 * on (ONWARD_LEG_RAISED), and a unit still standing on a movement that was
 * handed on has no way home: nothing raises a return from it, and every later
 * movement of the case carries what the new booking holds. So a booking taking
 * one unit of a pair from the field is refused, and the desk's onward booking
 * carries every unit (29-Sep-2026, Shashank). One released pair walks both, the
 * refusal first because it moves nothing.
 */
describe('a released two-unit booking, going on from where it stands', () => {
  let booked: Booking
  let units: readonly [Unit, Unit]
  let onward: { requestId: string; legId: string }
  /** What the second unit is told, on the picker and in the refusal alike: it travels with the case's own. */
  let withTheHead: string
  beforeAll(async () => {
    ;({ booked, units } = await bookTwo('released', 'MU-ONWARD'))
    withTheHead = `with ${units[0].serialNumber} on ${booked.caseRef}. The desk sends them on together from the case.`
  }, 240_000)

  it('does not offer one unit alone from the field, and tells the desk what it travels with', async () => {
    const [, second] = units
    // The requester's picker: no slot for it, anywhere.
    const slots = await http
      .get(`/api/products/${second.productId}/slots`)
      .query({ city: 'Mumbai' })
      .set(as(ground.cast.holder))
      .expect(200)
    expect((slots.body.slots as { slotId: string }[]).map((slot) => slot.slotId)).not.toContain(second.assetId)

    // The desk's picker at a review: there, not free, and why.
    const { inventoryNumber } = await prisma.demoAsset.findUniqueOrThrow({ where: { id: second.assetId } })
    const lot = await http.get(`/api/assets/availability/${inventoryNumber}`).set(as(DESK)).expect(200)
    const row = (lot.body.units as { assetId: string; status: string; why: string | null }[]).find(
      (one) => one.assetId === second.assetId,
    )
    expect(row).toMatchObject({ status: 'AT_DESTINATION', why: `Travels ${withTheHead}` })
  })

  it('refuses a booking of one unit from the field, naming what it travels with, and moves nothing', async () => {
    const [, second] = units
    // Another salesperson asks for the second unit from the lab it stands in.
    const made = await http
      .post('/api/requests')
      .set(as(ground.cast.holder))
      .send({
        ...toTheNextCustomer(),
        lines: [{ productId: second.productId, quantityRequested: 1, preferredAssetId: second.assetId }],
      })
      .expect(201)
    const requestId = made.body.id as string
    const detail = await http.get(`/api/requests/${requestId}`).set(as(ground.cast.holder)).expect(200)
    for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
      await attach(http, `/api/requests/${requestId}/attachments`, ground.cast.holder, paper.documentTypeCode, 'paper.pdf')
    }
    const refused = await http.post(`/api/requests/${requestId}/submit`).set(as(ground.cast.holder)).send({})
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: 'TRAVELS_WITH_OTHERS', message: `${second.serialNumber} travels ${withTheHead}` })

    expect((await prisma.demoRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('DRAFT')
    expect((await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })).status).toBe('RELEASED')
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'AT_DESTINATION', currentCaseId: booked.caseId, currentLegId: booked.legId })
    }
    await http.delete(`/api/requests/${requestId}`).set(as(ground.cast.holder))
  })

  it('sends both on when the desk sends it on, and leaves neither on the movement it went on from', async () => {
    onward = await raiseAndApprove({ ...toTheNextCustomer(), demoCaseId: booked.caseId, lines: [] }, DESK)
    expect(await linesOf(onward.legId), 'the onward challan names both units').toEqual(idsOf(units))
    await sendOff(onward.legId, 'MU-ONWARD')
    expect(await leftBehind(units)).toEqual([])
    for (const custody of await custodyOf(units)) {
      expect(custody).toEqual({ status: 'IN_TRANSIT_OUT', currentCaseId: booked.caseId, currentLegId: onward.legId })
    }
    await expectStanding(units, 'road')
  }, 120_000)

  it('brings both home before the case closes', async () => {
    await bringHome(onward.legId, booked.caseId!, 'MU-ONWARD')
    const kase = await prisma.demoCase.findUniqueOrThrow({ where: { id: booked.caseId } })
    expect(kase.status).toBe('CLOSED')
    const out = (await custodyOf(units))
      .map((custody, index) => ({ unit: units[index]!, custody }))
      .filter(({ custody }) => custody.status !== 'AVAILABLE' || custody.currentCaseId !== null)
      .map(({ unit, custody }) => `${unit.serialNumber} (${unit.description}): ${custody.status}`)
    expect(out, 'units still out on a case that has closed').toEqual([])
  }, 120_000)
})
