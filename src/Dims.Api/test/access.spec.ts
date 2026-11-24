/**
 * Who can actually reach what, asked of the running API.
 *
 * `src/common/access.spec.ts` proves the rule. This proves it is *applied* —
 * which is a different claim, and the one that matters, because SEC-1 was
 * never a wrong rule. It was forty endpoints that never asked.
 *
 * So this builds one real case and then knocks on every door as six people:
 * the requestor it belongs to, a requestor with nothing to do with it, the
 * desk, the approver who decided it, an approver from another division, and
 * Finance. Each door has one right answer and the table says what it is.
 *
 * The expectations are deliberately about status codes rather than bodies. A
 * reader of this file should be able to answer "can Alison open Arjun's
 * challan?" without reading any other file.
 */

import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma, removeCaseCompletely, sweepCreatedSince } from './fixtures'

/** The person the booking is for, and who raised it. */
const OWNER = 'arjun.pike@example.com'
/** A requestor with no connection to it at all. */
const STRANGER = 'sheila_keary@example.com'
const DESK = 'jorja_dornan@example.com'
/** The approver this request routes to. */
const ITS_APPROVER = 'feargal_butala@example.com'
/** An approver who decides for the other division. */
const OTHER_APPROVER = 'ganga.roach@example.com'
const FINANCE = 'anandaraj.p@example.com'

const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
const startedAt = new Date()

let caseId = ''
let legId = ''
let requestId = ''
let attachmentId = ''

describe('who can reach what', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
    http = request(app.getHttpServer())

    // One real booking, walked far enough to have a case, a movement, a
    // challan and a paper — the four things the guards are about.
    const asset = await prisma.demoAsset.findFirst({
      where: {
        isActive: true,
        serialNumber: { not: null },
        product: { hsnCode: { not: null }, gstRate: { not: null } },
        status: { status: 'AVAILABLE' },
        /*
         * A unit nothing has a claim on, not merely one standing free. A
         * booking under review holds a claim that leaves its unit AVAILABLE,
         * and passing this one at the desk strikes every rival claim — which
         * is how an unordered pick took S23's instrument off its line and
         * emptied the reviewer's queue in the browser suite.
         */
        reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } } },
      },
      orderBy: { serialNumber: 'desc' },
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
        name: 'Access matrix customer',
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
        remarks: 'access-matrix',
        lines: [{ productId: asset.productId, quantityRequested: 1, preferredAssetId: asset.id }],
      })
      .expect(201)
    requestId = created.body.id

    const detail = await http.get(`/api/requests/${requestId}`).set(as(OWNER)).expect(200)
    for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
      const uploaded = await http
        .post(`/api/requests/${requestId}/attachments`)
        .set(as(OWNER))
        .field('documentTypeCode', paper.documentTypeCode)
        .attach('file', Buffer.from('%PDF-1.4 access'), { filename: 'paper.pdf', contentType: 'application/pdf' })
        .expect(201)
      attachmentId ||= uploaded.body.id
    }

    await http.post(`/api/requests/${requestId}/submit`).set(as(OWNER)).expect(201)

    const full = await http.get(`/api/requests/${requestId}`).set(as(DESK)).expect(200)
    const passed = await http
      .post(`/api/requests/${requestId}/review`)
      .set(as(DESK))
      .send({ decision: 'PASS', validatedDocumentIds: full.body.attachments.map((a: { id: string }) => a.id) })
      .expect(201)

    const decided = await http
      .post(`/api/approvals/${passed.body.taskId}/decide`)
      .set(as(ITS_APPROVER))
      .send({ decision: 'APPROVE' })
      .expect(201)

    caseId = decided.body.caseId
    legId = decided.body.legId
  }, 60_000)

  afterAll(async () => {
    if (caseId) await removeCaseCompletely(caseId, requestId)
    await prisma.demoRequest.deleteMany({ where: { remarks: 'access-matrix' } })
    await sweepCreatedSince(startedAt)
    await app.close()
    await prisma.$disconnect()
  })

  /**
   * Every guarded read, as every persona.
   *
   * 200 means allowed. 404 means refused — a thing that is not yours is not
   * there, because "forbidden" confirms it exists and a case reference is four
   * digits long.
   */
  describe('reading', () => {
    const readers: [string, string, number][] = [
      ['the requestor it belongs to', OWNER, 200],
      ['a requestor with nothing to do with it', STRANGER, 404],
      ['the desk', DESK, 200],
      ['the approver who decided it', ITS_APPROVER, 200],
      ['an approver from another division', OTHER_APPROVER, 404],
      ['Finance', FINANCE, 200],
    ]

    const doors = () => [
      ['the case', `/api/cases/${caseId}`],
      ['its papers', `/api/cases/${caseId}/documents`],
      ['what can be done to it', `/api/cases/${caseId}/actions`],
      ['the request behind it', `/api/requests/${requestId}`],
      ['an attached document', `/api/attachments/${attachmentId}/file`],
      ['the printable challan', `/api/legs/${legId}/challan.html`],
      ['the stored challan', `/api/legs/${legId}/challan-document`],
    ]

    for (const [who, email, expected] of readers) {
      it(`${expected === 200 ? 'opens' : 'hides'} every door for ${who}`, async () => {
        for (const [what, path] of doors()) {
          const response = await http.get(path).set(as(email))
          expect(`${what}: ${response.status}`).toBe(`${what}: ${expected}`)
        }
      })
    }
  })

  /**
   * Acting is narrower than reading, and Finance is the case that proves it:
   * they read every case for the audit and may not end anybody's demo.
   *
   * 403 rather than 404 here, on purpose — by now the person is holding a
   * screen that told them the case was theirs.
   */
  describe('acting', () => {
    const actors: [string, string, number][] = [
      ['a requestor with nothing to do with it', STRANGER, 403],
      ['the approver who decided it', ITS_APPROVER, 403],
      ['Finance', FINANCE, 403],
    ]

    for (const [who, email, expected] of actors) {
      it(`refuses ${who} with ${expected}`, async () => {
        const response = await http.post(`/api/legs/${legId}/deliver`).set(as(email)).send({})
        expect(response.status).toBe(expected)
        expect(response.body.code).toBe('NOT_YOUR_CASE')
      })
    }

    /**
     * The owner is refused too — the box has not been dispatched, so there is
     * nothing to confirm the arrival of. That is the state machine doing its
     * job and it is the right refusal.
     *
     * What matters here is *which* refusal: the owner must never be turned
     * away for whose case it is. Asserting 201 would have made this test a
     * test of the transition table, and it would have gone red the next time
     * somebody reordered the walk.
     */
    it('never refuses the requestor it belongs to on ownership', async () => {
      const response = await http.post(`/api/legs/${legId}/deliver`).set(as(OWNER)).send({})
      expect(response.status).not.toBe(403)
      expect(response.body.code).not.toBe('NOT_YOUR_CASE')
    })
  })

  /**
   * The boards behind the admin screens.
   *
   * The controller had no class-level `@Roles`, and `@Roles` resolves with
   * "handler overrides class" — so every handler that named none was open to
   * all sixty accounts. The customer master, the audit log and every
   * instrument's whereabouts among them.
   */
  describe('the admin boards', () => {
    const boards = [
      '/api/admin/master/customers',
      '/api/admin/audit',
      '/api/admin/ageing',
      '/api/admin/whereabouts',
      '/api/admin/follow-ups',
      '/api/admin/settings',
    ]

    it('refuses a requestor every one of them', async () => {
      for (const path of boards) {
        const response = await http.get(path).set(as(STRANGER))
        expect(`${path}: ${response.status}`).toBe(`${path}: 403`)
      }
    })

    it('opens them to the desk', async () => {
      for (const path of boards) {
        const response = await http.get(path).set(as(DESK))
        expect(`${path}: ${response.status}`).toBe(`${path}: 200`)
      }
    })

    it('opens the audit and the masters to Finance, which has to prove them', async () => {
      await http.get('/api/admin/audit').set(as(FINANCE)).expect(200)
      await http.get('/api/admin/master/customers').set(as(FINANCE)).expect(200)
      await http.get('/api/admin/ageing').set(as(FINANCE)).expect(200)
    })

    it('keeps settings to the desk, which Finance does not run', async () => {
      await http.get('/api/admin/settings').set(as(FINANCE)).expect(403)
    })
  })

  describe('the lists', () => {
    it('does not put another requestor’s case in a stranger’s list', async () => {
      const mine = await http.get('/api/cases').set(as(STRANGER)).expect(200)
      expect((mine.body as { id: string }[]).map((one) => one.id)).not.toContain(caseId)
    })

    it('shows the approver the case they decided on', async () => {
      const theirs = await http.get('/api/cases').set(as(ITS_APPROVER)).expect(200)
      expect((theirs.body as { id: string }[]).map((one) => one.id)).toContain(caseId)
    })

    it('shows the desk everything', async () => {
      const all = await http.get('/api/cases').set(as(DESK)).expect(200)
      expect((all.body as { id: string }[]).map((one) => one.id)).toContain(caseId)
    })

    it('does not put another requestor’s request in a stranger’s list', async () => {
      const mine = await http.get('/api/requests').set(as(STRANGER)).expect(200)
      expect((mine.body as { id: string }[]).map((one) => one.id)).not.toContain(requestId)
    })
  })
})
