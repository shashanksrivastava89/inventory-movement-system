/**
 * The shape of what the API says, recorded before it is rewritten.
 *
 * Six leg mappers and five case mappers are about to become two. That is the
 * right change and it is the kind that loses a field: one of the six carried
 * `docketTo` and another did not, one spelled a place from the location and
 * another from the party name, and after consolidation the screen that needed
 * the odd one out renders a blank where a fact used to be. Nobody notices for
 * a week, because a blank looks like missing data rather than a missing field.
 *
 * So this records the shape — every key, at every depth, with the kind of
 * value it holds — and fails when one appears or disappears. Not the values:
 * those depend on which instrument was free when the test ran, and a test that
 * fails because a different serial got picked teaches people to ignore it.
 *
 * When the refactor deliberately changes a field, the snapshot is updated in
 * the same commit and the diff is the documentation of what changed. That is
 * the whole point: the change becomes visible and deliberate instead of
 * silent.
 *
 *   npx vitest run test/projections.spec.ts -u     after a deliberate change
 */

import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma, removeCaseCompletely, sweepCreatedSince } from './fixtures'

const OWNER = 'arjun.pike@example.com'
const DESK = 'jorja_dornan@example.com'
const APPROVER = 'feargal_butala@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
const startedAt = new Date()

let caseId = ''
let legId = ''
let requestId = ''

/**
 * A value's kind, as coarsely as is useful.
 *
 * `string` and `date` are told apart because a date turning into a string is
 * a real regression a reader would want flagged; `null` is its own kind
 * because a field that is always null is a field somebody forgot to fill, and
 * seeing it in the snapshot is the point.
 */
function kindOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'string') {
    return /^\d{4}-\d{2}-\d{2}T/.test(value) ? 'date' : 'string'
  }
  return typeof value
}

/**
 * A value reduced to its shape.
 *
 * An array becomes the shape of its first element, because the interesting
 * question is what a row looks like and not how many there are. An empty one
 * says so, which is honest: the shape genuinely is not known from this run,
 * and a snapshot claiming otherwise would be made up.
 */
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.length ? [shapeOf(value[0])] : ['(none in this run)']

  if (value && typeof value === 'object') {
    const keys = Object.keys(value as object)

    /**
     * A map keyed by id is a shape, not a set of fields.
     *
     * `GET /cases/:id/actions` answers `{ "<leg id>": [...] }`, so keeping the
     * keys would put a fresh uuid in the snapshot on every run and the golden
     * would fail for the one reason it must not: nothing having changed.
     */
    if (keys.length && keys.every((key) => IS_UUID.test(key))) {
      return { '<keyed by id>': shapeOf((value as Record<string, unknown>)[keys[0]!]) }
    }

    const out: Record<string, unknown> = {}
    for (const key of keys.sort()) {
      out[key] = shapeOf((value as Record<string, unknown>)[key])
    }
    return out
  }

  return kindOf(value)
}

describe('what the API hands back', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
    http = request(app.getHttpServer())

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
        name: 'Projection golden customer',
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
        remarks: 'projection-golden',
        boxCount: 2,
        approxWeightKg: 34,
        lines: [{ productId: asset.productId, quantityRequested: 1, preferredAssetId: asset.id }],
      })
      .expect(201)
    requestId = created.body.id

    const detail = await http.get(`/api/requests/${requestId}`).set(as(OWNER)).expect(200)
    for (const paper of detail.body.missingDocuments as { documentTypeCode: string }[]) {
      await http
        .post(`/api/requests/${requestId}/attachments`)
        .set(as(OWNER))
        .field('documentTypeCode', paper.documentTypeCode)
        .attach('file', Buffer.from('%PDF-1.4 golden'), { filename: 'paper.pdf', contentType: 'application/pdf' })
        .expect(201)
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
      .set(as(APPROVER))
      .send({ decision: 'APPROVE' })
      .expect(201)

    caseId = decided.body.caseId
    legId = decided.body.legId

    // Far enough along that the movement carries a carrier, a token and a
    // docket — the fields the desk projections are mostly about.
    await http
      .post(`/api/legs/${legId}/pickup-form`)
      .set(as(DESK))
      .send({
        boxCount: 2,
        approxWeightKg: 34,
        dispatchMode: 'AIR',
        pickupContactName: 'Murugan',
        pickupContactPhone: '9000000003',
      })
      .expect(201)
    await http
      .post(`/api/legs/${legId}/pickup`)
      .set(as(DESK))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-GOLDEN', awbNumber: '69218400999' })
      .expect(201)
  }, 90_000)

  afterAll(async () => {
    if (caseId) await removeCaseCompletely(caseId, requestId)
    await prisma.demoRequest.deleteMany({ where: { remarks: 'projection-golden' } })
    await sweepCreatedSince(startedAt)
    await app.close()
    await prisma.$disconnect()
  })

  it('lists a case with every field the boards read', async () => {
    const list = await http.get('/api/cases').set(as(DESK)).expect(200)
    const row = (list.body as { id: string }[]).find((one) => one.id === caseId)
    expect(row, 'the case this test made should be in the desk list').toBeTruthy()
    expect(shapeOf(row)).toMatchSnapshot()
  })

  /**
   * The two case projections are deliberately snapshotted apart, because they
   * differ and that is finding A1: `GET /cases` carries a computed
   * `ewayBillRequired` per leg that `GET /cases/:id` does not, which is why
   * five screens load the whole list to render one case. When the two are
   * reconciled, these two snapshots converge and the diff will show it.
   */
  it('describes one case in detail', async () => {
    const detail = await http.get(`/api/cases/${caseId}`).set(as(DESK)).expect(200)
    expect(shapeOf(detail.body)).toMatchSnapshot()
  })

  /**
   * The endpoint that did not exist, which is why five screens loaded the
   * whole case list to render one row.
   */
  it('describes one movement, found by its own id', async () => {
    const one = await http.get(`/api/legs/${legId}`).set(as(DESK)).expect(200)
    expect(one.body.leg.id).toBe(legId)
    expect(one.body.case.id).toBe(caseId)
    expect(shapeOf(one.body.leg)).toMatchSnapshot()
  })

  it('refuses a movement that is not yours', async () => {
    await http.get(`/api/legs/${legId}`).set(as('sheila_keary@example.com')).expect(404)
  })

  /**
   * The two case projections must agree about the same case.
   *
   * A snapshot records the *shape* of a response, which is what protects a
   * consolidation from dropping a field — and is exactly blind to a
   * consolidation that keeps every field and fills one of them wrongly. That
   * happened: joining the two projections up dropped a `phase: 'RETURN'`
   * filter, so a case owing two return papers reported seven, and every shape
   * snapshot stayed green.
   *
   * So a few values are compared across the two endpoints as well.
   */
  it('says the same things about a case from the list and from the detail', async () => {
    const list = await http.get('/api/cases').set(as(DESK)).expect(200)
    const row = (list.body as Record<string, unknown>[]).find((one) => one['id'] === caseId)!
    const detail = await http.get(`/api/cases/${caseId}`).set(as(DESK)).expect(200)

    const fields = ['caseRef', 'status', 'requestor', 'instrument', 'serialNumber', 'currentlyAt', 'legCount']
    // And the two stamps the landing lists sort by.
    for (const field of [...fields, 'createdAt', 'lastActivityAt']) {
      expect(`${field}: ${JSON.stringify(detail.body[field])}`).toBe(`${field}: ${JSON.stringify(row[field])}`)
    }

    expect(detail.body.returnDocumentsMissing).toEqual(row['returnDocumentsMissing'])
    expect(detail.body.caseClock).toEqual(row['caseClock'])
  })

  it('counts only the return papers as return papers', async () => {
    const detail = await http.get(`/api/cases/${caseId}`).set(as(DESK)).expect(200)
    const codes = (detail.body.returnDocumentsMissing as { documentTypeCode: string }[]).map((d) => d.documentTypeCode)

    // The papers a *request* needs are a different phase and must never
    // appear here, however many of them are outstanding.
    expect(codes).not.toContain('AUTH_FORM')
    expect(codes).not.toContain('CUSTOMER_REQUEST')
    expect(codes).not.toContain('SALES_EVAL_AGREEMENT')
  })

  it('describes a request', async () => {
    const detail = await http.get(`/api/requests/${requestId}`).set(as(DESK)).expect(200)
    expect(shapeOf(detail.body)).toMatchSnapshot()
  })

  it('says what can be done to each movement', async () => {
    const actions = await http.get(`/api/cases/${caseId}/actions`).set(as(DESK)).expect(200)
    expect(shapeOf(actions.body)).toMatchSnapshot()
  })

  it('lists the papers on a case', async () => {
    const documents = await http.get(`/api/cases/${caseId}/documents`).set(as(DESK)).expect(200)
    expect(shapeOf(documents.body)).toMatchSnapshot()
  })

  /**
   * Beyond the shape, a few facts the screens depend on being true. These are
   * assertions rather than snapshot lines because a reader should be able to
   * see what is being protected without diffing a file.
   */
  it('keeps both clocks and the leg the desk works from', async () => {
    const list = await http.get('/api/cases').set(as(DESK)).expect(200)
    const row = (list.body as Record<string, never>[]).find((one) => one['id'] === (caseId as never))!

    expect(Object.keys(row['caseClock'])).toEqual(
      expect.arrayContaining(['elapsedDays', 'limitDays', 'remainingDays', 'started', 'stopped', 'breached']),
    )
    /*
     * The list's leg is a row, not a movement.
     *
     * `docketTo` was asserted here and has gone: who a docket reaches is read
     * on the movement page, and carrying it on every leg of every case was
     * three quarters of a 927 KB response at three hundred cases. What stays
     * is what a *row* says - its number, its next step, its dates.
     */
    const legs = row['legs'] as unknown as Record<string, unknown>[]
    expect(legs).toHaveLength(1)
    expect(legs[0]).toHaveProperty('challanNumber')
    expect(legs[0]).toHaveProperty('challanDate')
    expect(legs[0]).toHaveProperty('ewayBillRequired')
    expect(legs[0]).not.toHaveProperty('docketTo')

    // And the movement page still has all of it.
    const detail = await http.get(`/api/cases/${caseId}`).set(as(DESK)).expect(200)
    const full = (detail.body as { legs: Record<string, unknown>[] }).legs[0]
    expect(full).toHaveProperty('docketTo')
    expect(full).toHaveProperty('pickupContactName')
  })
})
