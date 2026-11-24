/**
 * The full lifecycle, over HTTP, as the four personas.
 *
 * Blueprint section 18 test 5: the happy path per persona, end to end. This
 * walks the narrative from the design brief — a Sales Evaluation of a GELIMAGER
 * GO, blocked at the document gate, reserved, approved, dispatched, used,
 * returned and closed — and asserts the statutory facts at each step.
 *
 * It runs against the real API and the real database. Nothing is mocked.
 */

import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma, removeCaseCompletely, removeRequestCompletely, sweepCreatedSince, TEST_PREFIX } from './fixtures'

const REQUESTOR = 'arjun.pike@example.com'
const SALES_ADMIN = 'jorja_dornan@example.com'
const APPROVER = 'feargal_butala@example.com'

let app: INestApplication
let http: ReturnType<typeof request>

/** When this run began. Anything newer that survives it is litter. */
const startedAt = new Date()

/** Acts as a named person, the way Easy Auth would. */
const as = (email: string) => ({ 'x-dims-dev-user': email })

/** The e-way bill as the desk records it: the number and the portal's paper, in one act. */
const recordEway = (legId: string, ewayBillNumber: string) =>
  http
    .post(`/api/legs/${legId}/eway-bill`)
    .set(as(SALES_ADMIN))
    .field('ewayBillNumber', ewayBillNumber)
    .attach('file', Buffer.from(`%PDF-1.4 e-way bill ${ewayBillNumber}`), {
      filename: `eway-${ewayBillNumber}.pdf`,
      contentType: 'application/pdf',
    })

describe('the whole lifecycle', () => {
  let productId: string
  let assetId: string
  let customerId: string
  let shipToId: string
  let requestId: string
  let taskId: string
  let legId: string
  let caseId: string
  let challanNumber: string
  /** The second booking, decided entirely from the emailed link. */
  let tokenRequestId: string
  let tokenCaseId: string
  /**
   * Where the forward series stood before this run drew anything.
   *
   * Test 17 asks whether *this run* skipped a number. It used to ask whether
   * the whole series had ever had a gap, which is a different question and only
   * answerable on a database nothing has ever been cleaned out of. The
   * continuity endpoint still reports every historical gap — that is its job,
   * and Finance wants to know — but a lifecycle test has no business asserting
   * anything about numbers it did not draw.
   */
  let seriesStartedAt: number

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    // Mirrors main.ts: /approve is the page printed in approval emails.
    app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
    http = request(app.getHttpServer())

    await prisma.demoRequest.deleteMany({ where: { requestRef: { startsWith: 'REQ-' }, remarks: 'e2e' } })

    // Finance has not supplied HSN codes for any product (R-04), and the
    // system correctly refuses to raise a challan without one. Supply them for
    // the product under test, which is exactly what the master-data import
    // will do once Finance sends the file.
    const product = await prisma.product.findFirst({ where: { catalogueNumber: '56962516' } })
    productId = product!.id
    await prisma.product.update({
      where: { id: productId },
      data: { hsnCode: '90275090', gstRate: 18, hsnSource: 'e2e fixture' },
    })

    const forwardSeries = await prisma.numberingSeries.findUnique({ where: { seriesCode: 'DEMO_FWD' } })
    seriesStartedAt = forwardSeries!.nextValue

    /**
     * Let go of holds that nothing is holding.
     *
     * A run that dies between reserving a unit and reaching its teardown — an
     * interrupted test, a failed assertion in the middle of the narrative —
     * leaves a live Reservation on an instrument whose case never happened.
     * Custody then reads RESERVED forever, the unit stops appearing in slots,
     * and a later run fails somewhere unrelated with "no free unit", which is a
     * miserable thing to debug.
     *
     * Custody with no case and no leg cannot be genuine: something has to be
     * holding an instrument for it to be held. So that exact shape is swept,
     * and only that shape — a unit standing at a customer on a real case is
     * untouched, whoever put it there.
     */
    const stranded = await prisma.assetStatus.findMany({
      where: {
        asset: { productId },
        currentCaseId: null,
        currentLegId: null,
        status: { in: ['RESERVED', 'COMMITTED'] },
      },
      select: { assetId: true },
    })
    if (stranded.length) {
      const strandedIds = stranded.map((s) => s.assetId)
      await prisma.reservation.deleteMany({
        where: { assetId: { in: strandedIds }, status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } },
      })
      await prisma.assetStatus.updateMany({
        where: { assetId: { in: strandedIds } },
        data: { status: 'AVAILABLE', currentCustodyType: null },
      })
    }

    /**
     * A unit that is genuinely free, not merely the first one alphabetically.
     *
     * This used to take the lowest serial and force it to AVAILABLE. Once one
     * instrument had been written off, that is exactly the unit it picked — so
     * the test resurrected a retired asset every run and then dispatched it,
     * which the product would never allow a person to do.
     */
    const asset = await prisma.demoAsset.findFirst({
      where: {
        productId,
        serialNumber: { not: null },
        isActive: true,
        status: { status: 'AVAILABLE' },
        // Nor one a scenario's booking is waiting on: its claim is swept below.
        reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } } },
      },
      orderBy: { serialNumber: 'asc' },
    })
    if (!asset) throw new Error('No free unit of 56962516 to run the lifecycle against.')
    assetId = asset.id
    await prisma.reservation.deleteMany({ where: { assetId } })

    const customer = await prisma.customer.findFirst({ where: { name: { contains: 'ALL INDIA INST OF MED' } } })
    customerId = customer!.id
  })

  afterAll(async () => {
    // The run cleans up after itself. Without this every pass left a live case
    // on a real instrument, and the demo data filled with movements nobody made.
    if (caseId) await removeCaseCompletely(caseId, requestId)
    if (tokenCaseId) await removeCaseCompletely(tokenCaseId, tokenRequestId)
    // Everything else this run tagged. The narrative raises more than one
    // request — one is deliberately blocked at the document gate and never
    // reaches a case — and those were surviving the sweep above.
    await prisma.demoRequest.deleteMany({ where: { remarks: 'e2e' } })
    await prisma.shipToAddress.deleteMany({
      where: {
        contactName: 'Dr Arvind Menon',
        requests: { none: {} },
        legs: { none: {} },
      },
    })
    // And the rows with no key to find them by: composed notifications and
    // the ship-tos the narrative typed.
    await sweepCreatedSince(startedAt)
    await app.close()
    await prisma.$disconnect()
  })

  it('1 · requestor creates a ship-to and a request against a real catalogue item', async () => {
    const shipTo = await http
      .post('/api/customers/ship-to')
      .set(as(REQUESTOR))
      .send({
        customerId,
        partyType: 'Customer',
        name: 'AIIMS Delhi — Dept. of Biochemistry',
        addressLines: 'Nielsen Nagar',
        city: 'New Delhi',
        state: 'Delhi',
        pincode: '110029',
        gstin: '07ZZUCZ9158Z1Z7',
      })
      .expect(201)

    shipToId = shipTo.body.id
    // Place of supply derives from the GSTIN, not from the typed state name.
    expect(shipTo.body.stateCode).toBe('07')

    const created = await http
      .post('/api/requests')
      .set(as(REQUESTOR))
      .send({
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId,
        shipToAddressId: shipToId,
        shipToPartyType: 'Customer',
        endUserLocation: 'Dept. of Biochemistry, New Delhi',
        boxCount: 2,
        approxWeightKg: 34,
        remarks: 'e2e',
        lines: [{ productId, quantityRequested: 1, preferredAssetId: assetId }],
      })
      .expect(201)

    requestId = created.body.id
    expect(created.body.requestRef).toMatch(/^REQ-\d{4}-\d{5}$/)
    expect(created.body.status).toBe('DRAFT')
  })

  it('1b · the slots a booking picks from carry a city, never a serial', async () => {
    const slots = await http
      .get(`/api/products/${productId}/slots?city=New%20Delhi&stateCode=07`)
      .set(as(REQUESTOR))
      .expect(200)

    const mine = slots.body.slots.find((s: { slotId: string }) => s.slotId === assetId)
    expect(mine).toBeTruthy()
    expect(mine.city).toBeTruthy()
    /**
     * A unit on the shelf carries no date, and saying so is the point.
     *
     * It used to show today plus the purpose's allowance, which was a promise
     * about a demo that has not started. Only a unit already in the field has a
     * date worth quoting — the statutory wall its case is running against, which
     * does not reset when the instrument moves to the next customer.
     */
    expect(mine.inField).toBe(false)
    expect(mine.returnBy).toBeNull()
    // The wire shape must not leak what the requestor is not shown.
    expect(JSON.stringify(slots.body)).not.toContain('serialNumber')
    expect(JSON.stringify(slots.body)).not.toMatch(/"holder|customer/i)
  })

  it('1a · a booking addressed to the warehouse is refused — home is a return, not a request', async () => {
    /**
     * The SAP master carries Acme's own Chennai site as ordinary customer
     * rows. Pick one of those as the destination and the old rule derived
     * FORWARD, because the name did not match the location's; the new one
     * recognises the registration and refuses the booking outright, saying
     * where the return actually lives.
     */
    const origin = await prisma.location.findFirstOrThrow({ where: { isOriginWarehouse: true } })
    const asCustomer = await http
      .post('/api/customers/ship-to')
      .set(as(REQUESTOR))
      .send({
        partyType: 'Customer',
        name: 'KAVERI HOSPITAL',
        addressLines: 'Devaneri Village Rd, Sholavaram',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: origin.pincode,
        gstin: origin.gstin,
      })
      .expect(201)

    const refused = await http
      .post('/api/requests')
      .set(as(REQUESTOR))
      .send({
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        shipToAddressId: asCustomer.body.id,
        shipToPartyType: 'Customer',
        lines: [{ productId, quantityRequested: 1, preferredAssetId: assetId }],
      })
      .expect(409)
    expect(refused.body.code).toBe('RETURN_IS_NOT_A_BOOKING')
    expect(refused.body.message).toContain('Send it home')

    // A customer that merely *shares the warehouse's name* is a customer.
    const namesake = await http
      .post('/api/customers/ship-to')
      .set(as(REQUESTOR))
      .send({
        partyType: 'Customer',
        name: origin.name,
        addressLines: 'Somewhere else entirely',
        city: 'Pune',
        state: 'Maharashtra',
        pincode: '411001',
      })
      .expect(201)
    const allowed = await http
      .post('/api/requests')
      .set(as(REQUESTOR))
      .send({
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        shipToAddressId: namesake.body.id,
        shipToPartyType: 'Customer',
        // Tagged so afterAll sweeps it. This draft never becomes a case, so
        // removeCaseCompletely cannot reach it, and without the tag it was the
        // one row every run left behind.
        remarks: 'e2e',
        lines: [{ productId, quantityRequested: 1, preferredAssetId: assetId }],
      })
      .expect(201)
    expect(allowed.body.status).toBe('DRAFT')
  })

  it('2 · the document gate refuses submission and names every missing paper', async () => {
    const detail = await http.get(`/api/requests/${requestId}`).set(as(REQUESTOR)).expect(200)

    /**
     * AUTH_FORM is deliberately absent.
     *
     * SCM-QR-011 asks for what this form already captures, field for field, so
     * requiring both was asking one person for the same facts twice — "it will
     * be a double work for them" (business review, 20 August). It is still
     * offered as an attachable paper and no longer blocks anything; the
     * printable review of the request stands in for it. The category-specific
     * papers below still gate, because those carry facts the form does not.
     */
    expect(detail.body.missingDocuments.map((d: { documentTypeCode: string }) => d.documentTypeCode).sort()).toEqual([
      'SALES_EVAL_AGREEMENT',
    ])

    const refused = await http.post(`/api/requests/${requestId}/submit`).set(as(REQUESTOR)).expect(422)
    expect(refused.body.message).toContain('Every paper this purpose requires')
  })

  it('3 · attaching real files satisfies the gate, and a tender document substitutes for the agreement', async () => {
    const attach = (code: string, name: string) =>
      http
        .post(`/api/requests/${requestId}/attachments`)
        .set(as(REQUESTOR))
        .field('documentTypeCode', code)
        .attach('file', Buffer.from(`%PDF-1.4 ${name}`), { filename: name, contentType: 'application/pdf' })
        .expect(201)

    const authForm = await attach('AUTH_FORM', 'authorisation.pdf')
    // Real bytes: hashed and sized, not a checkbox.
    expect(authForm.body.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(authForm.body.sizeBytes).toBeGreaterThan(0)

    await attach('CUSTOMER_REQUEST', 'customer-email.pdf')

    let detail = await http.get(`/api/requests/${requestId}`).set(as(REQUESTOR)).expect(200)
    expect(detail.body.missingDocuments.map((d: { documentTypeCode: string }) => d.documentTypeCode)).toEqual([
      'SALES_EVAL_AGREEMENT',
    ])

    // Category A takes the signed agreement OR a tender document.
    await attach('TENDER_DOCUMENT', 'tender.pdf')
    detail = await http.get(`/api/requests/${requestId}`).set(as(REQUESTOR)).expect(200)
    expect(detail.body.missingDocuments).toEqual([])

    const submitted = await http.post(`/api/requests/${requestId}/submit`).set(as(REQUESTOR)).expect(201)
    expect(submitted.body.status).toBe('SUBMITTED')

    // Submitting claims the unit softly: a REQUESTED hold with no expiry,
    // custody untouched — three other people could still claim the same one.
    const hold = await prisma.reservation.findFirst({ where: { demoRequestId: requestId, assetId } })
    expect(hold?.status).toBe('REQUESTED')
    expect(hold?.expiresAt).toBeNull()
    const custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('AVAILABLE')

    // And no return-by promise, deliberately. The 90 days a purpose allows
    // measure the demo, and the demo begins when the instrument is installed —
    // which is on the far side of an approval, a courier and an engineer.
    expect(submitted.body.returnByDate).toBeNull()
  })

  it('4 · a non-PDF-ish file type is refused', async () => {
    const refused = await http
      .post(`/api/requests/${requestId}/attachments`)
      .set(as(REQUESTOR))
      .field('documentTypeCode', 'AUTH_FORM')
      .attach('file', Buffer.from('MZ...'), { filename: 'thing.exe', contentType: 'application/x-msdownload' })
      // A file DIMS will not take is a bad request, not a conflict: nothing
      // about the state of the world disagrees with it. See `domain/codes.ts`.
      .expect(400)
    expect(refused.body.code).toBe('FILE_TYPE_REFUSED')
  })

  it('5 · a requestor cannot review — that is Sales Admin work', async () => {
    await http
      .post(`/api/requests/${requestId}/review`)
      .set(as(REQUESTOR))
      .send({ decision: 'PASS' })
      .expect(403)
  })

  it('6 · passing the review awards the unit and routes for approval in one act', async () => {
    // The panel shows the reviewer what the requestor never sees: the bound
    // serial, where it stands, and who else asked for it.
    const panel = await http.get(`/api/requests/${requestId}/review-panel`).set(as(SALES_ADMIN)).expect(200)
    expect(panel.body.lines[0].unit.assetId).toBe(assetId)
    expect(panel.body.readiness.everyLineHasHsnAndGst).toBe(true)

    const detail = await http.get(`/api/requests/${requestId}`).set(as(SALES_ADMIN)).expect(200)
    const attachmentIds = detail.body.attachments.map((a: { id: string }) => a.id)

    const passed = await http
      .post(`/api/requests/${requestId}/review`)
      .set(as(SALES_ADMIN))
      .send({ decision: 'PASS', validatedDocumentIds: attachmentIds })
      .expect(201)

    // Nothing rests at VALIDATED: the pass routed itself.
    expect(passed.body.routed).toBe(true)
    expect(passed.body.taskId).toBeTruthy()
    expect(passed.body.request.status).toBe('PENDING_APPROVAL')
    taskId = passed.body.taskId

    // The award is real now: the claim is the exclusive hold and custody moved.
    const hold = await prisma.reservation.findFirst({ where: { demoRequestId: requestId, assetId } })
    expect(hold?.status).toBe('ACTIVE')
    const status = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(status?.status).toBe('RESERVED')
  })

  it('7 · approving IS issuing — the challan, and only the challan', async () => {
    const queue = await http.get('/api/approvals').set(as(APPROVER)).expect(200)
    const mine = queue.body.find((t: { requestId: string }) => t.requestId === requestId)
    expect(mine).toBeTruthy()
    // The exposure line that does not exist in today's process.
    expect(mine.requestorExposure).toHaveProperty('openCases')

    const decided = await http
      .post(`/api/approvals/${taskId}/decide`)
      .set(as(APPROVER))
      .send({ decision: 'APPROVE' })
      .expect(201)
    expect(decided.body.decision).toBe('APPROVE')

    // The leg, the case and the number all came back with the decision.
    legId = decided.body.legId
    caseId = decided.body.caseId
    challanNumber = decided.body.challanNumber
    expect(decided.body.direction).toBe('FORWARD')
    expect(decided.body.caseRef).toMatch(/^CASE-\d{4}-\d{4}$/)
    expect(challanNumber).toMatch(/^(TST)?DEMO\/\d{3}\/\d{2}$/)

    const status = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(status?.status).toBe('COMMITTED')

    // Chennai (33) to Delhi (07) is inter-state: IGST, no CGST/SGST.
    const leg = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(leg?.status).toBe('CHALLAN_GENERATED')
    expect(Number(leg?.totalIgst)).toBeGreaterThan(0)
    expect(Number(leg?.totalCgst)).toBe(0)

    /**
     * And nothing else was drawn.
     *
     * Approving used to raise a carrier pickup sheet and an e-way bill request
     * as well, which claimed an authority DIMS does not have: the pickup is
     * booked in the carrier's own system and the e-way bill on the government
     * portal. Both come back as papers somebody uploads.
     */
    expect(leg?.pickupRequestedAt).toBeNull()
    expect(leg?.ewayBillRequestedAt).toBeNull()
    const documents = await prisma.generatedDocument.findMany({ where: { movementLegId: legId } })
    expect(documents.map((d) => d.documentTypeCode)).toEqual(['DELIVERY_CHALLAN'])

    // The case clock has NOT started — that waits for dispatch (C-12).
    const demoCase = await prisma.demoCase.findUnique({ where: { id: caseId } })
    expect(demoCase?.firstDispatchedAt).toBeNull()
  })

  it('8 · the same approval cannot be taken twice', async () => {
    const task = await prisma.approvalTask.findFirst({ where: { demoRequestId: requestId } })
    const again = await http
      .post(`/api/approvals/${task!.id}/decide`)
      .set(as(APPROVER))
      .send({ decision: 'REJECT', reason: 'changed my mind' })
      .expect(422)
    expect(again.body.message).toContain('already been decided')
  })

  it('9 · the emailed buttons land on a real page, and a used link says so', async () => {
    // The page is served by the API itself, outside /api, and renders without
    // a session — the token in the mail is the credential.
    const landing = await http.get('/approve?token=not-a-real-token').expect(200)
    expect(landing.headers['content-type']).toContain('text/html')
    expect(landing.text).toContain('not an approval')
    expect(landing.text).not.toContain('<script')
  })

  it('10 · the challan prints from its stored snapshot, lakh-grouped and inter-state', async () => {
    const printable = await http.get(`/api/legs/${legId}/challan.html`).set(as(SALES_ADMIN)).expect(200)
    expect(printable.text).toContain(challanNumber)
    expect(printable.text).toContain('IGST')
    expect(printable.text).toContain('Not for sale')
    expect(printable.text).not.toContain('<script')

    // The sheets DIMS used to draw for itself are not there to print, because
    // it no longer pretends to raise them. The routes stay for legs that were
    // stamped while it did.
    await http.get(`/api/legs/${legId}/pickup-request.html`).set(as(SALES_ADMIN)).expect(404)
    await http.get(`/api/legs/${legId}/ewb-request.html`).set(as(SALES_ADMIN)).expect(404)
  })

  it('11 · the pickup is recorded, the waybill slip uploaded, and the docket sent on purpose', async () => {
    /**
     * The pickup request first: the form that goes to Blue Dart to be given a
     * token. Drawn by DIMS with the desk's facts, sent by a person. A booking
     * without a token is refused — the waybill is not what the carrier hands
     * back at this point.
     */
    await http
      .post(`/api/legs/${legId}/pickup`)
      .set(as(SALES_ADMIN))
      .send({ carrierCode: 'BLUEDART', awbNumber: '69218400461' })
      .expect(400)

    const drawn = await http
      .post(`/api/legs/${legId}/pickup-form`)
      .set(as(SALES_ADMIN))
      .send({ boxCount: 2, approxWeightKg: 34, dispatchMode: 'AIR', pickupContactName: 'Murugan', pickupContactPhone: '9000000003' })
      .expect(201)
    expect(drawn.body.version).toBe(1)

    const form = await http.get(`/api/legs/${legId}/pickup-request.html`).set(as(SALES_ADMIN)).expect(200)
    expect(form.text).toContain('GGN835413')
    expect(form.text).toContain('Murugan')
    expect(form.text).toContain('By Air')
    expect(form.text).toContain('Boxes: 2 Weight – 34 KG')
    expect(form.text).not.toContain('<script')

    const withFacts = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(withFacts?.boxCount).toBe(2)
    expect(withFacts?.dispatchMode).toBe('AIR')
    expect(withFacts?.pickupRequestedAt).not.toBeNull()

    // Drawn again with a correction: a new version, the first kept as issued.
    const redrawn = await http
      .post(`/api/legs/${legId}/pickup-form`)
      .set(as(SALES_ADMIN))
      .send({ boxCount: 3 })
      .expect(201)
    expect(redrawn.body.version).toBe(2)
    const forms = await prisma.generatedDocument.findMany({
      where: { movementLegId: legId, documentTypeCode: 'CARRIER_PICKUP_REQUEST' },
      orderBy: { version: 'asc' },
    })
    expect(forms.map((f) => f.version)).toEqual([1, 2])
    expect(forms[1]!.supersedesId).toBe(forms[0]!.id)

    /*
     * And as the body of a mail, from the same snapshot — the latest. The
     * request goes to Blue Dart by mail, and a page that only printed had to
     * be retyped into one. The desk's to send; nobody else's to open.
     */
    const mail = await http.get(`/api/legs/${legId}/pickup-request/mail`).set(as(SALES_ADMIN)).expect(200)
    expect(mail.body.subject).toContain(challanNumber)
    expect(mail.body.body).toContain('Contact person: Murugan')
    expect(mail.body.body).toContain('Number, Approx. weight: Boxes: 3 Weight – 34 KG')
    expect(mail.body.html).toContain('<table role="presentation"')
    expect(mail.body.html).not.toContain('<script')
    await http.get(`/api/legs/${legId}/pickup-request/mail`).set(as(REQUESTOR)).expect(403)

    await http
      .post(`/api/legs/${legId}/pickup`)
      .set(as(SALES_ADMIN))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-400461', awbNumber: '69218400461' })
      .expect(201)

    const booked = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(booked?.awbNumber).toBe('69218400461')
    expect(booked?.carrierToken).toBe('BD-400461')
    expect(booked?.pickupRequestedAt).not.toBeNull()
    // And nothing has gone to anybody yet. The docket used to leave by itself
    // here, so the person who typed the waybill never saw what went out.
    expect(booked?.docketSentAt).toBeNull()

    // The slip the carrier sent back, uploaded against the movement.
    const slip = await http
      .post(`/api/legs/${legId}/attachments`)
      .set(as(SALES_ADMIN))
      .field('documentTypeCode', 'WAYBILL_SLIP')
      .attach('file', Buffer.from('%PDF-1.4 bluedart waybill'), {
        filename: 'bluedart-69218400461.pdf',
        contentType: 'application/pdf',
      })
      .expect(201)

    /**
     * This consignment is over the e-way threshold and there is no e-way bill
     * in the envelope — not even a number. That is a wall now, not a warning:
     * both legs of CASE-2026-0004 left on UAT with the paper attached after the
     * docket had gone, because pressing Send was the acknowledgement.
     */
    const short = await http
      .post(`/api/legs/${legId}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [slip.body.id] })
      .expect(409)
    expect(short.body.code).toBe('DOCKET_INCOMPLETE')
    expect(short.body.detail.warnings).toEqual(['EWAY_COPY_MISSING'])
    const waved = await http
      .post(`/api/legs/${legId}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [slip.body.id], acknowledge: ['EWAY_COPY_MISSING'] })
      .expect(409)
    expect(waved.body.detail.warnings).toEqual(['EWAY_COPY_MISSING'])

    const preview = await http
      .post(`/api/legs/${legId}/docket/preview`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [slip.body.id] })
      .expect(201)
    expect(preview.body.warnings).toEqual([expect.objectContaining({ code: 'EWAY_COPY_MISSING', blocking: true })])
    // And who it is going to, and why it is going there rather than to the
    // warehouse: the demo room has no mailbox on file.
    expect(preview.body.recipient.fallbackReason).toBe('WAREHOUSE_MAILBOX_MISSING')
    expect(preview.body.recipient.toName).toBeTruthy()

    // No wheels either, and the dispatch says which wall first.
    const noEway = await http.post(`/api/legs/${legId}/dispatch`).set(as(SALES_ADMIN)).send({}).expect(422)
    expect(noEway.body.message).toContain('e-way bill')

    /*
     * The number alone is taken (28-Sep-2026: Part B follows a day or two
     * later), a mistyped one is corrected by recording again, and a number
     * that is not one is refused.
     */
    const bare = await http
      .post(`/api/legs/${legId}/eway-bill`)
      .set(as(SALES_ADMIN))
      .field('ewayBillNumber', '381004988210')
      .expect(201)
    expect(bare.body).toMatchObject({ ewayBillNumber: '381004988210', attachment: null })
    const numberOnly = await http
      .post(`/api/legs/${legId}/docket/preview`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [slip.body.id] })
      .expect(201)
    expect(numberOnly.body.warnings).toEqual([expect.objectContaining({ code: 'EWAY_COPY_MISSING', blocking: false })])
    const garbled = await recordEway(legId, '38100498')
    expect(garbled.status).toBe(400)
    expect(garbled.body.code).toBe('EWAY_BILL_INVALID')

    const eway = await recordEway(legId, '381004988201')
    expect(eway.status).toBe(201)
    expect(eway.body).toMatchObject({ ewayBillNumber: '381004988201', attachment: { documentTypeCode: 'EWAY_BILL_PART_B' } })

    // Recording the number is when the portal actually gave us one; the correction says what it was.
    const recorded = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(recorded?.ewayBillRequestedAt).not.toBeNull()
    expect(recorded?.ewayBillNumber).toBe('381004988201')
    const corrected = await prisma.auditEvent.findFirst({
      where: { entityId: legId, action: 'EWAY_BILL_RECORDED', fieldName: 'ewayBillNumber', newValue: '381004988201' },
    })
    expect(corrected?.oldValue).toBe('381004988210')

    const sent = await http
      .post(`/api/legs/${legId}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [slip.body.id, eway.body.attachment.id] })
      .expect(201)
    expect(sent.body.resent).toBe(false)
    expect(sent.body.papers).toHaveLength(2)

    /**
     * What went, as a row. The manifest is what makes "sent with the docket"
     * a fact about a paper rather than a guess from a timestamp on the leg.
     */
    const manifest = await prisma.docketSend.findFirst({
      where: { movementLegId: legId },
      include: { papers: true },
    })
    // Nothing was waved through: the envelope carried what the box needs.
    expect(manifest?.acknowledged).toEqual([])
    expect(manifest?.papers.map((paper) => paper.attachmentId).sort()).toEqual(
      [slip.body.id, eway.body.attachment.id].sort(),
    )
    expect(manifest?.papers[0]?.sha256).toBeTruthy()

    const leg = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(leg?.docketSentAt).not.toBeNull()

    // The docket went out verbatim through the outbox — the requestor is the
    // SPOC of record, the words are stored rather than re-rendered at send
    // time, and the uploaded slip is named in them.
    const docket = await prisma.outboxMessage.findFirst({
      where: {
        messageType: 'NOTIFY',
        payload: { path: ['kind'], equals: 'DOCKET_SENT' },
        AND: [{ payload: { path: ['entityId'], equals: legId } }, { payload: { path: ['channel'], equals: 'EMAIL' } }],
      },
    })
    expect(docket).toBeTruthy()
    const payload = docket!.payload as { title: string; body: string; emails: string[] }
    expect(payload.title).toContain(challanNumber)
    expect(payload.body).toContain('69218400461')
    expect(payload.body).toContain('bluedart-69218400461.pdf')
    expect(payload.emails.join(', ')).toContain('@example.com')

    // A paper from somebody else's case cannot be smuggled into a docket.
    const foreign = await prisma.attachment.findFirst({
      where: { isDeleted: false, movementLeg: { demoCaseId: { not: caseId } } },
    })
    if (foreign) {
      const refused = await http
        .post(`/api/legs/${legId}/docket`)
        .set(as(SALES_ADMIN))
        .send({ attachmentIds: [foreign.id], acknowledge: ['EWAY_COPY_MISSING'] })
        .expect(409)
      expect(refused.body.code).toBe('PAPER_NOT_ON_THIS_CASE')
    }
  })

  /*
   * Murugan, on UAT: the person handing over the box was not at Acme, and
   * the docket could only go where DIMS decided. It goes where the sender
   * says now, and the record says it was readdressed.
   */
  it('11b · a docket goes to whoever the sender names, and says it was readdressed', async () => {
    const papers = await prisma.attachment.findMany({
      where: { movementLegId: legId, isDeleted: false, documentTypeCode: { in: ['WAYBILL_SLIP', 'EWAY_BILL_PART_B'] } },
      select: { id: true },
    })
    const envelope = papers.map((paper) => paper.id)

    const garbled = await http
      .post(`/api/legs/${legId}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: envelope, to: ['murugan at the carrier'] })
      .expect(400)
    expect(garbled.body.message).toBeTruthy()

    const sent = await http
      .post(`/api/legs/${legId}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: envelope, to: ['Murugan@Carrier-Desk.example'], cc: [REQUESTOR, 'MURUGAN@carrier-desk.example'] })
      .expect(201)
    expect(sent.body.resent).toBe(true)
    expect(sent.body.readdressed).toBe(true)
    // Once each, without case, and an address on both lines stays on To.
    expect(sent.body.recipients).toEqual(['murugan@carrier-desk.example', REQUESTOR])

    const latest = await prisma.docketSend.findFirst({ where: { movementLegId: legId }, orderBy: { sentAt: 'desc' } })
    expect(latest?.recipients).toEqual(['murugan@carrier-desk.example', REQUESTOR])
    const audit = await prisma.auditEvent.findFirst({
      where: { entityId: legId, action: 'DOCKET_RESENT' },
      orderBy: { occurredAt: 'desc' },
    })
    expect(JSON.parse(audit?.newValue ?? '{}')).toMatchObject({
      readdressed: true,
      recipients: ['murugan@carrier-desk.example', REQUESTOR],
    })
  })

  it('12 · with the e-way bill and the docket gone, a backdated dispatch starts the clock honestly', async () => {
    // Case Log India is asked once it is on its way, not while it is still at Chennai.
    const early = await http.post(`/api/legs/${legId}/service-call`).set(as(REQUESTOR)).send({}).expect(409)
    expect(early.body.code).toBe('CASE_LOG_NOT_YET')

    // The truck left yesterday; the recording happens today. The future is
    // refused, the past is honoured — including by the statutory clock.
    const future = new Date(Date.now() + 86_400_000).toISOString()
    const tooLate = await http
      .post(`/api/legs/${legId}/dispatch`)
      .set(as(SALES_ADMIN))
      .send({ at: future })
      // A date in the future is a bad request. See `domain/codes.ts`.
      .expect(400)
    expect(tooLate.body.code).toBe('FUTURE_DATE')

    const yesterday = new Date(Date.now() - 86_400_000)
    await http
      .post(`/api/legs/${legId}/dispatch`)
      .set(as(SALES_ADMIN))
      .send({ dispatchConfirmationRef: 'demo room email 12-Aug 08:12', at: yesterday.toISOString() })
      .expect(201)

    const demoCase = await prisma.demoCase.findUnique({ where: { id: caseId } })
    expect(demoCase?.firstDispatchedAt?.toISOString()).toBe(yesterday.toISOString())
    expect(demoCase?.statutoryDueDate).not.toBeNull()

    const detail = await http.get(`/api/cases/${caseId}`).set(as(SALES_ADMIN)).expect(200)
    expect(detail.body.caseClock.started).toBe(true)
    expect(detail.body.caseClock.limitDays).toBe(180)
  })

  it('12b · a second booking is approved from the emailed link alone, and the challan comes back on the page', async () => {
    // Another unit of the same product, booked by the requestor.
    const slots = await http
      .get(`/api/products/${productId}/slots?city=New%20Delhi&stateCode=07`)
      .set(as(REQUESTOR))
      .expect(200)
    const slot = slots.body.slots[0]
    expect(slot).toBeTruthy()

    const created = await http
      .post('/api/requests')
      .set(as(REQUESTOR))
      .send({
        categoryCode: 'B',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId,
        shipToAddressId: shipToId,
        shipToPartyType: 'Customer',
        remarks: 'e2e',
        lines: [{ productId, quantityRequested: 1, preferredAssetId: slot.slotId }],
      })
      .expect(201)
    tokenRequestId = created.body.id

    await http
      .post(`/api/requests/${tokenRequestId}/attachments`)
      .set(as(REQUESTOR))
      .field('documentTypeCode', 'AUTH_FORM')
      .attach('file', Buffer.from('%PDF-1.4 auth'), { filename: 'auth.pdf', contentType: 'application/pdf' })
      .expect(201)
    await http.post(`/api/requests/${tokenRequestId}/submit`).set(as(REQUESTOR)).expect(201)

    const detail = await http.get(`/api/requests/${tokenRequestId}`).set(as(SALES_ADMIN)).expect(200)
    await http
      .post(`/api/requests/${tokenRequestId}/review`)
      .set(as(SALES_ADMIN))
      .send({
        decision: 'PASS',
        validatedDocumentIds: detail.body.attachments.map((a: { id: string }) => a.id),
      })
      .expect(201)

    // The raw token exists only in the composed mail — read it off the outbox,
    // exactly where the transport will. The mail's envelope and nothing else:
    // the in-app row for the same notice is written without it.
    const envelopes = await prisma.outboxMessage.findMany({
      where: {
        messageType: 'NOTIFY',
        payload: { path: ['kind'], equals: 'APPROVAL_REQUESTED' },
        AND: [{ payload: { path: ['entityId'], equals: tokenRequestId } }],
      },
      orderBy: { createdAt: 'desc' },
    })
    const byChannel = (channel: string) =>
      envelopes.find((one) => (one.payload as { channel?: string }).channel === channel)?.payload as
        | { facts: { token?: string }; body: string }
        | undefined
    const token = byChannel('EMAIL')?.facts.token ?? ''
    expect(token).toBeTruthy()
    expect(byChannel('IN_APP')?.facts.token).toBeUndefined()
    expect(byChannel('IN_APP')?.body).not.toContain(token)

    // The landing page shows what is being decided, with no scripts and no
    // session; the POST decides it and hands back the challan number.
    const landing = await http.get(`/approve?token=${encodeURIComponent(token)}`).expect(200)
    expect(landing.text).toContain(created.body.requestRef)
    expect(landing.text).toContain('the challan is drawn now')

    const decided = await http
      .post('/approve')
      .type('form')
      .send({ token, decision: 'APPROVE' })
      .expect(201)
    expect(decided.text).toContain('is approved')
    expect(decided.text).toMatch(/DEMO\/\d{3}\/\d{2}/)

    const request = await prisma.demoRequest.findUnique({
      where: { id: tokenRequestId },
      include: { legs: true, demoCase: { select: { id: true } } },
    })
    tokenCaseId = request!.demoCase!.id
    expect(request!.status).toBe('APPROVED')
    expect(request!.legs[0]!.status).toBe('CHALLAN_GENERATED')
    expect(request!.legs[0]!.challanNumber).toBeTruthy()

    // Single-use: the same link now says it has been used.
    const again = await http.get(`/approve?token=${encodeURIComponent(token)}`).expect(200)
    expect(again.text).toContain('already been used')
  })

  it('13 · the case clock is write-once — a second dispatch cannot restart it', async () => {
    const demoCase = await prisma.demoCase.findUnique({ where: { id: caseId } })
    const original = demoCase!.firstDispatchedAt!

    // The database refuses, whatever the application does (C-12).
    await expect(
      prisma.demoCase.update({
        where: { id: caseId },
        data: { firstDispatchedAt: new Date('2027-01-01T00:00:00Z') },
      }),
    ).rejects.toThrow()

    const after = await prisma.demoCase.findUnique({ where: { id: caseId } })
    expect(after!.firstDispatchedAt!.toISOString()).toBe(original.toISOString())
  })

  it('14 · delivery is the receiver’s act, dated honestly, and never touches the case clock', async () => {
    const before = await prisma.demoCase.findUnique({ where: { id: caseId } })

    /**
      * A stranger cannot say somebody else's instrument arrived.
      *
      * 403 rather than 409: this is a permission, not a conflict with the
      * state of the thing. It is deliberately not a 404 either — by the time
      * somebody presses a button they are holding a screen that told them the
      * case was theirs, usually a stale tab, and "not found" would send them
      * hunting for a bug instead of telling them the truth.
      */
    const stranger = await http.post(`/api/legs/${legId}/deliver`).set(as(APPROVER)).send({}).expect(403)
    expect(stranger.body.code).toBe('NOT_YOUR_CASE')

    // It arrived twelve hours ago; the recording happens now. Before the
    // dispatch it followed would be refused.
    const tooEarly = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const refused = await http.post(`/api/legs/${legId}/deliver`).set(as(REQUESTOR)).send({ at: tooEarly }).expect(409)
    expect(refused.body.code).toBe('DATE_BEFORE_PREDECESSOR')

    /*
     * The arrival asks for the case log number too — optional, always. A
     * number is a logged call, so a call nobody recorded is stamped with it.
     */
    const arrivedAt = new Date(Date.now() - 12 * 3_600_000).toISOString()
    await http
      .post(`/api/legs/${legId}/deliver`)
      .set(as(REQUESTOR))
      .send({ at: arrivedAt, serviceCaseNumber: ' CL-2026-00481 ' })
      .expect(201)
    const numbered = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(numbered?.serviceCaseNumber).toBe('CL-2026-00481')
    expect(numbered?.caseLogRequestedAt).not.toBeNull()

    // Delivered is not installed, and the demo window has not opened: no due
    // date on the leg, no promise on the request.
    const delivered = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(delivered?.legDueDate).toBeNull()
    const stillWaiting = await prisma.demoRequest.findUnique({ where: { id: requestId } })
    expect(stillWaiting?.returnByDate).toBeNull()

    // A stranger cannot install somebody else's instrument either. This route
    // was open to anyone signed in.
    const notYours = await http.post(`/api/legs/${legId}/install`).set(as(APPROVER)).send({}).expect(403)
    expect(notYours.body.code).toBe('NOT_YOUR_CASE')

    // Nor can an installation predate the delivery it follows.
    const beforeArrival = new Date(Date.now() - 2 * 86_400_000).toISOString()
    const backwards = await http
      .post(`/api/legs/${legId}/install`)
      .set(as(REQUESTOR))
      .send({ at: beforeArrival })
      .expect(409)
    expect(backwards.body.code).toBe('DATE_BEFORE_PREDECESSOR')

    await http.post(`/api/legs/${legId}/install`).set(as(REQUESTOR)).expect(201)
    await http.post(`/api/legs/${legId}/in-use`).set(as(REQUESTOR)).expect(201)

    const leg = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(leg?.deliveredAt?.toISOString()).toBe(arrivedAt)

    /**
     * And now both promises exist, counted from the installation.
     *
     * Category A allows 90 days, but this case was dispatched with the
     * statutory wall already running, so the promise is whichever comes first —
     * the wall less its buffer, here.
     */
    expect(leg?.installedAt).not.toBeNull()
    expect(leg?.legDueDate).not.toBeNull()
    const promised = await prisma.demoRequest.findUnique({ where: { id: requestId } })
    expect(promised?.returnByDate).not.toBeNull()
    const wall = (await prisma.demoCase.findUnique({ where: { id: caseId } }))!.statutoryDueDate!
    expect(promised!.returnByDate!.getTime()).toBeLessThanOrEqual(wall.getTime())

    const after = await prisma.demoCase.findUnique({ where: { id: caseId } })
    expect(after!.firstDispatchedAt!.toISOString()).toBe(before!.firstDispatchedAt!.toISOString())
    expect(after!.grnAt).toBeNull()

    const status = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(status?.status).toBe('AT_DESTINATION')
  })

  it('15 · a claim on a unit mid-demo survives submit but the award refuses it', async () => {
    // The slots endpoint no longer offers the in-use unit at all.
    const slots = await http
      .get(`/api/products/${productId}/slots?city=New%20Delhi&stateCode=07`)
      .set(as(REQUESTOR))
      .expect(200)
    expect(slots.body.slots.map((s: { slotId: string }) => s.slotId)).not.toContain(assetId)

    // A body can still claim it — ids in a request body are claims, not facts.
    const other = await http
      .post('/api/requests')
      .set(as(REQUESTOR))
      .send({
        categoryCode: 'B',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId,
        shipToAddressId: shipToId,
        shipToPartyType: 'Customer',
        remarks: 'e2e',
        lines: [{ productId, quantityRequested: 1, preferredAssetId: assetId }],
      })
      .expect(201)

    const paper = await http
      .post(`/api/requests/${other.body.id}/attachments`)
      .set(as(REQUESTOR))
      .field('documentTypeCode', 'AUTH_FORM')
      .attach('file', Buffer.from('%PDF-1.4 auth'), { filename: 'auth.pdf', contentType: 'application/pdf' })
      .expect(201)

    // Submit succeeds — a soft claim blocks nobody and races nothing.
    await http.post(`/api/requests/${other.body.id}/submit`).set(as(REQUESTOR)).expect(201)

    // The award is where custody speaks: mid-demo is not free for anybody.
    const refused = await http
      .post(`/api/requests/${other.body.id}/review`)
      .set(as(SALES_ADMIN))
      .send({ decision: 'PASS', validatedDocumentIds: [paper.body.id] })
      .expect(409)

    expect(refused.body.code).toBe('ASSET_IN_USE')
    expect(refused.body.message).toContain('comes free when the holder says the demo is finished')
  })

  it('15a · one request cannot straddle two pickup points, and the way out copies itself', async () => {
    /**
     * Two units of the same product standing in different places is two
     * bookings, not one: one waybill, one docket, one person next to one box.
     * The refusal names both places, and the escape hatch is a copy.
     */
    const elsewhere = await prisma.demoAsset.findFirst({
      where: {
        productId,
        id: { not: assetId },
        isActive: true,
        serialNumber: { not: null },
        status: { status: 'AVAILABLE' },
      },
      include: { status: true },
    })
    if (!elsewhere) return

    // Stand it somewhere else: a regional office rather than the warehouse.
    const office = await prisma.location.findFirst({ where: { isOriginWarehouse: false } })
    const wasAt = elsewhere.status!.currentLocationId
    await prisma.assetStatus.update({
      where: { assetId: elsewhere.id },
      data: { currentLocationId: office!.id },
    })

    /**
     * The second line has to name a *different* unit standing in a *different*
     * place, or the request is refused for another reason first and this test
     * proves nothing.
     *
     * Both exclusions were missing, and it passed anyway for months because
     * the development database happened to sort a different serial first.
     * Against a freshly seeded one it picked the same unit twice and got
     * SAME_UNIT_TWICE — the right refusal for what it had actually built, and
     * not the one under test.
     */
    const home = await prisma.demoAsset.findFirst({
      where: {
        productId,
        id: { not: elsewhere.id },
        isActive: true,
        serialNumber: { not: null },
        status: { status: 'AVAILABLE', currentLocationId: { not: office!.id } },
      },
      orderBy: { serialNumber: 'asc' },
    })
    if (!home) return

    // Everything this test makes is a draft that never becomes a case, so
    // removeCaseCompletely cannot reach it. Collected here and taken away
    // below, or a fresh database grows three drafts per run.
    const drafts: string[] = []

    try {
      const split = await http
        .post('/api/requests')
        .set(as(REQUESTOR))
        .send({
          categoryCode: 'B',
          division: 'LSG',
          requestingFunction: 'Sales',
          customerId,
          shipToAddressId: shipToId,
          shipToPartyType: 'Customer',
          remarks: 'e2e',
          lines: [
            { productId, quantityRequested: 1, preferredAssetId: elsewhere.id },
            { productId, quantityRequested: 1, preferredAssetId: home.id },
          ],
        })
        .expect(201)
      drafts.push(split.body.id)

      await http
        .post(`/api/requests/${split.body.id}/attachments`)
        .set(as(REQUESTOR))
        .field('documentTypeCode', 'AUTH_FORM')
        .attach('file', Buffer.from('%PDF-1.4 auth'), { filename: 'auth.pdf', contentType: 'application/pdf' })
        .expect(201)

      const refused = await http.post(`/api/requests/${split.body.id}/submit`).set(as(REQUESTOR)).expect(409)
      expect(refused.body.code).toBe('ONE_PICKUP_LOCATION')
      // Both places named, so the reader knows which line to drop.
      expect(refused.body.message).toContain(office!.city)
      expect(refused.body.detail.places).toHaveLength(2)

      // The way out: a copy carrying everything except the lines — including
      // the paper, so nobody hunts for the PDF twice.
      const copy = await http.post(`/api/requests/${split.body.id}/clone`).set(as(REQUESTOR)).expect(201)
      drafts.push(copy.body.id)
      expect(copy.body.requestRef).not.toBe(split.body.requestRef)
      expect(copy.body.papersCopied).toBe(1)

      const copied = await http.get(`/api/requests/${copy.body.id}`).set(as(REQUESTOR)).expect(200)
      expect(copied.body.status).toBe('DRAFT')
      expect(copied.body.shipToAddressId).toBe(shipToId)
      expect(copied.body.clonedFromRequestId).toBe(split.body.id)
      // No lines: which units the second booking wants is the question it
      // exists to answer.
      expect(copied.body.lines).toHaveLength(0)
      expect(copied.body.attachments).toHaveLength(1)

      // And a draft can now be reopened: the projection carries what the form
      // needs to put itself back on the screen.
      const oneLine = await http
        .post('/api/requests')
        .set(as(REQUESTOR))
        .send({
          categoryCode: 'B',
          division: 'LSG',
          requestingFunction: 'Sales',
          customerId,
          shipToAddressId: shipToId,
          shipToPartyType: 'Customer',
          remarks: 'e2e',
          lines: [{ productId, quantityRequested: 1, preferredAssetId: home.id }],
        })
        .expect(201)
      drafts.push(oneLine.body.id)
      const resumable = await http.get(`/api/requests/${oneLine.body.id}`).set(as(REQUESTOR)).expect(200)
      expect(resumable.body.lines[0].productId).toBe(productId)
      expect(resumable.body.lines[0].slotId).toBe(home.id)
      expect(resumable.body.lines[0].pickedFrom.pickupLabel).toContain(',')
      // Still no serial anywhere in what the requestor is handed.
      expect(JSON.stringify(resumable.body.lines)).not.toContain(home.serialNumber)
    } finally {
      await prisma.assetStatus.update({
        where: { assetId: elsewhere.id },
        data: { currentLocationId: wasAt },
      })
      for (const id of drafts) await removeRequestCompletely(id)
    }
  })

  it('15b · the return walks paper-then-movement: raised bare, papered, picked up, dispatched, received, closed', async () => {
    /**
     * The holder finishes. Nothing moves, no destination is chosen — and
     * because this instrument was installed, the de-installation is asked for
     * in the same act rather than waiting for somebody to remember.
     */
    const released = await http
      .post(`/api/legs/${legId}/release`)
      .set(as(REQUESTOR))
      .send({ note: 'Boxed at reception' })
      .expect(201)
    expect(released.body.deInstallationRequested).toBe(true)

    const asked = await prisma.movementLeg.findUnique({ where: { id: legId } })
    expect(asked?.deInstallRequestedAt).not.toBeNull()
    expect(asked?.deInstalledAt).toBeNull()
    // Asking Case Log India is logging the call, so nobody is offered to book it again.
    expect(asked?.deInstallCaseLogRequestedAt).not.toBeNull()

    // And the ask went out, worded as the case-log mail it has to be.
    const deInstallMail = await prisma.outboxMessage.findFirst({
      where: {
        messageType: 'NOTIFY',
        payload: { path: ['kind'], equals: 'DEINSTALL_REQUESTED' },
        AND: [{ payload: { path: ['entityId'], equals: legId } }],
      },
    })
    expect(deInstallMail).toBeTruthy()
    expect((deInstallMail!.payload as { emails: string[] }).emails.join(', ')).toContain('caselog')

    /**
     * The return is raised by Sales Admin, and only by them.
     *
     * A requestor never starts a movement — they say the demo is finished and
     * where it should go, and the desk that books every collection takes it
     * from there. Sending it home picks no destination, which is why this used
     * to be the holder's; it is still a truck, a challan and a slot somebody
     * may be waiting for.
     *
     * With no papers and no de-installation, the intent is still never
     * blocked: the challan is attempted in the same act and the blocker is
     * named, not thrown.
     */
    await http.post(`/api/legs/${legId}/request-return`).set(as(REQUESTOR)).expect(403)

    const raised = await http.post(`/api/legs/${legId}/request-return`).set(as(SALES_ADMIN)).expect(201)
    const returnLegId = raised.body.returnLegId as string
    expect(raised.body.direction).toBe('RETURN')
    expect(raised.body.challanNumber).toBeNull()
    expect(raised.body.challanBlockedOn).toContain('Field service report')

    // The warehouse ship-to says which location it is, so the direction no
    // longer hangs on the spelling of a name.
    const home = await prisma.movementLeg.findUniqueOrThrow({
      where: { id: returnLegId },
      include: { shipToAddress: true, demoCase: { select: { originLocationId: true } } },
    })
    expect(home.shipToAddress?.locationId).toBe(home.demoCase.originLocationId)
    expect(home.shipToAddress?.partyType).toBe('ACME')

    /**
     * And the booking is finished with, right there.
     *
     * The requestor is storing the instrument now, not borrowing it: their
     * clock stops and their queue clears, while the case stays open because the
     * statutory clock has not stopped and Sales Admin owns the trip home.
     */
    const fulfilled = await prisma.demoRequest.findUnique({ where: { id: requestId } })
    expect(fulfilled?.status).toBe('FULFILLED')
    expect(fulfilled?.fulfilledAt).not.toBeNull()
    const stillOpen = await prisma.demoCase.findUnique({ where: { id: caseId } })
    expect(stillOpen?.status).not.toBe('CLOSED')
    expect(stillOpen?.grnAt).toBeNull()

    // Papers land against whichever leg they belong to: the de-installation
    // report against the forward leg the engineer visited, Part B against the
    // movement it is the vehicle for.
    const attach = (code: string, name: string, onLeg: string = legId) =>
      http
        .post(`/api/legs/${onLeg}/attachments`)
        .set(as(SALES_ADMIN))
        .field('documentTypeCode', code)
        .attach('file', Buffer.from(`%PDF-1.4 ${name}`), { filename: name, contentType: 'application/pdf' })
        .expect(201)

    // One paper in: still blocked, still standing, still honest.
    await attach('FSR_DEINSTALL', 'fsr.pdf')
    let returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId } })
    expect(returnLeg?.status).toBe('RETURN_REQUESTED')

    /**
     * Both papers in, and it is *still* blocked — because the instrument is
     * physically still in the customer's rack. The report and the engineer are
     * two different obligations, and only one of them can be satisfied by a PDF.
     */
    await attach('CUSTOMER_FEEDBACK', 'feedback.pdf')
    returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId } })
    expect(returnLeg?.status).toBe('RETURN_REQUESTED')

    const notOut = await http.post(`/api/legs/${returnLegId}/return-challan`).set(as(SALES_ADMIN)).expect(409)
    expect(notOut.body.code).toBe('NOT_DEINSTALLED')

    /**
     * The engineer has been. Recording it is the holder's act — they are
     * standing next to it — and the challan draws itself off the back of it,
     * paper only: the rates are the forward challan's rates of record, and
     * nothing has moved.
     */
    await http.post(`/api/legs/${legId}/de-install`).set(as(REQUESTOR)).send({}).expect(201)
    returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId }, include: { lines: true } as never })
    expect(returnLeg?.status).toBe('CHALLAN_GENERATED')
    expect(returnLeg?.challanNumber).toMatch(/^(TST)?RET\/\d{3}\/\d{2}$/)
    expect(returnLeg?.dispatchedAt).toBeNull()
    // A challan is paper. Nothing has been asked of a carrier yet.
    expect(returnLeg?.pickupRequestedAt).toBeNull()
    const forwardLines = await prisma.movementLegLine.findMany({ where: { movementLegId: legId } })
    const returnLines = await prisma.movementLegLine.findMany({ where: { movementLegId: returnLegId } })
    expect(returnLines[0]?.hsnCode).toBe(forwardLines[0]?.hsnCode)
    expect(returnLines[0]?.gstRate.toString()).toBe(forwardLines[0]?.gstRate.toString())

    let custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('AT_DESTINATION')

    // Pickup booked with the carrier, and recorded here.
    await http
      .post(`/api/legs/${returnLegId}/pickup`)
      .set(as(SALES_ADMIN))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-400555', awbNumber: '69218400555' })
      .expect(201)
    returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId } })
    expect(returnLeg?.docketSentAt).toBeNull()

    // Over the threshold on the way back too: no e-way bill, no wheels. It is
    // asked for first because the docket is what carries it.
    const refused = await http.post(`/api/legs/${returnLegId}/dispatch`).set(as(SALES_ADMIN)).send({}).expect(422)
    expect(refused.body.message).toContain('e-way bill')
    const returnEway = await recordEway(returnLegId, '381004988777')
    expect(returnEway.status).toBe(201)

    // Recording the number is when the portal actually gave us one.
    returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId } })
    expect(returnLeg?.ewayBillRequestedAt).not.toBeNull()

    /**
     * And still the box does not move, because nobody has been told.
     *
     * A dispatch recorded before the docket went out means a courier arriving
     * at a lab whose staff had never heard of the pickup — the exact scramble
     * this system exists to end.
     */
    const noDocket = await http.post(`/api/legs/${returnLegId}/dispatch`).set(as(SALES_ADMIN)).send({}).expect(422)
    expect(noDocket.body.message).toContain('Send the docket first')

    /*
     * The way home is over the threshold too. With the number recorded, an
     * envelope without the bill's paper says so and may still go (28-Sep-2026:
     * Part B follows the number); with the bill in it, the missing slip is the
     * one warning left to decide about.
     */
    const withoutPaper = await http
      .post(`/api/legs/${returnLegId}/docket/preview`)
      .set(as(SALES_ADMIN))
      .send({})
      .expect(201)
    expect(withoutPaper.body.warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'EWAY_COPY_MISSING', blocking: false })]),
    )
    await http
      .post(`/api/legs/${returnLegId}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [returnEway.body.attachment.id], acknowledge: ['WAYBILL_SLIP_MISSING'] })
      .expect(201)
    returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId } })
    expect(returnLeg?.docketSentAt).not.toBeNull()

    // One dispatch door, and the leg's own direction picks the row.
    await http.post(`/api/legs/${returnLegId}/dispatch`).set(as(SALES_ADMIN)).send({}).expect(201)
    returnLeg = await prisma.movementLeg.findUnique({ where: { id: returnLegId } })
    expect(returnLeg?.status).toBe('RETURN_IN_TRANSIT')
    expect(returnLeg?.dispatchedAt).not.toBeNull()
    custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('IN_TRANSIT_IN')

    /*
     * The GRN wants the journey's own papers, and refuses by name without them.
     *
     * It is the last thing anybody records about a movement and the moment the
     * statutory clock stops, so it is the last chance to notice that the slip
     * the pickup person handed over was never filed.
     */
    const bare = await http
      .post(`/api/legs/${returnLegId}/grn`)
      .set(as(SALES_ADMIN))
      .send({ grnEvidenceRef: 'DIMS/GRN/2026/e2e1', grnVerificationResult: 'RECEIVED_INTACT' })
      .expect(422)
    expect(bare.body.message).toContain('waybill slip')
    await attach('WAYBILL_SLIP', 'waybill-slip.pdf', returnLegId)

    // The e-way bill is already on file as its Part B, attached above. Asking
    // for the copy as well would be asking for the same paper twice.

    /*
     * GRN stops the clock, puts the unit back in stock, and closes the case.
     *
     * Closure is still gated on the category's return papers — they are all in
     * by this point in the walk. A case that was finished in every sense used
     * to sit received-but-not-closed waiting for somebody to press a button
     * that could not refuse, and "what is still out" was wrong for as long as
     * that took. 15b2 below is the other half: a case still owing a paper
     * stays open.
     */
    await http
      .post(`/api/legs/${returnLegId}/grn`)
      .set(as(SALES_ADMIN))
      .send({ grnEvidenceRef: 'DIMS/GRN/2026/e2e1', grnVerificationResult: 'RECEIVED_INTACT' })
      .expect(201)
    const demoCase = await prisma.demoCase.findUnique({ where: { id: caseId } })
    expect(demoCase?.grnAt).not.toBeNull()
    expect(demoCase?.status).toBe('CLOSED')
    expect(demoCase?.closedAt).not.toBeNull()
    custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('AVAILABLE')

    // And it is closed once. Pressing the button afterwards says so.
    const again = await http.post(`/api/cases/${caseId}/close`).set(as(SALES_ADMIN)).expect(409)
    expect(again.body.code).toBe('ALREADY_CLOSED')

    // The close is on the record as its own event, not folded into the GRN.
    const events = await prisma.caseEvent.findMany({ where: { demoCaseId: caseId, eventType: 'CASE_CLOSED' } })
    expect(events).toHaveLength(1)
  })

  /**
   * The other half of the rule above.
   *
   * Closing on the GRN is only right where closing is legal. A case whose
   * category still wants an engineer's report is not finished because a box
   * arrived, and that queue is worth working — so the GRN stops the clock,
   * puts the unit back in stock, and leaves the case open with a sentence
   * saying why.
   *
   * Built rather than walked: this is one branch, and walking a second
   * booking end to end to reach it would test the nine steps before it again.
   */
  it('15b2 · a case that still owes a paper is received, not closed', async () => {
    // Cleared first, not only afterwards: a run that fails anywhere below
    // would otherwise leave the reference behind and the next run could not
    // create it at all.
    const stale = await prisma.demoCase.findUnique({ where: { caseRef: `${TEST_PREFIX}CASE-OWING` } })
    if (stale) await removeCaseCompletely(stale.id)

    const walked = await prisma.demoCase.findUniqueOrThrow({ where: { id: caseId } })
    const owing = await prisma.demoCase.create({
      data: {
        caseRef: `${TEST_PREFIX}CASE-OWING`,
        categoryCode: 'A',
        division: walked.division,
        status: 'OPEN',
        assetId,
        requestorUserId: walked.requestorUserId,
        originLocationId: walked.originLocationId,
        statutoryDueDate: new Date(Date.now() + 90 * 86_400_000),
      },
    })
    const shipTo = await prisma.movementLeg.findFirstOrThrow({
      where: { demoCaseId: caseId },
      select: { shipToAddressId: true, issuerGstin: true, placeOfSupplyState: true, placeOfSupplyCode: true },
    })
    const homeward = await prisma.movementLeg.create({
      data: {
        demoCaseId: owing.id,
        legSequence: 1,
        direction: 'RETURN',
        status: 'RETURN_IN_TRANSIT',
        consignerPartyName: 'A customer',
        ...shipTo,
      },
    })

    // The journey's own papers, so the gate above is not what this is about.
    await http
      .post(`/api/legs/${homeward.id}/attachments`)
      .set(as(SALES_ADMIN))
      .field('documentTypeCode', 'WAYBILL_SLIP')
      .attach('file', Buffer.from('%PDF-1.4 slip'), { filename: 'slip.pdf', contentType: 'application/pdf' })
      .expect(201)

    await http
      .post(`/api/legs/${homeward.id}/grn`)
      .set(as(SALES_ADMIN))
      .send({ grnEvidenceRef: 'DIMS/GRN/2026/owing', grnVerificationResult: 'RECEIVED_INTACT' })
      .expect(201)

    const after = await prisma.demoCase.findUniqueOrThrow({ where: { id: owing.id } })
    expect(after.grnAt).not.toBeNull()
    expect(after.status).toBe('OPEN')
    expect(after.closedAt).toBeNull()

    // And pressing the button says which paper, rather than nothing happening.
    const refused = await http.post(`/api/cases/${owing.id}/close`).set(as(SALES_ADMIN)).expect(409)
    expect(refused.body.code).toBe('CLOSURE_EVIDENCE_INCOMPLETE')

    await removeCaseCompletely(owing.id)
  })

  it('15c · the system raises the return itself when the statutory wall is close — once, and only once', async () => {
    // Put the second case out in the field the normal way.
    const request = await prisma.demoRequest.findUnique({
      where: { id: tokenRequestId },
      include: { legs: { where: { status: 'CHALLAN_GENERATED' } } },
    })
    const leg = request!.legs[0]!
    await http
      .post(`/api/legs/${leg.id}/pickup`)
      .set(as(SALES_ADMIN))
      .send({ carrierCode: 'BLUEDART', carrierToken: 'BD-400900', awbNumber: '69218400900' })
      .expect(201)
    // Over the threshold: the e-way bill with its paper, and the paper in the envelope.
    const eway = await recordEway(leg.id, '381004988900')
    expect(eway.status).toBe(201)
    await http
      .post(`/api/legs/${leg.id}/docket`)
      .set(as(SALES_ADMIN))
      .send({ attachmentIds: [eway.body.attachment.id], acknowledge: ['WAYBILL_SLIP_MISSING'] })
      .expect(201)
    await http.post(`/api/legs/${leg.id}/dispatch`).set(as(SALES_ADMIN)).send({}).expect(201)
    await http.post(`/api/legs/${leg.id}/deliver`).set(as(REQUESTOR)).send({}).expect(201)

    // Move its wall to five days out. The write-once trigger guards the
    // clock's start, not the due date — and this is a test's shortcut for
    // five months passing.
    await prisma.demoCase.update({
      where: { id: tokenCaseId },
      data: { statutoryDueDate: new Date(Date.now() + 5 * 86_400_000) },
    })

    await http.post('/api/admin/jobs/auto-return/run').set(as(SALES_ADMIN)).expect(201)

    const afterFirst = await prisma.movementLeg.findMany({
      where: { demoCaseId: tokenCaseId, direction: 'RETURN' },
    })
    expect(afterFirst).toHaveLength(1)
    // Category B demands the FSR before the challan, so the raised return
    // stands at RETURN_REQUESTED with the paper as its named blocker.
    expect(afterFirst[0]!.status).toBe('RETURN_REQUESTED')

    // The clock signs its work.
    const event = await prisma.legEvent.findFirst({
      where: { movementLegId: afterFirst[0]!.id, eventType: 'LEG_CREATED' },
    })
    expect(event?.actorUserId).toBe('system:auto-return')

    // Idempotent: the return leg itself is what stops a second raise.
    await http.post('/api/admin/jobs/auto-return/run').set(as(SALES_ADMIN)).expect(201)
    const afterSecond = await prisma.movementLeg.findMany({
      where: { demoCaseId: tokenCaseId, direction: 'RETURN' },
    })
    expect(afterSecond).toHaveLength(1)

    // One mail, not two: the second sweep raised nothing, so it told nobody.
    const told = await prisma.outboxMessage.findMany({
      where: {
        messageType: 'NOTIFY',
        payload: { path: ['kind'], equals: 'AUTO_RETURN_RAISED' },
        AND: [
          { payload: { path: ['entityId'], equals: tokenCaseId } },
          { payload: { path: ['channel'], equals: 'EMAIL' } },
        ],
      },
    })
    expect(told).toHaveLength(1)
    const facts = (told[0]!.payload as { facts: { stillMissing: string } }).facts
    expect(facts.stillMissing).toContain('Field service report')
  })

  it('15d · a unit whose return is only on paper can still be taken from where it stands', async () => {
    /**
     * The situation 15c just created: a return raised by the clock, blocked on
     * its paperwork, and the instrument standing in a lab in Delhi waiting for
     * a courier that has not been booked. Another customer in Delhi wants that
     * instrument, and sending it to Chennai and back first is a fortnight and
     * two freight bills for nothing.
     *
     * So it stays bookable from where it stands, and awarding it cancels the
     * return: the RET number is burnt and its document kept as issued, and the
     * holder goes back to holding it so the new booking can adopt the case.
     */
    const secondCase = await prisma.demoCase.findUnique({ where: { id: tokenCaseId } })
    const unit = secondCase!.assetId
    const onPaper = await prisma.movementLeg.findFirst({
      where: { demoCaseId: tokenCaseId, direction: 'RETURN' },
      orderBy: { legSequence: 'desc' },
    })
    expect(onPaper?.status).toBe('RETURN_REQUESTED')

    const heldBefore = await prisma.movementLeg.findFirst({
      where: { demoCaseId: tokenCaseId, direction: 'FORWARD', status: 'RETURN_LEG_RAISED' },
    })
    expect(heldBefore).toBeTruthy()

    // It is offered, and offered as standing in the field rather than at home.
    const slots = await http
      .get(`/api/products/${productId}/slots?city=New%20Delhi&stateCode=07`)
      .set(as(REQUESTOR))
      .expect(200)
    const standing = slots.body.slots.find((sl: { slotId: string }) => sl.slotId === unit)
    expect(standing).toBeTruthy()
    expect(standing.inField).toBe(true)

    const third = await http
      .post('/api/requests')
      .set(as(REQUESTOR))
      .send({
        categoryCode: 'B',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId,
        shipToAddressId: shipToId,
        shipToPartyType: 'Customer',
        remarks: 'e2e',
        lines: [{ productId, quantityRequested: 1, preferredAssetId: unit }],
      })
      .expect(201)

    const paper = await http
      .post(`/api/requests/${third.body.id}/attachments`)
      .set(as(REQUESTOR))
      .field('documentTypeCode', 'AUTH_FORM')
      .attach('file', Buffer.from('%PDF-1.4 auth'), { filename: 'auth.pdf', contentType: 'application/pdf' })
      .expect(201)

    await http.post(`/api/requests/${third.body.id}/submit`).set(as(REQUESTOR)).expect(201)
    await http
      .post(`/api/requests/${third.body.id}/review`)
      .set(as(SALES_ADMIN))
      .send({ decision: 'PASS', validatedDocumentIds: [paper.body.id] })
      .expect(201)

    // The return is cancelled, and its number is burnt rather than reused.
    const cancelled = await prisma.movementLeg.findUnique({ where: { id: onPaper!.id } })
    expect(cancelled?.status).toBe('CANCELLED')

    // The holder is the holder again — which is what lets the new booking adopt
    // the case rather than opening a second one on the same instrument.
    const reinstated = await prisma.movementLeg.findUnique({ where: { id: heldBefore!.id } })
    expect(reinstated?.status).toBe('RELEASED')

    /**
     * And the instrument never pretended to be back at Chennai.
     *
     * This is the bug the reinstatement exists to prevent: cancelling a return
     * used to release the forward movement's reservation, and custody was
     * handed back against a leg that had not moved — so a unit standing in a
     * Delhi lab read as AVAILABLE on the Chennai shelf.
     */
    const custody = await prisma.assetStatus.findUnique({ where: { assetId: unit } })
    expect(custody?.status).not.toBe('AVAILABLE')
    expect(custody?.currentCaseId).toBe(tokenCaseId)
  })

  it('15d2 · an onward leg cancelled at the desk hands the instrument back to its holder', async () => {
    /**
     * The mirror of 15d. The third booking is approved, so an onward leg now
     * supersedes the holder's — and then the desk cancels it before anything
     * moves. The holder's leg has to come back to RELEASED and the instrument
     * has to stay where it is. Cancelling an onward leg used to leave the
     * holder's leg stranded at ONWARD_LEG_RAISED with no live leg on the case,
     * and marked the unit available at Chennai while it stood in Delhi.
     */
    const third = await prisma.demoRequest.findFirst({
      where: { demoCaseId: tokenCaseId, isOnwardLeg: true, status: 'PENDING_APPROVAL' },
      orderBy: { createdAt: 'desc' },
    })
    expect(third).toBeTruthy()
    const queue = await http.get('/api/approvals').set(as(APPROVER)).expect(200)
    const task = queue.body.find((t: { requestId: string }) => t.requestId === third!.id)
    expect(task).toBeTruthy()
    const decided = await http
      .post(`/api/approvals/${task.taskId ?? task.id}/decide`)
      .set(as(APPROVER))
      .send({ decision: 'APPROVE' })
      .expect(201)
    const onwardLegId = decided.body.legId as string
    expect(decided.body.direction).toBe('FORWARD')

    const holderLeg = await prisma.movementLeg.findFirst({
      where: { demoCaseId: tokenCaseId, direction: 'FORWARD', status: 'ONWARD_LEG_RAISED' },
      orderBy: { legSequence: 'desc' },
    })
    expect(holderLeg).toBeTruthy()

    const cancelled = await http
      .post(`/api/legs/${onwardLegId}/cancel`)
      .set(as(SALES_ADMIN))
      .send({ reasonCode: 'DEMO_DEFERRED', note: 'Wrong destination, raised in error', externalCancellationsDone: true })
      .expect(201)
    expect(cancelled.body.status ?? 'CANCELLED').toBe('CANCELLED')

    const back = await prisma.movementLeg.findUnique({ where: { id: holderLeg!.id } })
    expect(back?.status).toBe('RELEASED')
    const gone = await prisma.movementLeg.findUnique({ where: { id: onwardLegId } })
    expect(gone?.status).toBe('CANCELLED')
    // The number is burnt, not reused, and the document stays as issued.
    expect(gone?.challanNumber).toBeTruthy()

    const secondCase = await prisma.demoCase.findUnique({ where: { id: tokenCaseId } })
    const custody = await prisma.assetStatus.findUnique({ where: { assetId: secondCase!.assetId } })
    expect(custody?.status).not.toBe('AVAILABLE')
    expect(custody?.currentCaseId).toBe(tokenCaseId)
  })

  it('15e · a cancellation asked for after the wheels is answered, not argued about', async () => {
    /**
     * The requestor cannot un-dispatch an instrument, so past the wheels all
     * they can do is ask — and Sales Admin has exactly two honest answers.
     * Nothing moves on the strength of the ask itself.
     */
    const live = await prisma.movementLeg.findFirst({
      where: { demoCaseId: tokenCaseId, direction: 'FORWARD', deliveredAt: { not: null } },
      orderBy: { legSequence: 'desc' },
    })
    if (!live) return

    const asked = await http
      .post(`/api/legs/${live.id}/cancellation-request`)
      .set(as(REQUESTOR))
      .send({ note: 'The customer postponed the trial to November' })
      .expect(201)
    expect(asked.body.cancellationRequestedAt).toBeTruthy()

    // Asking twice is refused: one ask is the whole point of an ask.
    const again = await http
      .post(`/api/legs/${live.id}/cancellation-request`)
      .set(as(REQUESTOR))
      .send({})
      .expect(409)
    expect(again.body.code).toBe('ALREADY_ASKED')

    // The board carries it, with the words the requestor used.
    const board = await http.get('/api/admin/follow-ups').set(as(SALES_ADMIN)).expect(200)
    const row = board.body.rows.find((r: { caseId: string }) => r.caseId === tokenCaseId)
    expect(row?.cancellationRequestedAt).toBeTruthy()
    expect(row?.cancellationNote).toContain('postponed')

    /**
     * Sales Admin answers it with one of exactly two movements. This instrument
     * is already free to move where it stands — 15d left it there — so the
     * answer that means anything is bringing it home.
     */
    const home = await http.post(`/api/legs/${live.id}/request-return`).set(as(SALES_ADMIN)).expect(201)
    expect(home.body.direction).toBe('RETURN')

    /**
     * And the instrument did not teleport. "Available at the origin" is what a
     * completed return produces, never a state anybody declares — until the GRN
     * it is still standing in a lab in Delhi.
     */
    const secondCase = await prisma.demoCase.findUnique({ where: { id: tokenCaseId } })
    const custody = await prisma.assetStatus.findUnique({ where: { assetId: secondCase!.assetId } })
    expect(custody?.status).not.toBe('AVAILABLE')
    expect(secondCase?.grnAt).toBeNull()
  })

  it('15f · the case log is for the purposes that have one, composed as the call it is', async () => {
    /**
     * Case Log India is asked about an evaluation, either stand-by and a
     * tender — A, C, G and H — and either the requestor or Sales Admin can
     * raise it, because they read the same single record.
     */
    const early = await prisma.movementLeg.findFirst({
      where: { demoRequestId: requestId },
      orderBy: { legSequence: 'asc' },
    })
    if (!early) return

    // Composed from what is on file, addressed to Case Log India — and as the
    // call it is asked to be, not guessed from whether the demo was released.
    const composed = await http.get(`/api/legs/${early.id}/case-log-email`).set(as(REQUESTOR)).expect(200)
    expect(composed.body.email.to).toContain('caselog')
    const install = await http.get(`/api/legs/${early.id}/case-log-email?call=install`).set(as(REQUESTOR)).expect(200)
    expect(install.body.purpose).toBe('INSTALLATION')
    const takeOut = await http.get(`/api/legs/${early.id}/case-log-email?call=deinstall`).set(as(REQUESTOR)).expect(200)
    expect(takeOut.body.purpose).toBe('DE_INSTALLATION')

    // A purpose with no case log is not asked about, whoever asks.
    const other = await prisma.movementLeg.findFirst({
      where: { demoCase: { categoryCode: 'B', requests: { some: { remarks: 'e2e' } } }, direction: 'FORWARD' },
    })
    expect(other, 'the walk books a category B unit before this step').toBeTruthy()
    const refused = await http
      .post(`/api/legs/${other!.id}/service-call`)
      .set(as(SALES_ADMIN))
      .send({ serviceCaseNumber: 'CL-2026-NOPE' })
      .expect(409)
    expect(refused.body.code).toBe('CASE_LOG_NOT_NEEDED')
    await http.post(`/api/legs/${other!.id}/case-number`).set(as(SALES_ADMIN)).send({ serviceCaseNumber: 'X' }).expect(409)
  })

  it('16 · the audit trail records every statutory step, append-only', async () => {
    const events = await prisma.auditEvent.findMany({
      where: { entityId: { in: [requestId, legId] } },
      orderBy: { occurredAt: 'asc' },
    })
    const actions = events.map((e) => e.action)

    expect(actions).toContain('REQUEST_CREATED')
    expect(actions).toContain('DOCUMENT_ATTACHED')
    expect(actions).toContain('REQUEST_SUBMITTED')
    expect(actions).toContain('REQUEST_VALIDATED')
    expect(actions).toContain('REQUEST_APPROVED')
    expect(actions).toContain('CHALLAN_GENERATED')
    expect(actions).toContain('EWAY_BILL_RECORDED')
    expect(actions).toContain('CONFIRM_DISPATCH')

    // Every row names a person.
    expect(events.every((e) => !!e.actorName)).toBe(true)

    const challanEvent = events.find((e) => e.action === 'CHALLAN_GENERATED')
    expect(challanEvent?.newValue).toContain(challanNumber)
  })

  it('17 · this run drew its forward numbers without skipping one', async () => {
    const series = await prisma.numberingSeries.findUnique({ where: { seriesCode: 'DEMO_FWD' } })
    const report = await http
      .get(`/api/numbering/continuity?seriesCode=DEMO_FWD&periodKey=${series!.periodKey}`)
      .set(as(SALES_ADMIN))
      .expect(200)

    // Only the stretch this run is responsible for. Anything below where the
    // counter stood at the start belongs to whatever ran before it.
    const gapsWeCaused = (report.body.gaps as number[]).filter((n) => n >= seriesStartedAt)
    expect(gapsWeCaused).toEqual([])
    expect(report.body.issued).toBeGreaterThan(0)

    // The counter only ever moves forward, so no number can come round twice.
    expect(series!.nextValue).toBeGreaterThan(seriesStartedAt)
  })
})
