/**
 * Rolling a movement back, against real movements.
 *
 * `src/domain/rollback.spec.ts` holds the judgement; this holds the writing —
 * that the columns actually go, the instrument stands where the stage says,
 * the promise goes with the stage that made it, a challan crossed is burnt and
 * a new one drawn, and the trail records what was taken away.
 *
 * Its own bookings, walked through the real API by the scenario walker, so the
 * shared scenario world is left exactly as it was: going back past an approval
 * burns a challan number, and nothing could put that back afterwards.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'
import { twistAfter, walkTheMatrix, walkTo, type Booking, type Stop } from '../prisma/scenarios/journey'
import { attach, recordEwayBill } from '../prisma/scenarios/driver'
import { findGround, findMatrixCast, type Ground } from '../prisma/scenarios/cast'
import type { Unit } from '../prisma/scenarios/catalogue'

/** Sales Admin and only that — the desk, which may roll back now. */
const DESK = 'gogan.boylan@example.com'
const REQUESTOR = 'arjun.pike@example.com'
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

/**
 * A unit nothing has a claim on, not merely one standing free.
 *
 * A booking under review holds a claim that leaves the unit AVAILABLE, and
 * approving another booking for that unit strikes the claim — which is how
 * the first run of this spec took S23's instrument off its line and emptied
 * the reviewer's queue in the browser suite. Taken from the far end of the
 * list, away from where the scenario seed starts.
 */
async function unclaimedUnit(): Promise<Unit> {
  const row = await prisma.demoAsset.findFirst({
    where: {
      isActive: true,
      serialNumber: { not: null },
      product: { hsnCode: { not: null }, gstRate: { not: null } },
      status: { status: 'AVAILABLE', OR: [{ currentLocationId: ground.home.id }, { currentLocationId: null }] },
      reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } } },
    },
    orderBy: { serialNumber: 'desc' },
    select: { id: true, productId: true, serialNumber: true, description1: true },
  })
  if (!row?.productId) throw new Error('No unclaimed unit left to book. Reset the test database.')
  return { assetId: row.id, productId: row.productId, serialNumber: row.serialNumber ?? '', description: row.description1 ?? 'instrument' }
}

/** A fresh booking walked to a stop, on a unit nobody has a claim on. */
async function book(stop: Stop, name: string): Promise<Booking> {
  const unit = await unclaimedUnit()
  return walkTo(
    { http, ground, startedDaysAgo: 40 },
    { scenario: name, stop, requestId: '', requestRef: '', unit, owner: ground.cast.requestor },
  )
}

const rollBack = (legId: string, to: string, who = DESK, reason = 'Recorded against the wrong unit') =>
  http.post(`/api/legs/${legId}/rollback`).set(as(who)).send({ to, reason })

async function custodyOf(legId: string): Promise<string> {
  const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: legId }, select: { demoCase: { select: { assetId: true } } } })
  return (await prisma.assetStatus.findFirstOrThrow({ where: { assetId: leg.demoCase.assetId } })).status
}

describe('who may roll a movement back', () => {
  let booked: Booking
  beforeAll(async () => {
    booked = await book('docketSent', 'RB-WHO')
  }, 60_000)

  it('is the desk or IT, never the requestor, and always with a reason', async () => {
    await rollBack(booked.legId!, 'approved', REQUESTOR).expect(403)
    await http.get(`/api/legs/${booked.legId}/rollback`).set(as(REQUESTOR)).expect(403)
    await rollBack(booked.legId!, 'approved', DESK, 'oops').expect(400)

    const plan = await http.get(`/api/legs/${booked.legId}/rollback`).set(as(DESK)).expect(200)
    expect(plan.body.targets.map((one: { key: string }) => one.key)).toEqual(['requested', 'approved'])
    expect(plan.body.targets[1].loses.length).toBeGreaterThan(0)
  })
})

describe('back to the approval, and past it', () => {
  let booked: Booking
  beforeAll(async () => {
    booked = await book('docketSent', 'RB-APPROVAL')
  }, 60_000)

  it('takes the booking off and keeps the docket on record', async () => {
    const done = await rollBack(booked.legId!, 'approved').expect(201)
    expect(done.body).toMatchObject({ to: 'approved', status: 'CHALLAN_GENERATED' })

    const leg = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(leg).toMatchObject({ status: 'CHALLAN_GENERATED', carrierToken: null, awbNumber: null, docketSentAt: null })
    expect(await prisma.docketSend.count({ where: { movementLegId: booked.legId } })).toBe(1)
    expect(await custodyOf(booked.legId!)).toBe('COMMITTED')

    const trail = await prisma.auditEvent.findMany({ where: { entityId: booked.legId, action: 'ROLLED_BACK' } })
    expect(trail.map((one) => one.fieldName)).toEqual(expect.arrayContaining(['status', 'carrierToken', 'docketSentAt']))
    expect(await prisma.legEvent.count({ where: { movementLegId: booked.legId, eventType: 'ROLLED_BACK' } })).toBe(1)
  })

  it('burns the challan past the approval, sends the booking back, and draws a new one when it is approved again', async () => {
    const before = await prisma.demoRequest.findUniqueOrThrow({ where: { id: booked.requestId } })
    await rollBack(booked.legId!, 'requested').expect(201)

    const cancelled = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(cancelled.status).toBe('CANCELLED')
    const burnt = await prisma.numberAllocation.findFirstOrThrow({ where: { movementLegId: booked.legId } })
    expect(burnt.status).toBe('CANCELLED')

    const reopened = await prisma.demoRequest.findUniqueOrThrow({ where: { id: booked.requestId } })
    expect(reopened.status).toBe('PENDING_APPROVAL')
    expect(reopened.currentRound).toBe(before.currentRound + 1)
    expect(await prisma.reservation.count({ where: { demoRequestId: booked.requestId, status: 'ACTIVE' } })).toBe(1)
    expect(await custodyOf(booked.legId!)).toBe('RESERVED')

    const task = await prisma.approvalTask.findFirstOrThrow({
      where: { demoRequestId: booked.requestId, round: reopened.currentRound, level: 'APPROVE', status: 'PENDING' },
    })
    const approved = await http
      .post(`/api/approvals/${task.id}/decide`)
      .set(as(ground.cast.approver))
      .send({ decision: 'APPROVE' })
      .expect(201)

    // A new movement, second in the sequence, shipping from Chennai under a new number.
    const fresh = await prisma.movementLeg.findUniqueOrThrow({ where: { id: approved.body.legId } })
    expect(fresh.legSequence).toBe(cancelled.legSequence + 1)
    expect(fresh.shipFromLocationId).toBe(ground.home.id)
    expect(fresh.challanNumber).not.toBe(cancelled.challanNumber)
    expect(await custodyOf(fresh.id)).toBe('COMMITTED')
  })
})

describe('the end of a demo, taken back', () => {
  let booked: Booking
  beforeAll(async () => {
    booked = await book('released', 'RB-DEMO')
  }, 60_000)

  it('undoes the release alone, then the installation and its promise', async () => {
    const promised = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(promised.legDueDate).not.toBeNull()

    await rollBack(booked.legId!, 'installed').expect(201)
    const running = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(running).toMatchObject({ status: 'INSTALLED', releasedAt: null })
    expect(running.legDueDate?.toISOString()).toBe(promised.legDueDate?.toISOString())

    await rollBack(booked.legId!, 'delivered').expect(201)
    const arrived = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(arrived).toMatchObject({ status: 'DELIVERED', installedAt: null, legDueDate: null })
    const request = await prisma.demoRequest.findUniqueOrThrow({ where: { id: booked.requestId } })
    expect(request.returnByDate).toBeNull()
    expect(await custodyOf(booked.legId!)).toBe('AT_DESTINATION')
  })

  it('never goes back past the dispatch that started the 180-day clock', async () => {
    const refused = await rollBack(booked.legId!, 'pickup').expect(409)
    expect(refused.body.code).toBe('CANNOT_ROLL_BACK')
    expect(refused.body.message).toBe('The 180-day clock started when this left Chennai, and it never restarts.')
  })
})

describe('a return, cancelled by going back past its challan', () => {
  let booked: Booking
  beforeAll(async () => {
    booked = await book('returnBooked', 'RB-RETURN')
  }, 60_000)

  it('burns the return challan and hands the instrument back to its holder', async () => {
    const plan = await http.get(`/api/legs/${booked.returnLegId}/rollback`).set(as(DESK)).expect(200)
    expect(plan.body.targets.map((one: { key: string }) => one.key)).toEqual(['released', 'challan'])

    await rollBack(booked.returnLegId!, 'released').expect(201)
    const home = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.returnLegId } })
    expect(home.status).toBe('CANCELLED')
    const burnt = await prisma.numberAllocation.findFirstOrThrow({ where: { movementLegId: booked.returnLegId } })
    expect(burnt.status).toBe('CANCELLED')

    const forward = await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })
    expect(forward.status).toBe('RELEASED')
    // Raising the return is what fulfilled the booking, and that has been undone.
    const request = await prisma.demoRequest.findUniqueOrThrow({ where: { id: booked.requestId } })
    expect(request).toMatchObject({ status: 'APPROVED', fulfilledAt: null })
    expect(await custodyOf(booked.legId!)).toBe('AT_DESTINATION')
  })
})

/*
 * Routed by the business's matrix, the booking goes back as a new round: its
 * review and desk steps skipped with the reason, and the manager's step
 * waiting on the same people. The manager approving it again is allowed —
 * nobody decided a step of the new round before them.
 */
describe('past the approval of a booking the matrix routed', () => {
  it('opens a new round at the manager, and the manager draws a new challan', async () => {
    const matrix = await findMatrixCast(prisma as never)
    const owner = await prisma.appUser.findUniqueOrThrow({ where: { email: matrix.requester }, select: { id: true } })
    const unit = await unclaimedUnit()
    const walk = { http, ground, startedDaysAgo: 10 }
    const booked = await walkTheMatrix(
      walk,
      { scenario: 'RB-MATRIX', stop: 'submitted', requestId: '', requestRef: '', unit, owner: matrix.requester },
      { raisedBy: matrix.requester, reviewer: matrix.reviewer, it: matrix.it, ownerId: owner.id },
      'deskAgain',
    )

    const detail = await http.get(`/api/requests/${booked.requestId}`).set(as(matrix.desk)).expect(200)
    const passed = await http
      .post(`/api/requests/${booked.requestId}/review`)
      .set(as(matrix.desk))
      .send({ decision: 'PASS', validatedDocumentIds: detail.body.attachments.map((one: { id: string }) => one.id) })
      .expect(201)
    const approved = await http
      .post(`/api/approvals/${passed.body.taskId}/decide`)
      .set(as(matrix.manager))
      .send({ decision: 'APPROVE' })
      .expect(201)

    await rollBack(approved.body.legId, 'requested').expect(201)

    const request = await prisma.demoRequest.findUniqueOrThrow({ where: { id: booked.requestId } })
    expect(request).toMatchObject({ status: 'PENDING_APPROVAL', routingMode: 'MATRIX' })
    const round = await prisma.approvalTask.findMany({
      where: { demoRequestId: booked.requestId, round: request.currentRound },
      orderBy: { sequence: 'asc' },
    })
    expect(round.map((one) => `${one.level}:${one.status}`)).toEqual(['REVIEW:SKIPPED', 'DESK:SKIPPED', 'APPROVE:PENDING'])
    expect(round[0]!.skipReason).toContain('Rolled back to the approval')

    const again = await http
      .post(`/api/approvals/${round[2]!.id}/decide`)
      .set(as(matrix.manager))
      .send({ decision: 'APPROVE' })
      .expect(201)
    expect(again.body.challanNumber).toBeTruthy()
    expect(again.body.legId).not.toBe(approved.body.legId)
  }, 60_000)
})

/*
 * Back before a dispatch that was not the first: a return, or an onward move.
 * The box stands with its holder again, as it did before it left, so its units'
 * custody names the movement this one took over from -- as it did then. It kept
 * naming this one, and Where things are drew a unit standing at a customer
 * under this movement's other end: Chennai for a return, the next customer for
 * an onward move. Crossing an onward move's approval wrote no custody at all,
 * and left the unit on the road for good.
 */

/** A unit's custody row: where it stands, and on which case and movement. */
const standingOf = (assetId: string) =>
  prisma.assetStatus.findUniqueOrThrow({
    where: { assetId },
    select: { status: true, currentCaseId: true, currentLegId: true },
  })

/** Where things are, for one unit: the movement it is drawn under at a customer, or null where it is drawn at none. */
async function drawnAt(assetId: string) {
  const map = await http.get('/api/admin/whereabouts').set(as(DESK)).expect(200)
  const item = (map.body.states as { items: { assetId: string; place: string; legSequence: number; legDirection: string }[] }[])
    .flatMap((state) => state.items)
    .find((one) => one.assetId === assetId)
  return item ? { place: item.place, legSequence: item.legSequence, legDirection: item.legDirection } : null
}

/** A released booking sent on to the next customer and dispatched there: the onward movement. */
async function sentOnward(booked: Booking, name: string): Promise<string> {
  await twistAfter({ http, ground, startedDaysAgo: 40 }, { ...booked, twist: 'onward' })
  const onward = await prisma.movementLeg.findFirstOrThrow({
    where: { demoCaseId: booked.caseId, direction: 'FORWARD', legSequence: { gt: 1 } },
    orderBy: { legSequence: 'desc' },
    select: { id: true },
  })
  await http
    .post(`/api/legs/${onward.id}/pickup`)
    .set(as(DESK))
    .send({ carrierCode: 'BLUEDART', carrierToken: `BD-${name}` })
    .expect(201)
  const eway = await recordEwayBill(http, onward.id, DESK, '381005200001')
  const slip = await attach(http, `/api/legs/${onward.id}/attachments`, DESK, 'WAYBILL_SLIP', 'bluedart-waybill.pdf')
  await http.post(`/api/legs/${onward.id}/docket`).set(as(DESK)).send({ attachmentIds: [slip.id, eway.id] }).expect(201)
  await http.post(`/api/legs/${onward.id}/dispatch`).set(as(DESK)).send({}).expect(201)
  return onward.id
}

describe('a return rolled back from the road', () => {
  it('goes back to its booking with the unit at the customer, on the movement that took it there', async () => {
    const booked = await book('returnDispatched', 'RB-ROAD-PICKUP')
    expect(await standingOf(booked.unit.assetId)).toMatchObject({ status: 'IN_TRANSIT_IN', currentLegId: booked.returnLegId })

    await rollBack(booked.returnLegId!, 'pickup', DESK, 'The carrier did not come after all').expect(201)
    expect(await standingOf(booked.unit.assetId)).toEqual({
      status: 'AT_DESTINATION',
      currentCaseId: booked.caseId,
      currentLegId: booked.legId,
    })
    expect(await drawnAt(booked.unit.assetId)).toEqual({ place: ground.customerName, legSequence: 1, legDirection: 'FORWARD' })
  }, 120_000)

  it('is cancelled with the unit handed back to its holder', async () => {
    const booked = await book('returnDispatched', 'RB-ROAD-RELEASED')
    await rollBack(booked.returnLegId!, 'released', DESK, 'Booked home by mistake').expect(201)

    expect((await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.returnLegId } })).status).toBe('CANCELLED')
    expect((await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })).status).toBe('RELEASED')
    expect(await standingOf(booked.unit.assetId)).toEqual({
      status: 'AT_DESTINATION',
      currentCaseId: booked.caseId,
      currentLegId: booked.legId,
    })
    expect(await drawnAt(booked.unit.assetId)).toEqual({ place: ground.customerName, legSequence: 1, legDirection: 'FORWARD' })
  }, 120_000)
})

describe('an onward move rolled back from the road', () => {
  it('goes back to its booking with the unit at the last customer, on the movement that took it there', async () => {
    const booked = await book('released', 'RB-ONWARD-PICKUP')
    const onwardLegId = await sentOnward(booked, 'RB-ONWARD-PICKUP')
    expect(await standingOf(booked.unit.assetId)).toMatchObject({ status: 'IN_TRANSIT_OUT', currentLegId: onwardLegId })

    await rollBack(onwardLegId, 'pickup', DESK, 'The truck turned back').expect(201)
    expect(await standingOf(booked.unit.assetId)).toEqual({
      status: 'AT_DESTINATION',
      currentCaseId: booked.caseId,
      currentLegId: booked.legId,
    })
    expect(await drawnAt(booked.unit.assetId)).toEqual({ place: ground.customerName, legSequence: 1, legDirection: 'FORWARD' })
  }, 180_000)

  it('goes back past its approval with the unit at the last customer, and the 180 days untouched', async () => {
    const booked = await book('released', 'RB-ONWARD-BACK')
    const onwardLegId = await sentOnward(booked, 'RB-ONWARD-BACK')
    const clockOf = () =>
      prisma.demoCase.findUniqueOrThrow({
        where: { id: booked.caseId },
        select: { firstDispatchedAt: true, statutoryDueDate: true },
      })
    const clock = await clockOf()

    await rollBack(onwardLegId, 'released', DESK, 'Sent to the wrong customer').expect(201)
    expect((await prisma.movementLeg.findUniqueOrThrow({ where: { id: onwardLegId } })).status).toBe('CANCELLED')
    expect((await prisma.movementLeg.findUniqueOrThrow({ where: { id: booked.legId } })).status).toBe('RELEASED')
    expect(await standingOf(booked.unit.assetId)).toEqual({
      status: 'AT_DESTINATION',
      currentCaseId: booked.caseId,
      currentLegId: booked.legId,
    })
    expect(await drawnAt(booked.unit.assetId)).toEqual({ place: ground.customerName, legSequence: 1, legDirection: 'FORWARD' })
    expect(await clockOf()).toEqual(clock)
  }, 180_000)
})
