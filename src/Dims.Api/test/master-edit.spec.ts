/**
 * Correcting a master row from the screen that shows it.
 *
 * Nothing upstream owns the demo inventory or the catalogue — the register is
 * a workbook somebody maintains by hand — so "the import is the only way in"
 * meant, for a serial typed wrong once, "send a spreadsheet and wait". These
 * hold the parts that are easy to get wrong afterwards: who may write, what a
 * blank means, that a field nobody touched is left alone, and that the trail
 * records what moved rather than what was submitted.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const DESK = 'jorja_dornan@example.com'
const REQUESTOR = 'arjun.pike@example.com'
const FINANCE = 'ebony.caffrey@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
let unitId = ''
let productId = ''

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())

  /*
   * A unit of our own, so a correction here does not move a figure some other
   * spec is asserting on. It is a real row through the real writer either way.
   */
  const product = await prisma.product.create({
    data: { catalogueNumber: 'TST-EDIT-1', description: 'A THING TO CORRECT' },
  })
  productId = product.id
  const unit = await prisma.demoAsset.create({
    data: {
      companyCode: '3006',
      assetNumber: 'TST-EDIT-0001',
      description1: 'A THING TO CORRECT',
      serialNumber: 'TSTEDIT1',
      productId: product.id,
      division: 'LSG',
      category: 'INSTRUMENT',
      netBookValue: 0,
      valueForMovement: 10000,
    },
  })
  unitId = unit.id
}, 60_000)

afterAll(async () => {
  // By catalogue number, not asset number: a unit added through the screen has none.
  const mine = { product: { catalogueNumber: { startsWith: 'TST-EDIT-' } } }
  await prisma.reservation.deleteMany({ where: { asset: mine } })
  await prisma.demoRequestLine.deleteMany({ where: { demoRequest: { requestRef: { startsWith: 'TST-EDIT-' } } } })
  await prisma.demoRequest.deleteMany({ where: { requestRef: { startsWith: 'TST-EDIT-' } } })
  await prisma.assetStatusHistory.deleteMany({ where: { asset: mine } })
  await prisma.assetStatus.deleteMany({ where: { asset: mine } })
  await prisma.demoAsset.deleteMany({ where: mine })
  await prisma.product.deleteMany({ where: { catalogueNumber: { startsWith: 'TST-EDIT-' } } })
  await app.close()
})

describe('who may correct a unit', () => {
  it('is the desk, not whoever is borrowing one', async () => {
    await http.patch(`/api/admin/master/assets/${unitId}`).set(as(REQUESTOR)).send({ division: 'CDG' }).expect(403)
  })

  /** Finance reads the masters and sets the rates; the units are the desk's. */
  it('is not Finance either, for a unit', async () => {
    await http.patch(`/api/admin/master/assets/${unitId}`).set(as(FINANCE)).send({ division: 'CDG' }).expect(403)
  })

  it('is Finance as well, for a rate', async () => {
    await http.patch(`/api/admin/master/products/${productId}`).set(as(FINANCE)).send({ gstRate: 18 }).expect(200)
  })
})

describe('correcting a unit', () => {
  it('writes the register’s own word for the category', async () => {
    const done = await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ category: 'Software' })
      .expect(200)
    expect(done.body).toMatchObject({ changed: 1 })

    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unitId } })
    expect(after.category).toBe('SOFTWARE')
  })

  /**
   * The whole reason a boolean would not do. Three values in, three out —
   * asserted through the list the screen actually reads.
   */
  it('gives the word back on the row the screen draws', async () => {
    await http.patch(`/api/admin/master/assets/${unitId}`).set(as(DESK)).send({ category: 'Accessories' }).expect(200)
    const page = await http.get('/api/admin/master/assets?q=TSTEDIT1').set(as(DESK)).expect(200)
    const row = (page.body as { rows: { serialNumber: string; category: string }[] }).rows[0]
    expect(row?.category).toBe('Accessories')
  })

  it('leaves alone every field the body did not mention', async () => {
    const before = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unitId } })
    await http.patch(`/api/admin/master/assets/${unitId}`).set(as(DESK)).send({ division: 'CDG' }).expect(200)
    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unitId } })
    expect({
      description: after.description1,
      serial: after.serialNumber,
      category: after.category,
      moves: after.valueForMovement?.toString(),
    }).toEqual({
      description: before.description1,
      serial: before.serialNumber,
      category: before.category,
      moves: before.valueForMovement?.toString(),
    })
  })

  /**
   * Null and nought are different answers. A unit with no published movement
   * value is a real state — it is the one the register leaves empty — and a
   * zero on a challan is not the same claim.
   */
  it('clears a movement value rather than zeroing it', async () => {
    await http.patch(`/api/admin/master/assets/${unitId}`).set(as(DESK)).send({ movementValue: null }).expect(200)
    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unitId } })
    expect(after.valueForMovement).toBeNull()
  })

  it('says nothing changed when nothing did', async () => {
    const done = await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ division: 'CDG' })
      .expect(200)
    expect(done.body).toMatchObject({ changed: 0 })
  })

  /**
   * Two units under one serial is the fault this screen exists to fix, so it
   * may not be the fault this screen creates.
   */
  it('refuses a serial another unit of its catalogue number already carries', async () => {
    const other = await prisma.demoAsset.create({
      data: {
        companyCode: '3006',
        assetNumber: 'TST-EDIT-0002',
        description1: 'THE OTHER ONE',
        serialNumber: 'TSTEDIT2',
        productId,
        netBookValue: 0,
      },
    })
    const refused = await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ serialNumber: 'TSTEDIT2' })
      .expect(409)
    expect(refused.body).toMatchObject({ code: 'DUPLICATE_SERIAL' })
    expect((refused.body as { message: string }).message).toContain(other.assetNumber ?? '')
  })

  /**
   * The key is the catalogue number and the serial together: serial 4136 is
   * on two different products in the register, and both are right.
   */
  it('lets one serial stand on two catalogue numbers', async () => {
    const elsewhere = await prisma.product.create({
      data: { catalogueNumber: 'TST-EDIT-2', description: 'A DIFFERENT THING' },
    })
    await prisma.demoAsset.create({
      data: {
        companyCode: '3006',
        assetNumber: 'TST-EDIT-0003',
        description1: 'A DIFFERENT THING',
        serialNumber: 'TSTSHARED',
        productId: elsewhere.id,
        netBookValue: 0,
      },
    })
    await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ serialNumber: 'TSTSHARED' })
      .expect(200)
    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unitId } })
    expect(after.serialNumber).toBe('TSTSHARED')
  })

  /** And the database holds it, whoever asks: the partial index, not only the check. */
  it('is held by the database as well as by the check', async () => {
    await expect(
      prisma.demoAsset.create({
        data: {
          companyCode: '3006',
          description1: 'A SECOND ONE',
          serialNumber: 'TSTSHARED',
          productId,
          netBookValue: 0,
        },
      }),
    ).rejects.toThrow(/UX_DemoAsset_ProductSerial|Unique constraint/)
  })

  it('files a unit under another catalogue number DIMS carries, and says when it does not', async () => {
    const refused = await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ catalogueNumber: 'TST-EDIT-NONESUCH' })
      .expect(404)
    expect(refused.body).toMatchObject({ code: 'NOT_FOUND' })

    const moved = await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ catalogueNumber: 'TST-EDIT-2', serialNumber: 'TSTMOVED' })
      .expect(200)
    expect(moved.body).toMatchObject({ changed: 2 })
    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unitId }, include: { product: true } })
    expect(after.product.catalogueNumber).toBe('TST-EDIT-2')
    expect(after.inventoryNumber).toBe('TST-EDIT-2')

    // And back, so the rest of this file finds it where it left it.
    await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ catalogueNumber: 'TST-EDIT-1', serialNumber: 'TSTEDIT1' })
      .expect(200)
  })

  it('records one audit row per field that moved, with what it said before', async () => {
    await http
      .patch(`/api/admin/master/assets/${unitId}`)
      .set(as(DESK))
      .send({ category: 'Instrument', description: 'A CORRECTED THING' })
      .expect(200)

    const trail = await prisma.auditEvent.findMany({
      where: { entityId: unitId, action: 'MASTER_EDITED' },
      orderBy: { occurredAt: 'desc' },
      take: 2,
    })
    const moved = Object.fromEntries(trail.map((one) => [one.fieldName, one.newValue]))
    expect(moved).toEqual({ category: 'Instrument', description: 'A CORRECTED THING' })
    expect(trail.every((one) => one.actorName === 'Jorja Dornan')).toBe(true)
  })
})

describe('correcting a catalogue number', () => {
  it('takes a cess rate, which nothing could set before', async () => {
    await http.patch(`/api/admin/master/products/${productId}`).set(as(DESK)).send({ cessRate: 12 }).expect(200)
    const after = await prisma.product.findUniqueOrThrow({ where: { id: productId } })
    expect(after.cessRate?.toString()).toBe('12')
  })

  /**
   * A rate on a challan drawn last March has to be defensible next March, and
   * "it is what the master holds" is only an answer if the master can say
   * where it got it.
   */
  it('records who typed a rate, and when', async () => {
    await http.patch(`/api/admin/master/products/${productId}`).set(as(DESK)).send({ gstRate: 12 }).expect(200)
    const after = await prisma.product.findUniqueOrThrow({ where: { id: productId } })
    expect(after.hsnSource).toBe('Typed by Jorja Dornan')
    expect(after.gstRateAsOf).not.toBeNull()
  })

  it('refuses an HSN that is not four, six or eight digits', async () => {
    await http.patch(`/api/admin/master/products/${productId}`).set(as(DESK)).send({ hsnCode: '902' }).expect(400)
  })

  /**
   * Three states, and the third is the point: null means nobody has said,
   * which DIMS reads as "it needs installing". Collapsing that to false would
   * start every demo clock at delivery.
   */
  it('keeps "nobody has said" apart from "plug and play"', async () => {
    await http
      .patch(`/api/admin/master/products/${productId}`)
      .set(as(DESK))
      .send({ requiresInstallation: false })
      .expect(200)
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).requiresInstallation).toBe(false)

    await http
      .patch(`/api/admin/master/products/${productId}`)
      .set(as(DESK))
      .send({ requiresInstallation: null })
      .expect(200)
    expect((await prisma.product.findUniqueOrThrow({ where: { id: productId } })).requiresInstallation).toBeNull()
  })
})

describe('adding a unit', () => {
  it('is the desk’s, not a requestor’s', async () => {
    await http
      .post('/api/admin/master/assets')
      .set(as(REQUESTOR))
      .send({ productId, serialNumber: 'TSTADD0' })
      .expect(403)
  })

  it('adds a unit of a catalogue number DIMS carries, on the shelf at the demo room', async () => {
    const made = await http
      .post('/api/admin/master/assets')
      .set(as(DESK))
      .send({ productId, serialNumber: 'TSTADD1', category: 'Accessories', division: 'LSG', movementValue: 5000 })
      .expect(201)
    const body = made.body as { id: string; unitNumber: number; label: string }
    expect(body.label).toBe('TSTADD1')
    expect(body.unitNumber).toBeGreaterThan(0)

    const unit = await prisma.demoAsset.findUniqueOrThrow({ where: { id: body.id }, include: { status: true } })
    expect(unit).toMatchObject({ assetNumber: null, category: 'ACCESSORY', description1: 'A THING TO CORRECT' })
    expect(unit.status?.status).toBe('AVAILABLE')
    const home = await prisma.location.findFirstOrThrow({ where: { isOriginWarehouse: true } })
    expect(unit.status?.currentLocationId).toBe(home.id)

    const trail = await prisma.auditEvent.findMany({ where: { entityId: body.id, action: 'UNIT_ADDED' } })
    expect(trail.map((one) => one.fieldName)).toEqual(expect.arrayContaining(['catalogueNumber', 'serialNumber']))
  })

  it('names a unit with no serial by its DIMS number, and finds it by that number', async () => {
    const made = await http
      .post('/api/admin/master/assets')
      .set(as(DESK))
      .send({ productId, description: 'A CABLE WITH NO SERIAL' })
      .expect(201)
    const body = made.body as { unitNumber: number; label: string }
    expect(body.label).toBe(`DIMS-${String(body.unitNumber).padStart(5, '0')}`)

    const page = await http.get(`/api/admin/master/assets?q=${body.label}`).set(as(DESK)).expect(200)
    const rows = (page.body as { rows: { unitNo: string; description: string }[] }).rows
    expect(rows.map((row) => row.unitNo)).toEqual([body.label])
  })

  it('makes a new catalogue number in the same breath, with who typed its rate', async () => {
    const made = await http
      .post('/api/admin/master/assets')
      .set(as(DESK))
      .send({
        newProduct: { catalogueNumber: 'TST-EDIT-NEW', description: 'A NEW THING', hsnCode: '90275090', gstRate: 18 },
        serialNumber: 'TSTNEW1',
      })
      .expect(201)
    const product = await prisma.product.findUniqueOrThrow({ where: { catalogueNumber: 'TST-EDIT-NEW' } })
    expect(product.hsnSource).toBe('Typed by Jorja Dornan')
    expect((made.body as { productId: string }).productId).toBe(product.id)
  })

  it('refuses a catalogue number that is already somebody else’s, and leaves nothing behind', async () => {
    const refused = await http
      .post('/api/admin/master/assets')
      .set(as(DESK))
      .send({ newProduct: { catalogueNumber: 'TST-EDIT-1', description: 'A DUPLICATE' }, serialNumber: 'TSTDUP' })
      .expect(409)
    expect(refused.body).toMatchObject({ code: 'CATALOGUE_TAKEN' })
    expect(await prisma.demoAsset.count({ where: { serialNumber: 'TSTDUP' } })).toBe(0)
  })

  it('refuses a serial the catalogue number already has', async () => {
    const refused = await http
      .post('/api/admin/master/assets')
      .set(as(DESK))
      .send({ productId, serialNumber: 'TSTADD1' })
      .expect(409)
    expect(refused.body).toMatchObject({ code: 'DUPLICATE_SERIAL' })
  })

  it('needs to know what it is a unit of — one answer, not none or two', async () => {
    await http.post('/api/admin/master/assets').set(as(DESK)).send({ serialNumber: 'TSTX' }).expect(400)
    await http
      .post('/api/admin/master/assets')
      .set(as(DESK))
      .send({ productId, newProduct: { catalogueNumber: 'TST-EDIT-X', description: 'X' } })
      .expect(400)
  })
})

describe('taking a unit off the list', () => {
  const fresh = async (serial: string) => {
    const made = await http.post('/api/admin/master/assets').set(as(DESK)).send({ productId, serialNumber: serial }).expect(201)
    return (made.body as { id: string }).id
  }

  /** A booking that has claimed the unit, and so given it a history. */
  const claim = async (assetId: string, status: 'ACTIVE' | 'RELEASED') => {
    const desk = await prisma.appUser.findUniqueOrThrow({ where: { email: DESK } })
    const booking = await prisma.demoRequest.create({
      data: {
        requestRef: `TST-EDIT-REQ-${assetId.slice(0, 8)}-${status}`,
        categoryCode: 'A',
        division: 'LSG',
        requestingFunction: 'Sales',
        requestorUserId: desk.id,
        raisedByUserId: desk.id,
        status: 'SUBMITTED',
      },
    })
    await prisma.reservation.create({
      data: { assetId, demoRequestId: booking.id, status, reservedByUserId: desk.id },
    })
    return booking.requestRef
  }

  it('deletes a unit that was never booked, and says so in the trail', async () => {
    const id = await fresh('TSTGONE')
    await http.delete(`/api/admin/master/assets/${id}`).set(as(DESK)).expect(200)
    expect(await prisma.demoAsset.findUnique({ where: { id } })).toBeNull()
    const trail = await prisma.auditEvent.findMany({ where: { entityId: id, action: 'UNIT_DELETED' } })
    expect(trail.find((one) => one.fieldName === 'serialNumber')?.oldValue).toBe('TSTGONE')
  })

  it('will not delete one that has been booked: it is retired, and keeps its record', async () => {
    const id = await fresh('TSTUSED')
    await claim(id, 'RELEASED')

    const refused = await http.delete(`/api/admin/master/assets/${id}`).set(as(DESK)).expect(409)
    expect(refused.body).toMatchObject({ code: 'UNIT_HAS_HISTORY' })

    await http.post(`/api/admin/master/assets/${id}/retire`).set(as(DESK)).send({ reason: 'Written off' }).expect(201)
    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id }, include: { status: true } })
    expect(after.isActive).toBe(false)
    expect(after.status?.status).toBe('INACTIVE')

    const page = await http.get('/api/admin/master/assets?q=TSTUSED').set(as(DESK)).expect(200)
    expect((page.body as { rows: unknown[] }).rows).toHaveLength(0)
  })

  /** A retired serial is free again: the index counts active units only. */
  it('frees the serial of a retired unit', async () => {
    await fresh('TSTUSED')
  })

  it('will not retire one a booking is holding, and names the booking', async () => {
    const id = await fresh('TSTHELD')
    const ref = await claim(id, 'ACTIVE')
    const refused = await http
      .post(`/api/admin/master/assets/${id}/retire`)
      .set(as(DESK))
      .send({ reason: 'Written off' })
      .expect(409)
    expect(refused.body).toMatchObject({ code: 'ASSET_IN_USE' })
    expect((refused.body as { message: string }).message).toContain(ref)
  })
})

describe('respelling a catalogue number', () => {
  it('moves every unit of it with the product, and refuses one already taken', async () => {
    const product = await prisma.product.create({ data: { catalogueNumber: 'TST-EDIT-9010', description: 'A RESPELT THING' } })
    const unit = await prisma.demoAsset.create({
      data: {
        companyCode: '3006',
        description1: 'A RESPELT THING',
        inventoryNumber: 'TST-EDIT-9010',
        productId: product.id,
        netBookValue: 0,
      },
    })

    const taken = await http
      .patch(`/api/admin/master/products/${product.id}`)
      .set(as(DESK))
      .send({ catalogueNumber: 'TST-EDIT-1' })
      .expect(409)
    expect(taken.body).toMatchObject({ code: 'CATALOGUE_TAKEN' })

    await http
      .patch(`/api/admin/master/products/${product.id}`)
      .set(as(DESK))
      .send({ catalogueNumber: 'TST-EDIT-009010' })
      .expect(200)
    const after = await prisma.demoAsset.findUniqueOrThrow({ where: { id: unit.id }, include: { product: true } })
    expect(after.product.catalogueNumber).toBe('TST-EDIT-009010')
    expect(after.inventoryNumber).toBe('TST-EDIT-009010')
  })
})
