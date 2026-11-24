/**
 * The approval matrix's chain, walked through the real API with the switch on.
 *
 * Jairaj Ware is a sales rep on the matrix: his requests are cross-checked by
 * Beauden Ganga Kerlin, checked at the desk, and approved by Feargal Butala.
 * Every rule the business asked for is knocked on here with him: the review
 * first, the desk skipped when Jorja raised it and nothing changed, the desk
 * brought back when the reviewer changed it, a send-back ending the round and
 * holding the units, and a request sent before the switch keeping its route.
 *
 * Files run one at a time, so the switch is turned on for this file and off
 * again after it, through the same door IT uses.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const IT = 'shashank_srivastava@example.com'
const JORJA = 'jorja_dornan@example.com'
const RANI = 'gogan.boylan@example.com'
const JAIRAJ = 'jairaj_ware@example.com'
const REVIEWER = 'beauden_ganga_kerlin@example.com'
const MANAGER = 'feargal_butala@example.com'
const OFF_THE_MATRIX = 'arjun.pike@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
const ids: Record<string, string> = {}

async function flag(value: 'true' | 'false') {
  await http.post('/api/admin/settings').set(as(IT)).send({ key: 'APPROVAL_CHAIN', value }).expect(201)
}

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
  for (const email of [JAIRAJ, REVIEWER, MANAGER, JORJA]) {
    ids[email] = (await prisma.appUser.findUniqueOrThrow({ where: { email } })).id
  }
  await flag('true')
}, 60_000)

afterAll(async () => {
  await flag('false')
  await app.close()
})

/** A draft for Jairaj — raised by him, or by somebody on his behalf — with every paper it needs. */
async function raise(by: string, remarks: string, forUser = JAIRAJ): Promise<string> {
  const asset = await prisma.demoAsset.findFirst({
    where: {
      isActive: true,
      serialNumber: { not: null },
      product: { hsnCode: { not: null }, gstRate: { not: null } },
      status: { status: 'AVAILABLE' },
      reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE'] } } },
    },
    select: { id: true, productId: true },
  })
  if (!asset?.productId) throw new Error('No bookable instrument. Run the seed first.')
  const customer = await prisma.customer.findFirst({ where: { gstin: { not: null } }, select: { id: true } })
  const shipTo = await http
    .post('/api/customers/ship-to')
    .set(as(by))
    .send({
      customerId: customer?.id,
      partyType: 'Customer',
      name: 'Approval chain customer',
      addressLines: 'Nielsen Nagar',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110029',
      gstin: '07ZZUCZ9158Z1Z7',
    })
    .expect(201)
  const owner = await prisma.appUser.findUniqueOrThrow({ where: { email: forUser } })
  const created = await http
    .post('/api/requests')
    .set(as(by))
    .send({
      ...(by !== forUser ? { requestorUserId: owner.id } : {}),
      categoryCode: 'A',
      division: 'LSG',
      requestingFunction: 'Sales',
      customerId: customer?.id,
      shipToAddressId: shipTo.body.id,
      shipToPartyType: 'Customer',
      remarks,
      lines: [{ productId: asset.productId, quantityRequested: 1, preferredAssetId: asset.id }],
    })
    .expect(201)
  const requestId = created.body.id as string
  const detail = await http.get(`/api/requests/${requestId}`).set(as(by)).expect(200)
  for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
    await http
      .post(`/api/requests/${requestId}/attachments`)
      .set(as(by))
      .field('documentTypeCode', paper.documentTypeCode)
      .attach('file', Buffer.from(`%PDF-1.4 ${remarks}`), { filename: 'paper.pdf', contentType: 'application/pdf' })
      .expect(201)
  }
  return requestId
}

const stepsOf = (demoRequestId: string, round?: number) =>
  prisma.approvalTask.findMany({
    where: { demoRequestId, ...(round ? { round } : {}) },
    orderBy: [{ round: 'asc' }, { sequence: 'asc' }],
    select: {
      id: true,
      round: true,
      level: true,
      status: true,
      skipReason: true,
      candidates: { select: { user: { select: { email: true } } } },
    },
  })

const statusOf = async (id: string) => (await prisma.demoRequest.findUniqueOrThrow({ where: { id } })).status

async function reviewStepOf(requestId: string): Promise<string> {
  const step = await prisma.approvalTask.findFirstOrThrow({
    where: { demoRequestId: requestId, level: 'REVIEW', status: 'PENDING' },
    select: { id: true },
  })
  return step.id
}

async function deskPasses(requestId: string, by = RANI) {
  const full = await http.get(`/api/requests/${requestId}`).set(as(by)).expect(200)
  return http
    .post(`/api/requests/${requestId}/review`)
    .set(as(by))
    .send({ decision: 'PASS', validatedDocumentIds: full.body.attachments.map((a: { id: string }) => a.id) })
    .expect(201)
}

describe('who may turn it on', () => {
  it('is IT, not the desk', async () => {
    await http.post('/api/admin/settings').set(as(RANI)).send({ key: 'APPROVAL_CHAIN', value: 'true' }).expect(403)
  })
})

describe('somebody the matrix does not name', () => {
  it('is refused at submit, by name, with who can fix it', async () => {
    const draft = await raise(OFF_THE_MATRIX, 'chain off-matrix', OFF_THE_MATRIX)
    const refused = await http.post(`/api/requests/${draft}/submit`).set(as(OFF_THE_MATRIX)).send({}).expect(409)
    expect(refused.body).toMatchObject({ code: 'NOT_ON_MATRIX' })
    expect((refused.body as { message: string }).message).toContain('Arjun Pike is not on the approval matrix')
    expect(await statusOf(draft)).toBe('DRAFT')
  })
})

describe('the route, before anybody presses Send', () => {
  it('names the reviewer, the desk and the manager', async () => {
    const preview = await http.post('/api/requests/route-preview').set(as(JAIRAJ)).send({}).expect(201)
    expect(preview.body).toMatchObject({
      routingMode: 'MATRIX',
      steps: [
        { level: 'REVIEW', names: 'Beauden Ganga Kerlin', skipped: null },
        // The matrix's Sales Admin column, from v3: the group mailbox its members read.
        { level: 'DESK', names: 'Sales Admin India' },
        { level: 'APPROVE', names: 'Feargal Butala' },
      ],
    })
  })
})

describe('Jairaj’s own request', () => {
  let requestId = ''

  it('goes to his FAS reviewer first, with the desk and the manager waiting', async () => {
    requestId = await raise(JAIRAJ, 'chain the whole way')
    await http.post(`/api/requests/${requestId}/submit`).set(as(JAIRAJ)).send({}).expect(201)
    expect(await statusOf(requestId)).toBe('IN_REVIEW')
    const steps = await stepsOf(requestId)
    expect(steps.map((s) => [s.level, s.status])).toEqual([
      ['REVIEW', 'PENDING'],
      ['DESK', 'WAITING'],
      ['APPROVE', 'WAITING'],
    ])
    expect(steps[0]?.candidates.map((c) => c.user.email)).toEqual([REVIEWER])
    expect(steps[2]?.candidates.map((c) => c.user.email)).toEqual([MANAGER])

    const asked = await prisma.outboxMessage.findFirst({
      where: {
        messageType: 'NOTIFY',
        payload: { path: ['kind'], equals: 'REVIEW_REQUESTED' },
        AND: [{ payload: { path: ['entityId'], equals: requestId } }],
      },
    })
    expect((asked?.payload as { userIds?: string[] }).userIds).toEqual([ids[REVIEWER]])
  })

  it('waits on the reviewer and on nobody else', async () => {
    const theirs = await http.get('/api/approvals').set(as(REVIEWER)).expect(200)
    expect((theirs.body as { requestId: string; level: string }[]).find((t) => t.requestId === requestId)?.level).toBe('REVIEW')
    const managers = await http.get('/api/approvals').set(as(MANAGER)).expect(200)
    expect((managers.body as { requestId: string }[]).some((t) => t.requestId === requestId)).toBe(false)
  })

  it('cannot be declined by the reviewer — that is the manager’s', async () => {
    const step = await reviewStepOf(requestId)
    const refused = await http
      .post(`/api/approvals/${step}/decide`)
      .set(as(REVIEWER))
      .send({ decision: 'REJECT', reason: 'No' })
      .expect(409)
    expect((refused.body as { message: string }).message).toContain('Declining it is the manager')
  })

  it('reaches the desk when the reviewer passes it, then the manager, who draws the challan', async () => {
    const step = await reviewStepOf(requestId)
    await http.post(`/api/approvals/${step}/decide`).set(as(REVIEWER)).send({ decision: 'PASS' }).expect(201)
    expect(await statusOf(requestId)).toBe('SUBMITTED')
    expect((await stepsOf(requestId)).map((s) => s.status)).toEqual(['PASSED', 'PENDING', 'WAITING'])

    await deskPasses(requestId)
    expect(await statusOf(requestId)).toBe('PENDING_APPROVAL')
    const steps = await stepsOf(requestId)
    expect(steps.map((s) => s.status)).toEqual(['PASSED', 'PASSED', 'PENDING'])

    const approved = await http
      .post(`/api/approvals/${steps[2]!.id}/decide`)
      .set(as(MANAGER))
      .send({ decision: 'APPROVE' })
      .expect(201)
    expect(approved.body.challanNumber).toBeTruthy()
    expect(await statusOf(requestId)).toBe('APPROVED')
  })
})

describe('Jorja raising it for Jairaj', () => {
  it('skips the desk when the reviewer passes it unchanged — the desk’s checks still run, as Jorja', async () => {
    const requestId = await raise(JORJA, 'chain desk skipped')
    await http.post(`/api/requests/${requestId}/submit`).set(as(JORJA)).send({}).expect(201)
    expect(await statusOf(requestId)).toBe('IN_REVIEW')

    await http.post(`/api/approvals/${await reviewStepOf(requestId)}/decide`).set(as(REVIEWER)).send({ decision: 'PASS' }).expect(201)
    expect(await statusOf(requestId)).toBe('PENDING_APPROVAL')
    const [review, desk, approve] = await stepsOf(requestId)
    expect([review?.status, desk?.status, approve?.status]).toEqual(['PASSED', 'SKIPPED', 'PENDING'])
    expect(desk?.skipReason).toBe('Raised by Jorja Dornan at the desk, and unchanged since.')

    const reserved = await prisma.auditEvent.findFirst({ where: { entityId: requestId, action: 'UNITS_RESERVED' } })
    expect(reserved?.actorUserId).toBe(ids[JORJA])
  })

  it('brings the desk back when the reviewer corrects it', async () => {
    const requestId = await raise(JORJA, 'chain desk brought back')
    await http.post(`/api/requests/${requestId}/submit`).set(as(JORJA)).send({}).expect(201)
    await http.patch(`/api/requests/${requestId}`).set(as(REVIEWER)).send({ remarks: 'Corrected by FAS' }).expect(200)
    const corrections = await prisma.requestCorrection.findMany({ where: { demoRequestId: requestId } })
    expect(corrections.map((c) => [c.field, c.toValue])).toEqual([['remarks', 'Corrected by FAS']])

    await http.post(`/api/approvals/${await reviewStepOf(requestId)}/decide`).set(as(REVIEWER)).send({ decision: 'PASS' }).expect(201)
    expect(await statusOf(requestId)).toBe('SUBMITTED')
    expect((await stepsOf(requestId)).map((s) => s.status)).toEqual(['PASSED', 'PENDING', 'WAITING'])
    const why = await prisma.auditEvent.findFirst({ where: { entityId: requestId, action: 'DESK_BROUGHT_BACK' } })
    expect(why).not.toBeNull()
  })

  it('skips the desk again when the reviewer discards their corrections', async () => {
    const requestId = await raise(JORJA, 'chain corrections discarded')
    await http.post(`/api/requests/${requestId}/submit`).set(as(JORJA)).send({}).expect(201)
    await http.patch(`/api/requests/${requestId}`).set(as(REVIEWER)).send({ remarks: 'Tried something' }).expect(200)
    await http.post(`/api/requests/${requestId}/corrections/discard`).set(as(REVIEWER)).expect(201)
    const back = await prisma.demoRequest.findUniqueOrThrow({ where: { id: requestId } })
    expect(back.remarks).toBe('chain corrections discarded')

    await http.post(`/api/approvals/${await reviewStepOf(requestId)}/decide`).set(as(REVIEWER)).send({ decision: 'PASS' }).expect(201)
    expect((await stepsOf(requestId)).map((s) => s.status)).toEqual(['PASSED', 'SKIPPED', 'PENDING'])
  })
})

describe('sending it back', () => {
  let requestId = ''

  it('ends the round, keeps every step, and holds the units rather than letting them go', async () => {
    requestId = await raise(JAIRAJ, 'chain sent back')
    await http.post(`/api/requests/${requestId}/submit`).set(as(JAIRAJ)).send({}).expect(201)
    await http
      .post(`/api/approvals/${await reviewStepOf(requestId)}/decide`)
      .set(as(REVIEWER))
      .send({ decision: 'SEND_BACK', reason: 'Wrong instrument for a gel doc demo.' })
      .expect(201)
    expect(await statusOf(requestId)).toBe('RETURNED')
    expect((await stepsOf(requestId)).map((s) => s.status)).toEqual(['SENT_BACK', 'CANCELLED', 'CANCELLED'])

    const claims = await prisma.reservation.findMany({ where: { demoRequestId: requestId, status: 'REQUESTED' } })
    expect(claims.length).toBeGreaterThan(0)
    const hours = (claims[0]!.expiresAt!.getTime() - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(47)
    expect(hours).toBeLessThanOrEqual(48)

    const told = await prisma.outboxMessage.findFirst({
      where: {
        messageType: 'NOTIFY',
        payload: { path: ['kind'], equals: 'SENT_BACK' },
        AND: [{ payload: { path: ['entityId'], equals: requestId } }],
      },
    })
    expect((told?.payload as { body?: string }).body).toContain('Wrong instrument')
  })

  it('is sent again only with a note of what changed, as a new round that keeps its units', async () => {
    const bare = await http.post(`/api/requests/${requestId}/submit`).set(as(JAIRAJ)).send({}).expect(422)
    expect((bare.body as { message: string }).message).toContain('Say what you changed')

    await http.patch(`/api/requests/${requestId}`).set(as(JAIRAJ)).send({ remarks: 'The right one this time' }).expect(200)
    await http
      .post(`/api/requests/${requestId}/submit`)
      .set(as(JAIRAJ))
      .send({ changeNote: 'Swapped the instrument note.' })
      .expect(201)
    expect(await statusOf(requestId)).toBe('IN_REVIEW')
    expect((await stepsOf(requestId, 2)).map((s) => [s.level, s.status])).toEqual([
      ['REVIEW', 'PENDING'],
      ['DESK', 'WAITING'],
      ['APPROVE', 'WAITING'],
    ])
    expect((await stepsOf(requestId, 1)).length).toBe(3)
    const claims = await prisma.reservation.findMany({ where: { demoRequestId: requestId, status: 'REQUESTED' } })
    expect(claims.length).toBe(1)
    expect(claims[0]?.expiresAt).toBeNull()

    const detail = await http.get(`/api/requests/${requestId}`).set(as(REVIEWER)).expect(200)
    expect(detail.body).toMatchObject({
      currentRound: 2,
      changeNote: 'Swapped the instrument note.',
      sentBack: { round: 1, by: 'Beauden Ganga Kerlin', reason: 'Wrong instrument for a gel doc demo.' },
    })
  })

  it('can be withdrawn while it is with the reviewer', async () => {
    await http.post(`/api/requests/${requestId}/withdraw`).set(as(JAIRAJ)).expect(201)
    expect(await statusOf(requestId)).toBe('WITHDRAWN')
    expect((await stepsOf(requestId, 2)).map((s) => s.status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED'])
  })
})

describe('a request sent before the switch', () => {
  it('keeps the route it was sent on', async () => {
    await flag('false')
    let requestId = ''
    try {
      requestId = await raise(JAIRAJ, 'chain sent before the switch')
      await http.post(`/api/requests/${requestId}/submit`).set(as(JAIRAJ)).send({}).expect(201)
    } finally {
      await flag('true')
    }
    expect(await statusOf(requestId)).toBe('SUBMITTED')
    await deskPasses(requestId)
    const steps = await prisma.approvalTask.findMany({
      where: { demoRequestId: requestId },
      select: { level: true, matrixRowId: true, status: true },
    })
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ level: 'APPROVE', status: 'PENDING' })
    expect(steps[0]?.matrixRowId).toBeTruthy()
    const row = await prisma.demoRequest.findUniqueOrThrow({ where: { id: requestId } })
    expect(row.routingMode).toBe('CATEGORY')
  })
})
