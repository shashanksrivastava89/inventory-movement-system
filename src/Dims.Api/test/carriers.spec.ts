/**
 * The carriers DIMS books with, as rows rather than as a table in two files.
 *
 * Adding Expeditors used to mean a deployment, and its account code — which
 * prints as the "Code" on every pickup request — had nowhere to live: there
 * was one `carrierClientCode`, on the origin location, which was true while
 * there was one carrier.
 *
 * What these hold is the part that is easy to get wrong afterwards: the key a
 * movement stores must not follow the display name around, and retiring a
 * provider must take it out of the picker without making an old movement
 * unreadable.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const DESK = 'jorja_dornan@example.com'
const REQUESTOR = 'arjun.pike@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>
const made: string[] = []

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
}, 60_000)

afterAll(async () => {
  if (made.length) await prisma.logisticsProvider.deleteMany({ where: { id: { in: made } } })
  await app.close()
})

describe('logistics providers', () => {
  it('seeds the two the business uses, and keeps the key Blue Dart movements already store', async () => {
    const rows = await http.get('/api/reference/carriers').set(as(DESK)).expect(200)
    const keys = (rows.body as { key: string }[]).map((one) => one.key)
    expect(keys).toContain('BLUEDART')
    expect(keys).toContain('EXPEDITORS')
  })

  /** It is two words and an account number, and the picker needs it. */
  it('is readable by anybody signed in, because the picker is on their screen', async () => {
    await http.get('/api/reference/carriers').set(as(REQUESTOR)).expect(200)
  })

  it('is changed only by the desk', async () => {
    const rows = await http.get('/api/reference/carriers').set(as(DESK)).expect(200)
    const blueDart = (rows.body as { id: string; key: string }[]).find((one) => one.key === 'BLUEDART')!
    await http.patch(`/api/reference/carriers/${blueDart.id}`).set(as(REQUESTOR)).send({ name: 'Nope' }).expect(403)
    await http.post('/api/reference/carriers').set(as(REQUESTOR)).send({ name: 'Nope' }).expect(403)
  })

  it('carries Blue Dart the account code that was on the origin location', async () => {
    const origin = await prisma.location.findFirst({ where: { isOriginWarehouse: true } })
    const row = await prisma.logisticsProvider.findUniqueOrThrow({ where: { key: 'BLUEDART' } })
    expect(row.accountCode).toBe(origin?.carrierClientCode ?? null)
  })

  it('adds one, with the key generated from the name', async () => {
    const added = await http
      .post('/api/reference/carriers')
      .set(as(DESK))
      .send({ name: 'Gati Express', accountCode: 'GTX-9001' })
      .expect(201)
    made.push(added.body.id as string)
    expect(added.body.key).toBe('GATIEXPRESS')
    expect(added.body.accountCode).toBe('GTX-9001')
  })

  it('refuses a second one under the same name rather than making two', async () => {
    const again = await http.post('/api/reference/carriers').set(as(DESK)).send({ name: 'Gati Express' }).expect(409)
    expect(again.body.code).toBe('ALREADY_EXISTS')
  })

  /**
   * The key is what a movement stores. A stored value that followed a display
   * name around is how a two-year-old challan stops saying who carried it.
   */
  it('never changes the key when the name is corrected', async () => {
    const id = made[0]!
    const renamed = await http
      .patch(`/api/reference/carriers/${id}`)
      .set(as(DESK))
      .send({ name: 'Gati' })
      .expect(200)
    expect(renamed.body.name).toBe('Gati')
    expect(renamed.body.key).toBe('GATIEXPRESS')
  })

  it('takes a retired one out of the picker and leaves it on the full list', async () => {
    const id = made[0]!
    await http.patch(`/api/reference/carriers/${id}`).set(as(DESK)).send({ isActive: false }).expect(200)

    const offered = await http.get('/api/reference/carriers').set(as(DESK)).expect(200)
    expect((offered.body as { id: string }[]).map((one) => one.id)).not.toContain(id)

    const everything = await http.get('/api/reference/carriers/all').set(as(DESK)).expect(200)
    expect((everything.body as { id: string }[]).map((one) => one.id)).toContain(id)
  })

  it('records who changed what, because this is master data', async () => {
    const id = made[0]!
    const audit = await prisma.auditEvent.findMany({
      where: { entityType: 'LogisticsProvider', entityId: id },
      select: { action: true, fieldName: true },
    })
    expect(audit.map((one) => one.action)).toContain('CARRIER_ADDED')
    expect(audit.filter((one) => one.fieldName === 'name')).not.toHaveLength(0)
  })
})
