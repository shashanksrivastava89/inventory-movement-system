/**
 * Our locations, as Master data corrects them (25-Sep-2026).
 *
 * "We cannot change the office name? It is printed on the challan." It can now: the name is
 * the consigner on a first movement's challan and the place on every screen, copied when a
 * challan is drawn, so a change reaches the next approval and never an issued challan. Beside
 * it, "Issuer of Delivery Challan" is a field of its own, started as the letterhead's company.
 *
 * And a box left empty clears its field: the screen sends null for one, and the endpoint
 * called `.trim()` on it -- a 500 on any location with an empty letterhead line.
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
let origin: { id: string; name: string; legalName: string | null; legalNote: string | null; challanIssuerName: string | null }
const startedAt = new Date()

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
  const found = await prisma.location.findFirstOrThrow({ where: { isOriginWarehouse: true } })
  origin = found
}, 60_000)

afterAll(async () => {
  // Every field as it was. The audit rows stay: the trail is append-only by design.
  await prisma.location.update({
    where: { id: origin.id },
    data: { name: origin.name, legalNote: origin.legalNote, challanIssuerName: origin.challanIssuerName },
  })
  await app.close()
})

describe('the issuer of a delivery challan', () => {
  it("starts as the letterhead's company, which is what the migration set", async () => {
    const rows = await http.get('/api/reference/locations').set(as(DESK)).expect(200)
    const home = (rows.body as { id: string; challanIssuerName: string | null; legalName: string | null }[]).find(
      (one) => one.id === origin.id,
    )
    expect(home?.challanIssuerName).toBe(home?.legalName)
    expect(home?.challanIssuerName).toBeTruthy()
  })

  it('is corrected on Master data, audited as its own field', async () => {
    const after = await http
      .patch(`/api/reference/locations/${origin.id}`)
      .set(as(DESK))
      .send({ challanIssuerName: 'Acme Life Sciences (India) Pvt. Ltd.' })
      .expect(200)
    expect(after.body.challanIssuerName).toBe('Acme Life Sciences (India) Pvt. Ltd.')
    const audit = await prisma.auditEvent.findFirst({
      where: { entityType: 'Location', entityId: origin.id, fieldName: 'challanIssuerName', occurredAt: { gte: startedAt } },
    })
    expect(audit?.newValue).toBe('Acme Life Sciences (India) Pvt. Ltd.')
  })
})

describe("the office's name", () => {
  it('can be changed now, and says who changed it from what', async () => {
    const renamed = `${origin.name} (renamed)`
    const after = await http.patch(`/api/reference/locations/${origin.id}`).set(as(DESK)).send({ name: renamed }).expect(200)
    expect(after.body.name).toBe(renamed)
    const audit = await prisma.auditEvent.findFirst({
      where: { entityType: 'Location', entityId: origin.id, fieldName: 'name', occurredAt: { gte: startedAt } },
    })
    expect(audit).toMatchObject({ oldValue: origin.name, newValue: renamed })
  })

  it('cannot be left blank: a challan has to name somebody', async () => {
    const refused = await http.patch(`/api/reference/locations/${origin.id}`).set(as(DESK)).send({ name: '  ' })
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(refused.body.code).toBe('REQUIRED')
  })

  it('is the desk’s to change, not a requester’s', async () => {
    await http.patch(`/api/reference/locations/${origin.id}`).set(as(REQUESTOR)).send({ name: 'Nope' }).expect(403)
  })
})

describe('a box left empty', () => {
  it('clears its field rather than failing, as the screen sends it', async () => {
    const after = await http
      .patch(`/api/reference/locations/${origin.id}`)
      .set(as(DESK))
      .send({ legalNote: null })
      .expect(200)
    expect(after.body.legalNote).toBeNull()
  })
})
