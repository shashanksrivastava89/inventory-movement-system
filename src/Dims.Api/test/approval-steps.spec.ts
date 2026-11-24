/**
 * The approval step, as the seam every routing now runs through.
 *
 * A task used to be one approver in a column. It is now a step with
 * candidates, and the ways that could go wrong are the ways these knock on:
 * a backfilled step with nobody to ask, two decisions racing, a one-time link
 * readable where it should not be, and a link acting as somebody it was not
 * sent to.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const OWNER = 'arjun.pike@example.com'
const DESK = 'gogan.boylan@example.com'
const APPROVER = 'feargal_butala@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
}, 60_000)

afterAll(async () => {
  await app.close()
})

/** One booking, sent and passed by the desk, so it waits on its approver. */
async function aRequestWaitingOnItsApprover(remarks: string): Promise<{ requestId: string; taskId: string }> {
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
    .set(as(OWNER))
    .send({
      customerId: customer?.id,
      partyType: 'Customer',
      name: 'Approval steps customer',
      addressLines: 'Nielsen Nagar',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110029',
      gstin: '07ZZUCZ9158Z1Z7',
    })
    .expect(201)
  const created = await http
    .post('/api/requests')
    .set(as(OWNER))
    .send({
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
  const detail = await http.get(`/api/requests/${requestId}`).set(as(OWNER)).expect(200)
  for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
    await http
      .post(`/api/requests/${requestId}/attachments`)
      .set(as(OWNER))
      .field('documentTypeCode', paper.documentTypeCode)
      .attach('file', Buffer.from('%PDF-1.4 steps'), { filename: 'paper.pdf', contentType: 'application/pdf' })
      .expect(201)
  }
  await http.post(`/api/requests/${requestId}/submit`).set(as(OWNER)).expect(201)
  const full = await http.get(`/api/requests/${requestId}`).set(as(DESK)).expect(200)
  await http
    .post(`/api/requests/${requestId}/review`)
    .set(as(DESK))
    .send({ decision: 'PASS', validatedDocumentIds: full.body.attachments.map((a: { id: string }) => a.id) })
    .expect(201)
  const task = await prisma.approvalTask.findFirstOrThrow({
    where: { demoRequestId: requestId, status: 'PENDING' },
    select: { id: true },
  })
  return { requestId, taskId: task.id }
}

async function mailedToken(requestId: string): Promise<string> {
  const envelopes = await prisma.outboxMessage.findMany({
    where: {
      messageType: 'NOTIFY',
      payload: { path: ['kind'], equals: 'APPROVAL_REQUESTED' },
      AND: [{ payload: { path: ['entityId'], equals: requestId } }, { payload: { path: ['channel'], equals: 'EMAIL' } }],
    },
  })
  const token = (envelopes[0]?.payload as { facts?: { token?: string } } | undefined)?.facts?.token
  if (!token) throw new Error('No approval mail was composed')
  return token
}

describe('every step', () => {
  /** The backfill's promise: the approver a task had is a candidate of it now. */
  it('has somebody to ask, and its link is bound to one of them', async () => {
    const steps = await prisma.approvalTask.findMany({
      where: { level: 'APPROVE' },
      select: { id: true, tokenHash: true, tokenUserId: true, candidates: { select: { userId: true, kind: true } } },
    })
    expect(steps.length).toBeGreaterThan(0)
    const nobody = steps.filter((step) => !step.candidates.some((c) => c.kind === 'PRIMARY')).map((s) => s.id)
    expect(nobody).toEqual([])
    const unbound = steps
      .filter((step) => step.tokenHash && !step.candidates.some((c) => c.userId === step.tokenUserId))
      .map((s) => s.id)
    expect(unbound).toEqual([])
  })
})

describe('two decisions at once', () => {
  it('lets exactly one of them through', async () => {
    const { taskId } = await aRequestWaitingOnItsApprover('approval-steps race')
    const [first, second] = await Promise.all([
      http.post(`/api/approvals/${taskId}/decide`).set(as(APPROVER)).send({ decision: 'APPROVE' }),
      http.post(`/api/approvals/${taskId}/decide`).set(as(APPROVER)).send({ decision: 'APPROVE' }),
    ])
    const statuses = [first.status, second.status].sort()
    expect(statuses).toEqual([201, 422])
    const refused = first.status === 422 ? first : second
    expect((refused.body as { message: string }).message).toContain('already been decided')

    const decisions = await prisma.approvalDecision.count({ where: { approvalTaskId: taskId } })
    expect(decisions).toBe(1)
  })
})

describe('the one-time link', () => {
  it('is not in the mailbox view', async () => {
    const { requestId } = await aRequestWaitingOnItsApprover('approval-steps mailbox')
    const token = await mailedToken(requestId)
    const mailbox = await http.get('/api/admin/mailbox').set(as(DESK)).expect(200)
    const bodies = JSON.stringify(mailbox.body)
    expect(bodies).not.toContain(token)
    expect(bodies).toContain('token=…')
  })

  it('acts as the person it was mailed to, and is dead once they are not on the step', async () => {
    const { requestId, taskId } = await aRequestWaitingOnItsApprover('approval-steps link holder')
    const token = await mailedToken(requestId)
    const stranger = await prisma.appUser.findUniqueOrThrow({ where: { email: 'ganga.roach@example.com' } })
    const task = await prisma.approvalTask.findUniqueOrThrow({ where: { id: taskId }, select: { tokenUserId: true } })

    // Bound to somebody who is not one of the step's candidates.
    await prisma.approvalTask.update({ where: { id: taskId }, data: { tokenUserId: stranger.id } })
    try {
      const refused = await http.post('/api/approvals/decide-by-token').send({ token, decision: 'APPROVE' }).expect(410)
      expect(refused.body).toMatchObject({ code: 'LINK_NOT_LIVE' })
      const page = await http.get(`/approve?token=${encodeURIComponent(token)}`).expect(200)
      expect(page.text).toContain('no longer yours to decide')
    } finally {
      await prisma.approvalTask.update({ where: { id: taskId }, data: { tokenUserId: task.tokenUserId } })
    }

    // Back with its approver, it decides — as them.
    const decided = await http.post('/api/approvals/decide-by-token').send({ token, decision: 'REJECT', reason: 'Not needed' })
    expect(decided.status).toBe(201)
    const decision = await prisma.approvalDecision.findFirstOrThrow({
      where: { approvalTaskId: taskId },
      select: { decidedByUserId: true, channel: true },
    })
    expect(decision).toEqual({ decidedByUserId: task.tokenUserId, channel: 'EMAIL' })
  })
})
