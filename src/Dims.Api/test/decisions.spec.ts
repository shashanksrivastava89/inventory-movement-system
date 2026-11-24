/**
 * What an approver decided, opened again (25-Sep-2026: "the approver cannot see what they
 * approved -- allow them to open exactly the request they approved or rejected").
 *
 * Decided listed every decision and opened none. Each now opens as a record: the decision,
 * read from the decision itself, and the request it was about. Held here: the one-decision
 * endpoint answers the person who took it with the list's own row, says which round it was
 * and which the request is on now, and answers nobody else.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const REQUESTOR = 'arjun.pike@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
let decision: { id: string; approvalTaskId: string; decidedBy: { email: string }; approvalTask: { demoRequestId: string } }

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
  // Any approval somebody gave in the scenario world will do.
  decision = await prisma.approvalDecision.findFirstOrThrow({
    where: { decision: 'APPROVE', approvalTask: { level: 'APPROVE' } },
    orderBy: { decidedAt: 'asc' },
    select: {
      id: true,
      approvalTaskId: true,
      decidedBy: { select: { email: true } },
      approvalTask: { select: { demoRequestId: true } },
    },
  })
}, 60_000)

afterAll(async () => {
  await app.close()
})

describe('a decision, opened again', () => {
  it('lists each decision with its step and its round, beside the round the request is on', async () => {
    const rows = await http.get('/api/approvals/decided?take=300').set(as(decision.decidedBy.email)).expect(200)
    const row = (rows.body as { decisionId: string; taskId: string; round: number; currentRound: number }[]).find(
      (one) => one.decisionId === decision.id,
    )
    expect(row).toMatchObject({ taskId: decision.approvalTaskId })
    expect(row?.round).toBeGreaterThanOrEqual(1)
    expect(row?.currentRound).toBeGreaterThanOrEqual(row?.round ?? 1)
  })

  it('opens one decision for the person who took it, as the same row the list shows', async () => {
    const one = await http.get(`/api/approvals/decisions/${decision.id}`).set(as(decision.decidedBy.email)).expect(200)
    expect(one.body).toMatchObject({
      decisionId: decision.id,
      requestId: decision.approvalTask.demoRequestId,
      decision: 'APPROVE',
      level: 'APPROVE',
    })
    // And the request it was about is theirs to read, now that it is decided.
    await http.get(`/api/requests/${decision.approvalTask.demoRequestId}`).set(as(decision.decidedBy.email)).expect(200)
  })

  it('answers nobody else, and nothing for a decision that does not exist', async () => {
    await http.get(`/api/approvals/decisions/${decision.id}`).set(as(REQUESTOR)).expect(403)
    await http
      .get('/api/approvals/decisions/00000000-0000-4000-8000-000000000000')
      .set(as(decision.decidedBy.email))
      .expect(404)
  })
})
