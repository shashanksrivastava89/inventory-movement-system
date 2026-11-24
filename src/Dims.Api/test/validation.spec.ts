/**
 * A mistyped query is the caller's problem, not a crash.
 *
 * Three handlers cast a raw query string straight into a Prisma enum. A cast
 * is not a check: the value reached the database, the database refused it, and
 * whoever mistyped a status in a URL got a 500 and a stack trace where they
 * should have got a sentence naming the statuses that exist.
 *
 * Five hundreds also lie in the other direction — they read as "DIMS is
 * broken" on a dashboard when nothing is broken at all.
 */

import { INestApplication, ValidationPipe } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const DESK = 'jorja_dornan@example.com'
const APPROVER = 'feargal_butala@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>

describe('a query the API does not understand', () => {
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
    http = request(app.getHttpServer())
  }, 30_000)

  afterAll(async () => {
    await app.close()
    await prisma.$disconnect()
  })

  const mistyped: [string, string][] = [
    ['an instrument custody status', '/api/assets?status=AVAILBLE'],
    ['a division', '/api/assets?division=LGS'],
    ['an approval status', '/api/approvals?status=PENDNG'],
    ['a reason-code domain', '/api/reference/reason-codes?domain=CANCELATION'],
  ]

  for (const [what, path] of mistyped) {
    it(`answers 400 for ${what}, not 500`, async () => {
      const response = await http.get(path).set(as(path.includes('approvals') ? APPROVER : DESK))
      expect(`${path}: ${response.status}`).toBe(`${path}: 400`)
    })
  }

  const correct: [string, string][] = [
    ['every instrument', '/api/assets'],
    ['the free ones', '/api/assets?status=AVAILABLE'],
    ['one division', '/api/assets?division=LSG'],
    ['the approval queue', '/api/approvals'],
    ['decided approvals', '/api/approvals?status=APPROVED'],
    ['cancellation reasons', '/api/reference/reason-codes?domain=CANCELLATION'],
  ]

  for (const [what, path] of correct) {
    it(`still answers ${what}`, async () => {
      const response = await http.get(path).set(as(path.includes('approvals') ? APPROVER : DESK))
      expect(`${path}: ${response.status}`).toBe(`${path}: 200`)
    })
  }

  /**
   * 'All' is a real answer from the filter row rather than a missing one, so
   * the type has to admit it — this is the case a plain `@IsEnum` would have
   * broken while looking like a tightening.
   */
  it('accepts All, which is what the filter row sends for no filter', async () => {
    await http.get('/api/assets?status=All').set(as(DESK)).expect(200)
  })
})
