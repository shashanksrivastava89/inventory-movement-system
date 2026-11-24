/**
 * Where the unit list says a unit is going (29-Sep-2026: Inventory read "Being
 * packed · to Chennai" for a box bound for New Delhi).
 *
 * Custody names no movement before the dispatch, so a unit being packed has
 * nothing but the shelf in `city`. `goingTo` is the city of the booking that
 * holds it. Against the scenario world, walked through the real API: S03 was
 * passed at review, so the award holds its unit; S04 to S07 were approved,
 * which consumed the hold, and have not left.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppModule } from '../src/app.module'
import { standingOf } from '../src/domain/register'
import { prisma } from './fixtures'

const SCENARIOS = JSON.parse(
  readFileSync(join(process.cwd(), '..', '..', 'e2e', 'scenarios.json'), 'utf8'),
) as { rows: { id: string; requestId: string | null }[] }

const DESK = 'gogan.boylan@example.com'

interface UnitRow {
  id: string
  status: string
  city: string | null
  goingTo: string | null
}

let app: INestApplication
let rows: UnitRow[] = []
let shelf = ''

beforeAll(async () => {
  const built = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = built.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()
  const list = await request(app.getHttpServer()).get('/api/assets').set({ 'x-dims-dev-user': DESK }).expect(200)
  rows = (list.body as { rows: UnitRow[] }).rows
  shelf = (await prisma.location.findFirstOrThrow({ where: { isOriginWarehouse: true }, select: { city: true } })).city
}, 60_000)

afterAll(async () => {
  await app.close()
})

/** The unit a scenario's booking holds, as the list shows it, and the city the booking is going to. */
async function bookedUnit(id: string): Promise<{ row: UnitRow | undefined; city: string }> {
  const requestId = SCENARIOS.rows.find((one) => one.id === id)?.requestId
  if (!requestId) throw new Error(`No request for ${id}. Run \`npm run seed:scenarios:test\`.`)
  const booking = await prisma.demoRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: { shipToAddress: { select: { city: true } }, lines: { where: { struckAt: null }, select: { preferredAssetId: true } } },
  })
  const unitId = booking.lines[0]?.preferredAssetId
  const city = booking.shipToAddress?.city
  if (!unitId || !city) throw new Error(`${id} holds no unit or has no ship-to. Reseed the scenarios.`)
  return { row: rows.find((one) => one.id === unitId), city }
}

describe('a unit being packed', () => {
  it('is going where the booking the review awarded it to is going (S03)', async () => {
    const { row, city } = await bookedUnit('S03')
    expect(row?.status).toBe('RESERVED')
    expect(row?.goingTo).toBe(city)
    // Where it stands is still the shelf: nothing has moved it.
    expect(row?.city).toBe(shelf)
  })

  it('keeps its booking’s city once the approval has consumed the hold, until it leaves (S04-S07)', async () => {
    for (const id of ['S04', 'S05', 'S06', 'S07']) {
      const { row, city } = await bookedUnit(id)
      expect(row?.status, id).toBe('COMMITTED')
      expect(row?.goingTo, id).toBe(city)
      expect(row?.city, id).toBe(shelf)
    }
  })
})

describe('a unit that is not being packed', () => {
  it('is going nowhere the list has to explain: its city already says where it is or where it goes', () => {
    const others = rows.filter((row) => standingOf(row.status) !== 'packing')
    expect(others.length).toBeGreaterThan(0)
    expect(others.filter((row) => row.goingTo !== null).map((row) => `${row.id} ${row.status}`)).toEqual([])
  })

  it('leaves the city to its movement once the box has gone (S08)', async () => {
    const { row, city } = await bookedUnit('S08')
    expect(row?.status).toBe('IN_TRANSIT_OUT')
    expect(row?.city).toBe(city)
    expect(row?.goingTo).toBeNull()
  })
})
