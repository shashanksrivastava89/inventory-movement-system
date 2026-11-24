/**
 * The rest of the booking path, against the real API.
 *
 * Jorja's round: a booking recorded wrong had no way to be changed short of a
 * rollback; the rail said "Pick-up booked" when a request had only been
 * drawn; the pickup request printed the demo room's GST label as the client
 * and a customer's address with no state or pin code; an onward box was booked
 * for collection by the Chennai demo room's contact; and the docket was a
 * paragraph where a warehouse wanted a table. Each is held here at the API.
 *
 * Its own bookings on units nothing has a claim on, walked by the scenario
 * walker, so the shared scenario world is left as it was.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'
import { walkTo, type Booking, type Stop } from '../prisma/scenarios/journey'
import { attach } from '../prisma/scenarios/driver'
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
async function unclaimedUnit(): Promise<Unit> {
  const row = await prisma.demoAsset.findFirst({
    where: {
      id: { notIn: [...taken] },
      isActive: true,
      serialNumber: { not: null },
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

async function book(stop: Stop, name: string): Promise<Booking> {
  const unit = await unclaimedUnit()
  return walkTo(
    { http, ground, startedDaysAgo: 30 },
    { scenario: name, stop, requestId: '', requestRef: '', unit, owner: ground.cast.requestor },
  )
}

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

describe('changing a booking (note 13)', () => {
  let booked: Booking
  beforeAll(async () => {
    booked = await book('pickupBooked', 'BC-CHANGE')
  }, 120_000)

  it('changes what moved, keeps the rest, and tells the movement’s history', async () => {
    const changed = await http
      .post(`/api/legs/${booked.legId}/booking`)
      .set(as(DESK))
      .send({ carrierCode: 'EXPEDITORS', carrierToken: 'EX-4410', approxWeightKg: 41 })
      .expect(201)
    expect(changed.body.changes.map((one: { field: string }) => one.field).sort()).toEqual([
      'approxWeightKg',
      'carrierCode',
      'carrierToken',
    ])
    expect(changed.body.warnings).toEqual([])

    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg).toMatchObject({ status: 'PICKUP_BOOKED', carrierCode: 'EXPEDITORS', carrierToken: 'EX-4410', boxCount: 2 })
    expect(Number(leg.approxWeightKg)).toBe(41)
    expect(await prisma.legEvent.count({ where: { movementLegId: booked.legId, eventType: 'BOOKING_CHANGED' } })).toBe(1)
    expect(
      await prisma.auditEvent.count({ where: { entityId: booked.legId, action: 'BOOKING_CHANGED' } }),
    ).toBeGreaterThanOrEqual(3)
  })

  it('says a recorded e-way bill names the old carrier', async () => {
    await prisma.movementLeg.update({ where: { id: booked.legId }, data: { ewayBillNumber: '341003454399' } })
    const changed = await http
      .post(`/api/legs/${booked.legId}/booking`)
      .set(as(DESK))
      .send({ carrierCode: 'BLUEDART' })
      .expect(201)
    expect(changed.body.warnings).toEqual([
      'E-way bill 341003454399 names Expeditors in its Part B. Update it on the portal before the box goes.',
    ])
  })

  it('takes only a carrier the master offers', async () => {
    const refused = await http.post(`/api/legs/${booked.legId}/booking`).set(as(DESK)).send({ carrierCode: 'NOBODY' })
    expect(refused.status).toBe(404)
  })

  it('will not leave a booking without its token or waybill', async () => {
    // The walk booked it with a token and a waybill: clearing one still leaves a booking.
    await http.post(`/api/legs/${booked.legId}/booking`).set(as(DESK)).send({ carrierToken: '' }).expect(201)
    const refused = await http.post(`/api/legs/${booked.legId}/booking`).set(as(DESK)).send({ awbNumber: '' })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('NOT_BOOKED')
  })

  it('is refused once the docket has gone, and offered with the reason', async () => {
    const sent = await book('docketSent', 'BC-SENT')
    const refused = await http.post(`/api/legs/${sent.legId}/booking`).set(as(DESK)).send({ carrierToken: 'X' })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('DOCKET_ALREADY_SENT')

    const actions = await http.get(`/api/cases/${sent.caseId}/actions`).set(as(DESK)).expect(200)
    const change = (actions.body[sent.legId!] as { trigger: string; blockedReason: string | null }[]).find(
      (one) => one.trigger === 'CHANGE_BOOKING',
    )
    expect(change?.blockedReason).toBe('The docket has gone with this booking, so it names the old one. Roll back to change it.')
  }, 120_000)
})

describe('the booking on the rail', () => {
  it('is stamped when the booking is recorded, and goes with it on the way back', async () => {
    const booked = await book('pickupBooked', 'BC-UNDO')
    const before = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(before.pickupRequestedAt).not.toBeNull()
    expect(before.pickupBookedAt).not.toBeNull()

    await http
      .post(`/api/legs/${booked.legId}/rollback`)
      .set(as(DESK))
      .send({ to: 'approved', reason: 'Booked with the wrong carrier' })
      .expect(201)
    const after = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(after).toMatchObject({ status: 'CHALLAN_GENERATED', pickupRequestedAt: null, pickupBookedAt: null, carrierToken: null })

    const view = await http.get(`/api/legs/${booked.legId}`).set(as(DESK)).expect(200)
    expect(view.body.leg).toMatchObject({ isOnward: false, hop: 1, hops: 1, pickupBookedAt: null })
  }, 120_000)
})

describe('the pickup request (note 12)', () => {
  it('names the company as the client, not the demo room', async () => {
    const booked = await book('pickupBooked', 'BC-CLIENT')
    const mail = await http.get(`/api/legs/${booked.legId}/pickup-request/mail`).set(as(DESK)).expect(200)
    expect(mail.body.body).toContain('Client: Acme Life Sciences India Pvt Ltd\n')
    expect(mail.body.body).not.toContain('Client: Acme Life Sciences India Pvt Ltd —')
  }, 120_000)
})

describe('a booking and its address, in one transaction', () => {
  it('leaves no address behind when the booking is refused', async () => {
    const unit = await unclaimedUnit()
    const name = `Nowhere Hospital ${Date.now()}`
    const refused = await http
      .post('/api/requests')
      .set(as(ground.cast.requestor))
      .send({
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId: ground.customerId,
        shipTo: {
          customerId: ground.customerId,
          partyType: 'Customer',
          name,
          addressLines: 'Nowhere Road',
          city: 'New Delhi',
          state: 'Delhi',
          pincode: '110029',
        },
        shipToPartyType: 'Customer',
        demoDate: day(3),
        // Far past any purpose's allowance: refused after the address would have been written.
        expectedReturnDate: day(400),
        lines: [{ productId: unit.productId, quantityRequested: 1, preferredAssetId: unit.assetId }],
      })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe('DEMO_WINDOW_INVALID')
    expect(await prisma.shipToAddress.count({ where: { name } })).toBe(0)
  })

  it('writes the address with the booking when it is accepted', async () => {
    const unit = await unclaimedUnit()
    const name = `Somewhere Hospital ${Date.now()}`
    const made = await http
      .post('/api/requests')
      .set(as(ground.cast.requestor))
      .send({
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId: ground.customerId,
        shipTo: { partyType: 'Customer', name, addressLines: 'Somewhere Road', city: 'Mumbai', state: 'Maharashtra', pincode: '400012' },
        shipToPartyType: 'Customer',
        demoDate: day(3),
        expectedReturnDate: day(30),
        lines: [{ productId: unit.productId, quantityRequested: 1, preferredAssetId: unit.assetId }],
      })
      .expect(201)
    const saved = await prisma.demoRequest.findUniqueOrThrow({ where: { id: made.body.id }, include: { shipToAddress: true } })
    expect(saved.shipToAddress?.name).toBe(name)
    expect(saved.shipToAddress?.stateCode).toBe('27')
    await http.delete(`/api/requests/${made.body.id}`).set(as(ground.cast.requestor))
  })
})

describe('an onward booking, collected from the holder (note 17)', () => {
  let onwardLegId: string

  beforeAll(async () => {
    const booked = await book('released', 'BC-ONWARD')
    const onward = await http
      .post('/api/requests')
      .set(as(DESK))
      .send({
        demoCaseId: booked.caseId,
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
        pickupContactEmail: 'Arjun.Pike@example.com',
        lines: [],
      })
      .expect(201)
    const id = onward.body.id as string

    const detail = await http.get(`/api/requests/${id}`).set(as(DESK)).expect(200)
    for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
      await attach(http, `/api/requests/${id}/attachments`, DESK, paper.documentTypeCode, 'paper.pdf')
    }
    await http.post(`/api/requests/${id}/submit`).set(as(DESK)).send({}).expect(201)
    const now = await http.get(`/api/requests/${id}`).set(as(DESK)).expect(200)
    if (now.body.status === 'AWAITING_REVIEW' || now.body.status === 'SUBMITTED') {
      await http
        .post(`/api/requests/${id}/review`)
        .set(as(DESK))
        .send({ decision: 'PASS', validatedDocumentIds: (now.body.attachments as { id: string }[]).map((one) => one.id) })
        .expect(201)
    }
    const queue = await http.get('/api/approvals').set(as(ground.cast.approver)).expect(200)
    const task = (queue.body as { taskId: string; requestId: string }[]).find((one) => one.requestId === id)
    if (task) {
      await http.post(`/api/approvals/${task.taskId}/decide`).set(as(ground.cast.approver)).send({ decision: 'APPROVE' }).expect(201)
    }
    const leg = await prisma.movementLeg.findFirstOrThrow({
      where: { demoCaseId: booked.caseId, demoRequestId: id },
      select: { id: true },
    })
    onwardLegId = leg.id
  }, 180_000)

  it('carries who hands it over onto the movement, and reads as onward', async () => {
    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: onwardLegId } })
    expect(leg).toMatchObject({
      pickupContactName: 'Arjun Pike',
      pickupContactPhone: '9812345678',
      pickupContactEmail: 'arjun.pike@example.com',
      shipFromLocationId: null,
    })
    const view = await http.get(`/api/legs/${onwardLegId}`).set(as(DESK)).expect(200)
    expect(view.body.leg).toMatchObject({ isOnward: true, hop: 2, hops: 2 })
  })

  it('asks the carrier to collect from the holder’s address, with its state and pin code', async () => {
    await http
      .post(`/api/legs/${onwardLegId}/pickup-form`)
      .set(as(DESK))
      .send({ boxCount: 1, approxWeightKg: 12, dispatchMode: 'ROAD', carrierCode: 'BLUEDART' })
      .expect(201)
    const mail = await http.get(`/api/legs/${onwardLegId}/pickup-request/mail`).set(as(DESK)).expect(200)
    const pickUp = (mail.body.body as string).split('\n').find((line) => line.startsWith('Pick Up address:'))
    expect(pickUp).toMatch(/New Delhi, Delhi 110029$/)
    expect(mail.body.body).toContain('Contact person: Arjun Pike')
  })

  it('sends the docket to whoever hands it over, as a message and a table', async () => {
    await http
      .post(`/api/legs/${onwardLegId}/pickup`)
      .set(as(DESK))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-ONWARD' })
      .expect(201)
    const preview = await http
      .post(`/api/legs/${onwardLegId}/docket/preview`)
      .set(as(DESK))
      .send({ attachmentIds: [] })
      .expect(201)
    expect(preview.body.to).toBe('arjun.pike@example.com')
    expect(preview.body.recipient.rule).toBe('handing over the box')
    expect(preview.body.rows.map((row: { label: string }) => row.label)).toContain('Collect from')
    expect(preview.body.html).toContain('<table')
    expect(preview.body.intro).not.toContain('In the envelope')

    // The sender's own words come back rendered with the movement's table.
    const mine = await http
      .post(`/api/legs/${onwardLegId}/docket/preview`)
      .set(as(DESK))
      .send({ attachmentIds: [], body: 'Hello Arjun,\n\nThe courier comes on Tuesday.' })
      .expect(201)
    expect(mine.body.body.startsWith('Hello Arjun,\n\nThe courier comes on Tuesday.')).toBe(true)
    expect(mine.body.html).toContain('The courier comes on Tuesday.')
    expect(mine.body.html).toContain('Collect from')
  })
})
