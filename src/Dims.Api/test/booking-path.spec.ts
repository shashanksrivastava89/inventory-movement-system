/**
 * The booking path Jorja could not finish, against the real API.
 *
 * His exploratory round on UAT stopped in four places: a request raised as
 * Jairaj was refused as somebody else's, the catalogue's kind chips answered
 * from the first 25 products, an onward move went invisible and was raised
 * over, and the docket for a box in Chennai reached a requestor in another
 * city. Each is held here where it happens — the API — not only in a screen.
 *
 * Its own bookings, walked by the scenario walker on units nothing has a
 * claim on, so the shared scenario world is left as it was.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { CasesService } from '../src/cases/cases.service'
import type { CurrentUser } from '../src/common/identity'
import { makeProduct, prisma, resetTestData, TEST_PREFIX } from './fixtures'
import { walkTo, type Booking, type Stop } from '../prisma/scenarios/journey'
import { findGround, findMatrixCast, type Ground } from '../prisma/scenarios/cast'
import type { Unit } from '../prisma/scenarios/catalogue'

const DESK = 'gogan.boylan@example.com'
const REQUESTOR = 'arjun.pike@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

/** The clock as the hourly job acts: `jobs.module.ts`'s own sentinel. */
const THE_CLOCK: CurrentUser = {
  id: 'system:auto-return',
  email: '',
  displayName: 'DIMS (auto-return)',
  division: null,
  roles: ['SALES_ADMIN'],
}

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
  await resetTestData()
  await app.close()
})

/** A unit nothing has a claim on, from the far end of the list. See `rollback.spec.ts`. */
async function unclaimedUnit(skip: readonly string[] = []): Promise<Unit> {
  const row = await prisma.demoAsset.findFirst({
    where: {
      id: { notIn: [...skip] },
      isActive: true,
      serialNumber: { not: null },
      // Never this file's own TEST- units, which sort last and look free.
      product: { hsnCode: { not: null }, gstRate: { not: null }, catalogueNumber: { not: { startsWith: TEST_PREFIX } } },
      status: { status: 'AVAILABLE', OR: [{ currentLocationId: ground.home.id }, { currentLocationId: null }] },
      reservations: { none: { status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } } },
    },
    orderBy: { serialNumber: 'desc' },
    select: { id: true, productId: true, serialNumber: true, description1: true },
  })
  if (!row?.productId) throw new Error('No unclaimed unit left to book. Reset the test database.')
  return { assetId: row.id, productId: row.productId, serialNumber: row.serialNumber ?? '', description: row.description1 ?? 'instrument' }
}

const taken: string[] = []
async function book(stop: Stop, name: string, owner = ground.cast.requestor): Promise<Booking> {
  const unit = await unclaimedUnit(taken)
  taken.push(unit.assetId)
  return walkTo({ http, ground, startedDaysAgo: 30 }, { scenario: name, stop, requestId: '', requestRef: '', unit, owner })
}

/** A request body the API will take, for the create rules below. */
async function draftBody(unit: Unit) {
  const shipTo = await http
    .post('/api/customers/ship-to')
    .set(as(REQUESTOR))
    .send({
      customerId: ground.customerId,
      partyType: 'Customer',
      name: ground.customerName,
      addressLines: 'Booking path address',
      city: 'New Delhi',
      state: 'Delhi',
      pincode: '110029',
      contactName: 'Dr Arvind Menon',
      contactPhone: '9812345678',
    })
    .expect(201)
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  return {
    categoryCode: 'A',
    division: 'LSG',
    requestingFunction: 'Sales',
    customerId: ground.customerId,
    shipToAddressId: shipTo.body.id as string,
    shipToPartyType: 'Customer',
    endUserLocation: 'Booking path',
    demoDate: day(3),
    expectedReturnDate: day(40),
    lines: [{ productId: unit.productId, quantityRequested: 1, preferredAssetId: unit.assetId }],
  }
}

describe('who a booking is for (note 9)', () => {
  /**
   * The refusal Jairaj met was right; what was wrong was the tab carrying
   * Jorja's "for whom" into Jairaj's booking. So the rule stays exactly
   * where it was, and a requestor raising their own booking names nobody.
   */
  it('refuses a requestor naming somebody else, and takes their own booking', async () => {
    const unit = await unclaimedUnit(taken)
    const body = await draftBody(unit)
    const gogan = await prisma.appUser.findUniqueOrThrow({ where: { email: DESK }, select: { id: true } })

    const refused = await http.post('/api/requests').set(as(REQUESTOR)).send({ ...body, requestorUserId: gogan.id })
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(refused.body.message).toContain('somebody else')

    const own = await http.post('/api/requests').set(as(REQUESTOR)).send(body).expect(201)
    const arjun = await prisma.appUser.findUniqueOrThrow({ where: { email: REQUESTOR }, select: { id: true } })
    const saved = await prisma.demoRequest.findUniqueOrThrow({ where: { id: own.body.id } })
    expect(saved.requestorUserId).toBe(arjun.id)
    await http.delete(`/api/requests/${own.body.id}`).set(as(REQUESTOR))
  })
})

describe('an onward move waiting on its approval (notes 17, 18)', () => {
  let booked: Booking
  let onwardId: string
  let onwardRef: string

  beforeAll(async () => {
    booked = await book('released', 'BP-ONWARD')
    const next = await http
      .post('/api/customers/ship-to')
      .set(as(DESK))
      .send({
        customerId: ground.nextCustomerId,
        partyType: 'Customer',
        name: ground.nextCustomerName,
        addressLines: 'Booking path onward address',
        city: 'Patna',
        state: 'Bihar',
        pincode: '800014',
        contactName: 'Katie Ganly',
        contactPhone: '9876500033',
      })
      .expect(201)
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const onward = await http
      .post('/api/requests')
      .set(as(DESK))
      .send({
        demoCaseId: booked.caseId,
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId: ground.nextCustomerId,
        shipToAddressId: next.body.id,
        shipToPartyType: 'Customer',
        endUserLocation: 'Booking path',
        demoDate: day(5),
        expectedReturnDate: day(40),
        lines: [],
      })
      .expect(201)
    onwardId = onward.body.id
    onwardRef = onward.body.requestRef
  }, 120_000)

  it('refuses a second onward booking while the first is open, naming it', async () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const again = await http
      .post('/api/requests')
      .set(as(DESK))
      .send({
        demoCaseId: booked.caseId,
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        customerId: ground.nextCustomerId,
        shipToAddressId: (await prisma.demoRequest.findUniqueOrThrow({ where: { id: onwardId } })).shipToAddressId,
        shipToPartyType: 'Customer',
        endUserLocation: 'Booking path',
        demoDate: day(5),
        expectedReturnDate: day(40),
        lines: [],
      })
    expect(again.status).toBe(422)
    expect(again.body.message).toBe(`${onwardRef} is already raised to send it to Patna. Withdraw it first.`)
  })

  it('offers neither another onward move nor a return, and says why in words', async () => {
    const actions = await http.get(`/api/cases/${booked.caseId}/actions`).set(as(DESK)).expect(200)
    const mine = actions.body[booked.legId!] as { trigger: string; blockedReason: string | null }[]
    for (const trigger of ['RAISE_ONWARD_LEG', 'REQUEST_RETURN']) {
      const action = mine.find((one) => one.trigger === trigger)
      expect(action, trigger).toBeDefined()
      expect(action?.blockedReason, trigger).toBe(`${onwardRef} is already raised to send it to Patna. Withdraw it first.`)
    }

    const home = await http.post(`/api/legs/${booked.legId}/request-return`).set(as(DESK))
    expect(home.status).toBe(422)
    expect(home.body.message).toContain(onwardRef)
  })

  /**
   * The clock is the exception: the 180 days are not a booking's to hold up,
   * so the auto-return withdraws the onward request and says so.
   */
  it('lets the auto-return through, withdrawing the onward booking', async () => {
    await app.get(CasesService).requestReturn(booked.legId!, THE_CLOCK)
    const onward = await prisma.demoRequest.findUniqueOrThrow({ where: { id: onwardId } })
    expect(onward.status).toBe('WITHDRAWN')
    const legs = await prisma.movementLeg.findMany({ where: { demoCaseId: booked.caseId }, select: { direction: true } })
    expect(legs.map((leg) => leg.direction)).toContain('RETURN')
    const audit = await prisma.auditEvent.findFirst({
      where: { entityId: onwardId, action: 'REQUEST_WITHDRAWN' },
      orderBy: { occurredAt: 'desc' },
    })
    expect(audit).not.toBeNull()
  })
})

describe('browsing the catalogue by kind (note 6)', () => {
  it('answers a kind from the whole catalogue, not from the first page of it', async () => {
    const software = await http.get('/api/products?category=Software').set(as(REQUESTOR)).expect(200)
    expect(software.body.length).toBeGreaterThan(0)
    expect(new Set(software.body.map((row: { category: string }) => row.category))).toEqual(new Set(['Software']))

    const instruments = await http.get('/api/products?category=Instrument&limit=40').set(as(REQUESTOR)).expect(200)
    expect(instruments.body.length).toBeGreaterThan(25)
    expect(instruments.body.length).toBeLessThanOrEqual(40)
    expect(new Set(instruments.body.map((row: { category: string }) => row.category))).toEqual(new Set(['Instrument']))
  })
})

describe('what a product moves at (note 4)', () => {
  /**
   * GENE PULSER 6310008: one unit at 10,000 out with a customer, the free one
   * at 2,81,854.23. The picker said "₹10,000 and up". It reads the free ones.
   */
  it('reads the units that can be booked, not the lowest of all of them', async () => {
    const product = await makeProduct('MOVE-1')
    const make = async (suffix: string, value: number) =>
      prisma.demoAsset.create({
        data: {
          companyCode: '3006',
          assetNumber: `${TEST_PREFIX}${suffix}`,
          description1: 'TEST GENE PULSER',
          serialNumber: `${TEST_PREFIX}SER${suffix}`,
          productId: product.id,
          netBookValue: 0,
          valueForMovement: value,
          isSerialised: true,
        },
      })
    const out = await make('MOVE-OUT', 10000)
    const free = await make('MOVE-FREE', 281854.23)
    await prisma.assetStatus.create({ data: { assetId: out.id, status: 'BLOCKED', blockReasonCode: 'TEST' } })
    await prisma.assetStatus.create({ data: { assetId: free.id, status: 'AVAILABLE', currentLocationId: ground.home.id } })

    try {
      const found = await http.get(`/api/products?q=${TEST_PREFIX}MOVE-1`).set(as(REQUESTOR)).expect(200)
      const row = found.body.find((one: { catalogueNumber: string }) => one.catalogueNumber === `${TEST_PREFIX}MOVE-1`)
      expect(row.movesAt).toEqual({ low: '281854.23', high: '281854.23', varies: false })
    } finally {
      // Gone before anything else in the file books a unit.
      await resetTestData()
    }
  })
})

describe('who the docket reaches (note 14)', () => {
  let home: { id: string; contactEmail: string | null; returnsContactEmail: string | null }
  beforeAll(async () => {
    home = await prisma.location.findFirstOrThrow({
      where: { isOriginWarehouse: true },
      select: { id: true, contactEmail: true, returnsContactEmail: true },
    })
  })
  afterAll(async () => {
    await prisma.location.update({
      where: { id: home.id },
      data: { contactEmail: home.contactEmail, returnsContactEmail: home.returnsContactEmail },
    })
  })

  const preview = (legId: string) =>
    http.post(`/api/legs/${legId}/docket/preview`).set(as(DESK)).send({ attachmentIds: [] }).expect(201)

  it("goes to the demo room contact, and without one to the lane's Sales Admin", async () => {
    const people = await findMatrixCast(prisma as never)
    const booked = await book('ewayRecorded', 'BP-DOCKET', people.requester)
    /*
     * The lane's Sales Admin, as the matrix names it -- from v3 the group
     * mailbox sa_india@, read by the desk. The docket goes to the mailbox,
     * which is how everybody at the desk sees it; `people.desk` is whoever
     * signs in to act at the desk, a member of it.
     */
    const lane = await prisma.approvalRoute.findFirstOrThrow({
      where: { isActive: true, requester: { email: people.requester } },
      select: { desk: { select: { email: true, displayName: true } } },
    })
    const desk = lane.desk!
    const jairaj = await prisma.appUser.findUniqueOrThrow({ where: { email: people.requester }, select: { displayName: true } })

    await prisma.location.update({ where: { id: home.id }, data: { contactEmail: 'murugan@example.com' } })
    const toRoom = await preview(booked.legId!)
    expect(toRoom.body.to).toBe('murugan@example.com')
    expect(toRoom.body.cc).toEqual([people.requester])
    expect(toRoom.body.recipient).toMatchObject({ toName: 'Murugan', rule: 'the demo room contact', note: null })

    await prisma.location.update({ where: { id: home.id }, data: { contactEmail: null } })
    const toDesk = await preview(booked.legId!)
    expect(toDesk.body.to).toBe(desk.email)
    expect(toDesk.body.cc).toEqual([people.requester])
    expect(toDesk.body.spocMissing).toBe(true)
    expect(toDesk.body.recipient.note).toBe(
      `The demo room has no mailbox on file, so this goes to ${desk.displayName}, the Sales Admin for ${jairaj.displayName}.`,
    )

    // And the movement page names the same person before anybody previews.
    const detail = await http.get(`/api/cases/${booked.caseId}`).set(as(DESK)).expect(200)
    const leg = detail.body.legs.find((one: { id: string }) => one.id === booked.legId)
    expect(leg.docketTo).toMatchObject({ to: desk.email, spocMissing: true })
  }, 120_000)

  it('goes home to whoever hands the box over, copying Chennai', async () => {
    await prisma.location.update({ where: { id: home.id }, data: { returnsContactEmail: 'returns@example.com' } })
    const booked = await book('returnBooked', 'BP-RETURN-DOCKET')
    const back = await preview(booked.returnLegId!)
    expect(back.body.to).toBe(REQUESTOR)
    expect(back.body.cc).toEqual(['returns@example.com'])
    expect(back.body.recipient.rule).toBe('handing over the box')
  }, 120_000)
})
