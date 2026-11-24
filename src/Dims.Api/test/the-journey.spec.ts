/**
 * What the redesign after Jorja's 25-Sep review asks of the API (28-Sep-2026).
 *
 * "It has already gone": a box booked and papered from Outlook is recorded
 * after the event, whatever it went without, and what it went without is kept
 * as a flag. A pickup request or a docket sent from Outlook is recorded as
 * sent. The booking carries the carrier's collection day. The arrival takes
 * the installation too, and finishing a demo takes the day it finished. And
 * the reminder schedule sends each milestone once, which the case then says.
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
import { findGround, type Ground } from '../prisma/scenarios/cast'
import type { Unit } from '../prisma/scenarios/catalogue'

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
    orderBy: { serialNumber: 'asc' },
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
const noon = (n: number) => `${day(n)}T12:00:00.000Z`

describe('it has already gone', () => {
  it('records the whole movement after the event, and keeps what it went without', async () => {
    const booked = await book('approved', 'TJ-GONE')
    const done = await http
      .post(`/api/legs/${booked.legId}/gone`)
      .set(as(ground.cast.salesAdmin))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-GONE-1', pickupDate: noon(-2), dispatchedOn: noon(-2), awbNumber: '77990012' })
      .expect(201)
    expect(done.body.without).toContain('NO_DOCKET')

    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg).toMatchObject({ status: 'DISPATCHED', carrierToken: 'BD-GONE-1', awbNumber: '77990012' })
    expect(leg.goneWithout).toContain('NO_DOCKET')
    expect(leg.dispatchedAt?.toISOString().slice(0, 10)).toBe(day(-2))
    const one = await prisma.demoCase.findUniqueOrThrow({ where: { id: leg.demoCaseId } })
    expect(one.firstDispatchedAt?.toISOString().slice(0, 10)).toBe(day(-2))
    expect(await prisma.legEvent.count({ where: { movementLegId: leg.id, eventType: 'RECORDED_AFTER_THE_EVENT' } })).toBe(1)
  }, 120_000)

  it('records the papers sent from Outlook as sent, and then misses nothing', async () => {
    const booked = await book('approved', 'TJ-GONE-FULL')
    const done = await http
      .post(`/api/legs/${booked.legId}/gone`)
      .set(as(ground.cast.salesAdmin))
      .send({ pickupRequestSentOn: noon(-4), carrierCode: 'BLUEDART', carrierToken: 'BD-GONE-2', docketSentOn: noon(-3), dispatchedOn: noon(-3) })
      .expect(201)
    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg).toMatchObject({ pickupRequestOutside: true, docketSentOutside: true })
    expect(done.body.without).not.toContain('NO_DOCKET')
  }, 120_000)

  it('refuses a dispatch with no carrier and no reference, and one already gone', async () => {
    const booked = await book('approved', 'TJ-GONE-BARE')
    const bare = await http.post(`/api/legs/${booked.legId}/gone`).set(as(ground.cast.salesAdmin)).send({ dispatchedOn: noon(-1) })
    expect(bare.status).toBe(409)
    expect(bare.body.code).toBe('NOT_BOOKED')
    await http
      .post(`/api/legs/${booked.legId}/gone`)
      .set(as(ground.cast.salesAdmin))
      .send({ carrierCode: 'BLUEDART', awbNumber: '1', dispatchedOn: noon(-1) })
      .expect(201)
    const twice = await http
      .post(`/api/legs/${booked.legId}/gone`)
      .set(as(ground.cast.salesAdmin))
      .send({ carrierCode: 'BLUEDART', awbNumber: '1', dispatchedOn: noon(-1) })
    expect(twice.body.code).toBe('NOT_ON_THE_DESK')
  }, 120_000)

  it('is the desk’s out of Chennai', async () => {
    const booked = await book('approved', 'TJ-GONE-WHO')
    const refused = await http
      .post(`/api/legs/${booked.legId}/gone`)
      .set(as(ground.cast.requestor))
      .send({ carrierCode: 'BLUEDART', awbNumber: '1', dispatchedOn: noon(-1) })
    expect(refused.status).toBe(403)
  }, 120_000)
})

describe('papers sent from Outlook, and the collection day', () => {
  it('records the pickup request and the docket as sent, and the dispatch still goes the usual way', async () => {
    const booked = await book('approved', 'TJ-OUTSIDE')
    await http.post(`/api/legs/${booked.legId}/pickup-request/outside`).set(as(ground.cast.salesAdmin)).send({ sentOn: noon(-2) }).expect(201)
    const early = await http.post(`/api/legs/${booked.legId}/docket/outside`).set(as(ground.cast.salesAdmin)).send({})
    expect(early.body.code).toBe('NOT_BOOKED')
    await http
      .post(`/api/legs/${booked.legId}/pickup`)
      .set(as(ground.cast.salesAdmin))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-OUT-1', pickupDate: noon(1) })
      .expect(201)
    // A minute ago, not noon today: noon is still ahead of the clock for half of every day.
    const justNow = new Date(Date.now() - 60_000).toISOString()
    await http.post(`/api/legs/${booked.legId}/docket/outside`).set(as(ground.cast.salesAdmin)).send({ sentOn: justNow }).expect(201)
    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg).toMatchObject({ pickupRequestOutside: true, docketSentOutside: true })
    expect(leg.pickupDate?.toISOString().slice(0, 10)).toBe(day(1))
    const listed = await http.get(`/api/legs/${booked.legId}`).set(as(ground.cast.salesAdmin)).expect(200)
    expect(listed.body.leg.pickupDate.slice(0, 10)).toBe(day(1))
  }, 120_000)
})

describe('the requester’s two sheets', () => {
  it('takes the installation with the arrival, which starts the demo clock', async () => {
    const booked = await book('dispatched', 'TJ-ARRIVE')
    await http
      .post(`/api/legs/${booked.legId}/deliver`)
      .set(as(booked.owner))
      .send({ at: noon(-2), installedOn: noon(-1) })
      .expect(201)
    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg.status).toBe('INSTALLED')
    expect(leg.deliveredAt?.toISOString().slice(0, 10)).toBe(day(-2))
    expect(leg.installedAt?.toISOString().slice(0, 10)).toBe(day(-1))
    expect(leg.legDueDate).not.toBeNull()
  }, 120_000)

  it('refuses an installation before the arrival', async () => {
    const booked = await book('dispatched', 'TJ-ARRIVE-ORDER')
    const refused = await http
      .post(`/api/legs/${booked.legId}/deliver`)
      .set(as(booked.owner))
      .send({ at: noon(-1), installedOn: noon(-3) })
    expect(refused.body.code).toBe('DATE_BEFORE_PREDECESSOR')
    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg.status).toBe('DISPATCHED')
  }, 120_000)

  it('finishes a demo on the day it finished', async () => {
    const booked = await book('installed', 'TJ-FINISH')
    await http
      .post(`/api/legs/${booked.legId}/release`)
      .set(as(booked.owner))
      .send({ finishedOn: noon(-1), note: 'Back to Chennai.' })
      .expect(201)
    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg.status).toBe('RELEASED')
    expect(leg.releasedAt?.toISOString().slice(0, 10)).toBe(day(-1))
  }, 120_000)
})

describe('the reminder schedule', () => {
  it('sends the due-back milestone once, and the case says it went', async () => {
    const booked = await book('installed', 'TJ-REMIND')
    await prisma.movementLeg.update({ where: { id: booked.legId }, data: { legDueDate: new Date(noon(5)) } })
    const first = await http.post('/api/admin/jobs/reminders/run').set(as(ground.cast.salesAdmin)).expect(201)
    expect(first.body.job).toBe('reminders')
    await http.post('/api/admin/jobs/reminders/run').set(as(ground.cast.salesAdmin)).expect(201)
    const caseId = booked.caseId ?? ''
    expect(await prisma.notificationLog.count({ where: { entityId: caseId, ruleCode: 'REMINDER_DUE_BACK_7' } })).toBe(1)
    const detail = await http.get(`/api/cases/${caseId}`).set(as(ground.cast.salesAdmin)).expect(200)
    expect(detail.body.told.map((one: { rule: string }) => one.rule)).toContain('DUE_BACK_7')
  }, 120_000)
})
