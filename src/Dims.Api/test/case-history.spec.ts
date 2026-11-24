/**
 * A case's history, read back (note 16), and both ends of every itinerary
 * whole (note 15).
 *
 * Against the scenario world, whose cases were walked through the real API and
 * so carry real events and audit rows: a history that reads back nothing on a
 * case that was dispatched is a history that is not reading.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const DESK = 'jorja_dornan@example.com'
const as = (email: string) => ({ 'x-dims-dev-user': email })

let app: INestApplication
let http: ReturnType<typeof request>

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  http = request(app.getHttpServer())
}, 90_000)

afterAll(async () => {
  await app.close()
})

/** A case that has been out and back: a first movement dispatched, and a return after it. */
async function aJourney() {
  const found = await prisma.demoCase.findFirst({
    where: {
      legs: {
        some: { direction: 'RETURN', status: { notIn: ['CANCELLED', 'REJECTED'] } },
      },
      AND: [{ legs: { some: { direction: 'FORWARD', dispatchedAt: { not: null } } } }],
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, caseRef: true },
  })
  expect(found, 'the scenario world has a case that went out and is coming back — reseed it').not.toBeNull()
  return found!
}

describe('what happened on a case', () => {
  it('reads its events back as lines, newest first, saying who and which movement', async () => {
    const one = await aJourney()
    const found = await http.get(`/api/cases/${one.id}/history`).set(as(DESK)).expect(200)
    const lines = found.body as { at: string; what: string; who: string | null; about: string | null }[]

    expect(lines.length).toBeGreaterThan(3)
    expect(lines.map((line) => line.at)).toEqual([...lines.map((line) => line.at)].sort().reverse())
    expect(lines.some((line) => line.what === 'Dispatched')).toBe(true)
    expect(lines.some((line) => line.about !== null)).toBe(true)
    expect(lines.some((line) => line.who !== null)).toBe(true)
  })

  /**
   * The same read rule as the case itself: a requestor sees their own cases,
   * and somebody else's is not there at all (NOT_FOUND, not a refusal that
   * says it exists).
   */
  it('is refused to a requestor whose case it is not', async () => {
    const one = await aJourney()
    const owner = await prisma.demoCase.findUniqueOrThrow({
      where: { id: one.id },
      select: { requestor: { select: { email: true } } },
    })
    const stranger = ['constance_condron@example.com', 'arjun.pike@example.com'].find((email) => email !== owner.requestor.email)!
    await http.get(`/api/cases/${one.id}/history`).set(as(stranger)).expect(404)
  })
})

describe('both ends of every itinerary', () => {
  it('draws where a return starts from the ship-to it is leaving, whole', async () => {
    const one = await aJourney()
    const detail = await http.get(`/api/cases/${one.id}`).set(as(DESK)).expect(200)
    const legs = detail.body.legs as {
      direction: string
      status: string
      fromAddress: { name: string; city: string | null; lines: string | null } | null
      toAddress: { name: string; city: string | null; lines: string | null; state: string | null }
    }[]
    const carried = legs.filter((leg) => leg.status !== 'CANCELLED' && leg.status !== 'REJECTED')
    const out = carried[0]!
    const at = carried.findIndex((leg) => leg.direction === 'RETURN')
    const back = carried[at]!
    const before = carried[at - 1]!

    // The first movement starts at our own location, with its street.
    expect(out.fromAddress?.lines).toBeTruthy()
    // It ends at the customer, whole.
    expect(out.toAddress.state).toBeTruthy()
    // And the return starts from exactly where the movement before it ended.
    expect(back.fromAddress).toEqual(before.toAddress)
  })
})
