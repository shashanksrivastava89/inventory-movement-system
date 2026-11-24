/**
 * More time on an overrun demo, asked for and decided through the real API.
 *
 * Jairaj Ware is on the approval matrix, and its last column names Manus
 * Kumar to decide his extensions. His demo is walked out through the same
 * calls the screens make, dated so that it was installed a hundred days ago
 * against a ninety-day allowance — overrun, with the statutory wall still
 * seventy-odd days off. Then everything the business asked for is knocked on:
 * nothing until the allowance is crossed, only the named person decides, days
 * rather than a date, never past the auto-return, one at a time, and an ask
 * nobody decided is chased rather than granted.
 *
 * Files run one at a time, so the switch is turned on for this file and off
 * again after it, through the same door IT uses.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { findGround, type Ground } from '../prisma/scenarios/cast'
import { walkTo, type Booking } from '../prisma/scenarios/journey'
import type { Unit } from '../prisma/scenarios/catalogue'
import { forgetMessagesAbout, prisma, removeCaseCompletely } from './fixtures'

const IT = 'shashank_srivastava@example.com'
const DESK = 'gogan.boylan@example.com'
const JAIRAJ = 'jairaj_ware@example.com'
const MANUS = 'manus_ware@example.com'
const MANAGER = 'feargal_butala@example.com'
const STRANGER = 'arjun.pike@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })
const DAY = 86_400_000

let app: INestApplication
let http: ReturnType<typeof request>
let ground: Ground
const ids: Record<string, string> = {}
const walked: Booking[] = []
const extensionIds: string[] = []

async function flag(value: 'true' | 'false') {
  await http.post('/api/admin/settings').set(as(IT)).send({ key: 'APPROVAL_CHAIN', value }).expect(201)
}

/** A free, rated unit that nothing has claimed, in the shape the walk wants. */
async function unit(): Promise<Unit> {
  const asset = await prisma.demoAsset.findFirst({
    where: {
      isActive: true,
      serialNumber: { not: null },
      product: { hsnCode: { not: null }, gstRate: { not: null } },
      status: { status: 'AVAILABLE' },
      reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE'] } } },
      id: { notIn: walked.map((one) => one.unit.assetId) },
    },
    orderBy: { serialNumber: 'desc' },
    select: { id: true, productId: true, serialNumber: true, description1: true },
  })
  if (!asset?.productId || !asset.serialNumber) throw new Error('No bookable instrument. Run the seed first.')
  return { assetId: asset.id, productId: asset.productId, serialNumber: asset.serialNumber, description: asset.description1 }
}

/**
 * Jairaj's demo, in use at the customer: dispatched 106 days ago, installed
 * 102 days ago. Walked with the switch off, so the booking takes the road it
 * always has; the extension is what this file is about.
 */
async function overrunDemo(name: string): Promise<Booking> {
  const booking: Booking = { scenario: name, stop: 'inUse', requestId: '', requestRef: '', unit: await unit(), owner: JAIRAJ }
  await walkTo({ http, ground, startedDaysAgo: 110 }, booking)
  walked.push(booking)
  return booking
}

const legOf = async (booking: Booking) =>
  (await http.get(`/api/legs/${booking.legId}`).set(as(JAIRAJ)).expect(200)).body as {
    case: { plannedReturnDate: string | null; extendedTo: string | null }
    leg: {
      status: string
      legDueDate: string | null
      installedAt: string
      extension: { may: boolean; why?: string; runsTo?: string; latest?: string } | null
      extensions: { id: string; status: string; days: number; waitingOn: string | null }[]
    }
  }

const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10)

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
  ground = await findGround(prisma)
  for (const email of [JAIRAJ, MANUS, MANAGER]) {
    ids[email] = (await prisma.appUser.findUniqueOrThrow({ where: { email } })).id
  }
  await flag('false')
}, 120_000)

afterAll(async () => {
  await flag('false')
  await forgetMessagesAbout(extensionIds)
  for (const booking of walked) {
    if (booking.caseId) await removeCaseCompletely(booking.caseId, booking.requestId)
  }
  await app.close()
}, 60_000)

describe('more time on an overrun demo', () => {
  let demo: Booking

  beforeAll(async () => {
    demo = await overrunDemo('EXT-A')
  }, 120_000)

  it('is not offered, and not taken, while the matrix is switched off', async () => {
    const { leg } = await legOf(demo)
    expect(leg.extension).toBeNull()
    const refused = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(JAIRAJ))
      .send({ askedTo: inDays(20), reason: 'The customer wants a second month' })
      .expect(409)
    expect(refused.body.code).toBe('EXTENSION_NOT_OPEN')
  })

  it('is offered once the allowance is crossed, with the latest day it may run to', async () => {
    await flag('true')
    const { leg } = await legOf(demo)
    expect(leg.extension).toMatchObject({ may: true })
    // Ninety days from an installation 102 days ago: it ran out twelve days ago.
    const runsTo = new Date(leg.extension!.runsTo!)
    expect(Math.round((Date.now() - runsTo.getTime()) / DAY)).toBeGreaterThanOrEqual(11)
    // The auto-return comes ten days before the 180-day wall, and nothing may run past it.
    // Counted in days, not instants: the wall carries the dispatch's time of day.
    const latest = new Date(leg.extension!.latest!)
    const statutory = await prisma.demoCase.findUniqueOrThrow({ where: { id: demo.caseId }, select: { statutoryDueDate: true } })
    const wallDay = new Date(statutory.statutoryDueDate!.toISOString().slice(0, 10)).getTime()
    expect((wallDay - latest.getTime()) / DAY).toBe(10)
  })

  it('is asked for by the person the demo is for or the desk, and nobody else', async () => {
    const stranger = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(STRANGER))
      .send({ askedTo: inDays(20), reason: 'Not mine to ask' })
    expect(stranger.status).toBe(403)
  })

  it('refuses a date in the past, and one past the auto-return, and an ask with no reason', async () => {
    const past = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(JAIRAJ))
      .send({ askedTo: inDays(-2), reason: 'Backwards' })
      .expect(409)
    expect(past.body.code).toBe('EXTENSION_DATE_REFUSED')

    const tooFar = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(JAIRAJ))
      .send({ askedTo: inDays(120), reason: 'Four more months' })
      .expect(409)
    expect(tooFar.body.code).toBe('EXTENSION_DATE_REFUSED')
    expect(tooFar.body.message).toContain('DIMS raises the return itself')

    const silent = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(JAIRAJ))
      .send({ askedTo: inDays(20), reason: '   ' })
    expect(silent.body.code).toBe('REQUIRED')
  })

  let extensionId: string

  it('goes to the person the matrix names, as days on top of the allowance, one at a time', async () => {
    const asked = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(JAIRAJ))
      .send({ askedTo: inDays(30), reason: 'The customer is running a second batch of samples' })
      .expect(201)
    extensionId = asked.body.id
    extensionIds.push(extensionId)
    expect(asked.body).toMatchObject({ status: 'PENDING', waitingOn: 'Manus Ware', yours: false })
    // Twelve days overrun plus thirty from today: the gap from the day it ran to, not from today.
    expect(asked.body.days).toBeGreaterThanOrEqual(41)

    const candidates = await prisma.demoExtensionCandidate.findMany({ where: { demoExtensionId: extensionId } })
    expect(candidates.map((one) => one.userId)).toEqual([ids[MANUS]])

    const again = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(JAIRAJ))
      .send({ askedTo: inDays(25), reason: 'Asking twice' })
      .expect(409)
    expect(again.body.message).toContain('already waiting')

    const { leg } = await legOf(demo)
    expect(leg.extension).toMatchObject({ may: false })
    expect(leg.extensions[0]).toMatchObject({ id: extensionId, status: 'PENDING', waitingOn: 'Manus Ware' })
  })

  it('tells the person who decides, and only them', async () => {
    const told = await prisma.outboxMessage.findMany({ where: { payload: { path: ['kind'], equals: 'EXTENSION_REQUESTED' } } })
    const mine = told.filter((row) => (row.payload as { entityId?: string }).entityId === extensionId)
    expect(mine.length).toBeGreaterThan(0)
    for (const row of mine) expect((row.payload as { userIds: string[] }).userIds).toEqual([ids[MANUS]])

    const queue = await http.get('/api/extensions').set(as(MANUS)).expect(200)
    expect(queue.body.map((row: { id: string }) => row.id)).toContain(extensionId)
    const notHis = await http.get('/api/extensions').set(as(MANAGER)).expect(200)
    expect(notHis.body.map((row: { id: string }) => row.id)).not.toContain(extensionId)
  })

  it('is decided by the person it names, and a refusal says why', async () => {
    const manager = await http
      .post(`/api/extensions/${extensionId}/decide`)
      .set(as(MANAGER))
      .send({ decision: 'GRANT' })
      .expect(403)
    expect(manager.body.message).toContain('Manus Ware')

    const silent = await http
      .post(`/api/extensions/${extensionId}/decide`)
      .set(as(MANUS))
      .send({ decision: 'REFUSE' })
    expect(silent.body.code).toBe('REQUIRED')
  })

  it('adds the days to the allowance, restates both promises, and puts an overdue demo back to due soon', async () => {
    // The hourly job marks it overdue, as it would have twelve days ago.
    await http.post('/api/admin/jobs/leg-ageing/run').set(as(IT)).expect(201)
    const before = await prisma.movementLeg.findUniqueOrThrow({ where: { id: demo.legId } })
    expect(before.status).toBe('OVERDUE')
    const days = (await prisma.demoExtension.findUniqueOrThrow({ where: { id: extensionId } })).days

    const granted = await http
      .post(`/api/extensions/${extensionId}/decide`)
      .set(as(MANUS))
      .send({ decision: 'GRANT', note: 'Fine — but it comes back after that.' })
      .expect(201)
    expect(granted.body).toMatchObject({ status: 'GRANTED', decidedBy: 'Manus Ware' })

    const after = await prisma.movementLeg.findUniqueOrThrow({ where: { id: demo.legId } })
    expect(after.status).toBe('DUE_SOON')
    expect(after.legMaxDurationDays).toBe((before.legMaxDurationDays ?? 0) + days)
    expect(after.legDueDate!.getTime() - before.legDueDate!.getTime()).toBe(days * DAY)

    // The requestor's own date moved with it — through the one writer, capped by the wall less its buffer.
    const booking = await prisma.demoRequest.findUniqueOrThrow({ where: { id: demo.requestId }, select: { returnByDate: true } })
    expect(booking.returnByDate!.getTime()).toBe(after.legDueDate!.getTime())

    const event = await prisma.legEvent.findFirst({ where: { movementLegId: demo.legId, eventType: 'EXTEND_ALLOWANCE' } })
    expect(event).toMatchObject({ fromStatus: 'OVERDUE', toStatus: 'DUE_SOON' })

    // The 180 days are not the extension's to move.
    const theCase = await prisma.demoCase.findUniqueOrThrow({ where: { id: demo.caseId } })
    expect(theCase.firstDispatchedAt!.getTime()).toBeLessThan(Date.now() - 100 * DAY)
  })

  it('stops the booking’s own date from binding, so the case is not read as past its promise', async () => {
    const { case: theCase, leg } = await legOf(demo)
    expect(theCase.plannedReturnDate).toBeNull()
    expect(theCase.extendedTo).toBe(leg.legDueDate)
  })

  it('cannot be decided twice, and a rollback does not undo it', async () => {
    const twice = await http
      .post(`/api/extensions/${extensionId}/decide`)
      .set(as(MANUS))
      .send({ decision: 'REFUSE', note: 'Changed my mind' })
      .expect(409)
    expect(twice.body.code).toBe('EXTENSION_NOT_WAITING')
    expect(twice.body.message).toContain('granted by Manus Ware')

    // The decision is not a stage: rolling the movement back leaves the days granted.
    const plan = await http.get(`/api/legs/${demo.legId}/rollback`).set(as(IT)).expect(200)
    expect(plan.body.targets.map((one: { key: string }) => one.key)).not.toContain('extension')
    const extended = await prisma.movementLeg.findUniqueOrThrow({ where: { id: demo.legId } })
    expect(extended.legMaxDurationDays).toBeGreaterThan(0)
  })

  it('tells the person it is for, and waits until the new allowance nears its end before it can be asked again', async () => {
    const told = await prisma.outboxMessage.findMany({ where: { payload: { path: ['kind'], equals: 'EXTENSION_DECIDED' } } })
    const mine = told.filter((row) => (row.payload as { entityId?: string }).entityId === demo.legId)
    expect(mine.length).toBeGreaterThan(0)
    expect((mine[0]!.payload as { userIds: string[] }).userIds).toEqual([ids[JAIRAJ]])

    const { leg } = await legOf(demo)
    expect(leg.extension).toMatchObject({ may: false })
    // More time may be asked for from fifteen days before the allowance ends (28-Sep-2026).
    expect(leg.extension!.why).toContain('from 15 days before the allowance ends')
  })
})

describe('an extension overtaken', () => {
  let demo: Booking

  beforeAll(async () => {
    await flag('false')
    demo = await overrunDemo('EXT-B')
    await flag('true')
  }, 120_000)

  const ask = async (reason: string): Promise<string> => {
    const asked = await http
      .post(`/api/legs/${demo.legId}/extensions`)
      .set(as(DESK))
      .send({ askedTo: inDays(14), reason })
      .expect(201)
    extensionIds.push(asked.body.id)
    return asked.body.id
  }

  it('is taken back by whoever asked', async () => {
    const id = await ask('The desk asking on Jairaj’s behalf')
    const back = await http.post(`/api/extensions/${id}/withdraw`).set(as(DESK)).expect(201)
    expect(back.body.status).toBe('WITHDRAWN')
  })

  it('is chased once nobody has decided it, and never granted by default', async () => {
    const id = await ask('Waiting on the customer’s board')
    await prisma.demoExtension.update({ where: { id }, data: { dueAt: new Date(Date.now() - 3 * DAY) } })
    await http.post('/api/admin/jobs/chase-extensions/run').set(as(IT)).expect(201)
    const chased = await prisma.outboxMessage.findMany({ where: { payload: { path: ['kind'], equals: 'EXTENSION_OVERDUE' } } })
    expect(chased.some((row) => (row.payload as { entityId?: string }).entityId === id)).toBe(true)
    const still = await prisma.demoExtension.findUniqueOrThrow({ where: { id } })
    expect(still.status).toBe('PENDING')
  })

  it('is withdrawn when the demo ends, and the person it was waiting on is told', async () => {
    const waiting = await prisma.demoExtension.findFirstOrThrow({ where: { movementLegId: demo.legId, status: 'PENDING' } })
    await http.post(`/api/legs/${demo.legId}/release`).set(as(JAIRAJ)).send({ note: 'Done early after all' }).expect(201)
    const after = await prisma.demoExtension.findUniqueOrThrow({ where: { id: waiting.id } })
    expect(after).toMatchObject({ status: 'WITHDRAWN', decisionNote: 'The demo was marked finished.' })
    const told = await prisma.outboxMessage.findMany({ where: { payload: { path: ['kind'], equals: 'EXTENSION_WITHDRAWN' } } })
    const mine = told.filter((row) => (row.payload as { entityId?: string }).entityId === waiting.id)
    expect((mine[0]!.payload as { userIds: string[] }).userIds).toEqual([ids[MANUS]])
  })
})
