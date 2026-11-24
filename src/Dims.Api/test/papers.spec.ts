/**
 * Who may put a paper on a request, and who may take one off.
 *
 * Attaching used to check the stage and not the person; taking a paper off
 * checked neither. So anybody signed in could remove the evidence from a
 * request that was not theirs, at any stage — soft-deleted and audited, so
 * recoverable, but a hole all the same. These are the doors, knocked on.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const SCENARIOS = JSON.parse(
  readFileSync(join(process.cwd(), '..', '..', 'e2e', 'scenarios.json'), 'utf8'),
) as { rows: { id: string; requestId: string | null; owner: string }[] }

function scenario(id: string): { requestId: string; owner: string } {
  const row = SCENARIOS.rows.find((one) => one.id === id)
  if (!row?.requestId) throw new Error(`No request for ${id}. Run \`npm run seed:scenarios:test\`.`)
  return { requestId: row.requestId, owner: row.owner }
}

/** A requestor with no part in either request. */
const STRANGER = 'sheila_keary@example.com'
const DESK = 'gogan.boylan@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

const upload = (requestId: string, email: string, documentTypeCode: string) =>
  http
    .post(`/api/requests/${requestId}/attachments`)
    .set(as(email))
    .field('documentTypeCode', documentTypeCode)
    .attach('file', Buffer.from('%PDF-1.4 papers'), { filename: 'paper.pdf', contentType: 'application/pdf' })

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

/**
 * S01 is a draft nobody has sent, so it carries no paper yet. Its owner puts
 * one on for these doors and takes it off again afterwards - the same two
 * calls anybody fixing a draft would make.
 */
let draftPaper = { id: '', documentTypeCode: '' }

beforeAll(async () => {
  const { requestId, owner } = scenario('S01')
  const type = await prisma.documentType.findFirstOrThrow({ select: { code: true } })
  const added = await upload(requestId, owner, type.code).expect(201)
  draftPaper = { id: added.body.id as string, documentTypeCode: type.code }
})

afterAll(async () => {
  const { requestId, owner } = scenario('S01')
  if (draftPaper.id) {
    await http.post(`/api/requests/${requestId}/attachments/${draftPaper.id}/remove`).set(as(owner)).expect(201)
  }
  await app.close()
})

async function aPaperOn(requestId: string): Promise<{ id: string; documentTypeCode: string }> {
  const paper = await prisma.attachment.findFirst({
    where: { demoRequestId: requestId, isDeleted: false },
    select: { id: true, documentTypeCode: true },
  })
  if (!paper) throw new Error(`Request ${requestId} carries no paper`)
  return paper
}

describe('a request that is not yours', () => {
  it('takes no paper from you', async () => {
    const { requestId } = scenario('S01')
    const refused = await upload(requestId, STRANGER, draftPaper.documentTypeCode).expect(403)
    expect(refused.body).toMatchObject({ code: 'NOT_YOUR_REQUEST' })
  })

  it('gives up no paper to you', async () => {
    const { requestId } = scenario('S01')
    const paper = draftPaper
    const refused = await http
      .post(`/api/requests/${requestId}/attachments/${paper.id}/remove`)
      .set(as(STRANGER))
      .expect(403)
    expect(refused.body).toMatchObject({ code: 'NOT_YOUR_REQUEST' })

    const still = await prisma.attachment.findUniqueOrThrow({ where: { id: paper.id } })
    expect(still.isDeleted).toBe(false)
  })
})

describe('a request that has been decided', () => {
  /** S04 is approved with its challan drawn: its papers are the record now. */
  it('keeps its papers, even from the desk', async () => {
    const { requestId } = scenario('S04')
    const paper = await aPaperOn(requestId)
    const refused = await http
      .post(`/api/requests/${requestId}/attachments/${paper.id}/remove`)
      .set(as(DESK))
      .expect(409)
    expect(refused.body).toMatchObject({ code: 'LOCKED' })
    expect((refused.body as { message: string }).message).toContain('taken off')
  })
})

describe('the person whose request it is', () => {
  it('still adds a paper and takes it off again', async () => {
    const { requestId, owner } = scenario('S01')
    const added = await upload(requestId, owner, draftPaper.documentTypeCode).expect(201)
    await http
      .post(`/api/requests/${requestId}/attachments/${added.body.id as string}/remove`)
      .set(as(owner))
      .expect(201)
  })
})
