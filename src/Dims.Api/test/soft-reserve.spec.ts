/**
 * Reserve, then block.
 *
 * A booking's submit makes a soft reserve — a claim, not a lock. Several
 * bookings can claim one unit; the award happens at review, where promote()
 * turns exactly one claim into the exclusive hold and the partial unique
 * index remains the arbiter it always was. These tests prove the claims never
 * collide, the award still does, and letting a claim go never touches custody
 * that belongs to somebody else.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { DomainError } from '../src/common/domain-error'
import { ReservationService } from '../src/inventory/reservation.service'
import {
  ensureCategoryA,
  makeAsset,
  makeProduct,
  makeRequest,
  makeUser,
  prisma,
  resetTestData,
} from './fixtures'

const reservations = new ReservationService()

describe('soft reserves and the award', () => {
  let assetId: string
  let requestIds: string[]
  let userIds: string[]

  beforeEach(async () => {
    await resetTestData()
    await ensureCategoryA()

    const product = await makeProduct('GELIMAGER')
    const asset = await makeAsset('A1', product.id)
    assetId = asset.id

    const people = await Promise.all([makeUser('arjun'), makeUser('alison'), makeUser('ashlee')])
    userIds = people.map((u) => u.id)

    const requests = await Promise.all(people.map((u, i) => makeRequest(String(i), u.id, product.id)))
    requestIds = requests.map((r) => r.id)
  })

  afterAll(async () => {
    await resetTestData()
    await prisma.$disconnect()
  })

  async function softReserveAll(): Promise<string[]> {
    const ids: string[] = []
    for (let i = 0; i < requestIds.length; i++) {
      const row = await prisma.$transaction((tx) =>
        reservations.softReserve(tx, {
          assetId,
          demoRequestId: requestIds[i]!,
          reservedByUserId: userIds[i]!,
        }),
      )
      ids.push(row.id)
    }
    return ids
  }

  it('lets three bookings claim one unit without a collision, and custody never moves', async () => {
    await softReserveAll()

    const rows = await prisma.reservation.findMany({ where: { assetId } })
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => r.status === 'REQUESTED')).toBe(true)
    expect(rows.every((r) => r.expiresAt === null)).toBe(true)

    const custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('AVAILABLE')
  })

  it('awards exactly one claim; the loser is told who won', async () => {
    const [first, second] = await softReserveAll()

    const won = await prisma.$transaction((tx) => reservations.promote(tx, first!))
    expect(won.reservation.status).toBe('ACTIVE')

    const custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('RESERVED')

    // The competing claim is still REQUESTED — striking it is the review's
    // act, not the index's — but promoting it now hits the index and names
    // the winner.
    const lost = await prisma
      .$transaction((tx) => reservations.promote(tx, second!))
      .then(() => null)
      .catch((e: unknown) => e)
    expect(lost).toBeInstanceOf(DomainError)
    expect((lost as DomainError).code).toBe('ASSET_RESERVED')
    expect((lost as DomainError).message).toContain('Test arjun')

    const active = await prisma.reservation.count({ where: { assetId, status: 'ACTIVE' } })
    expect(active).toBe(1)
  })

  it('lets a losing claim go without touching the winner’s custody', async () => {
    const [first] = await softReserveAll()
    await prisma.$transaction((tx) => reservations.promote(tx, first!))

    // The second booking withdraws: its REQUESTED row is released, and the
    // unit stays RESERVED for the winner rather than snapping back to
    // AVAILABLE under them.
    await prisma.$transaction((tx) => reservations.release(tx, requestIds[1]!, 'Withdrawn'))

    const released = await prisma.reservation.findFirst({ where: { demoRequestId: requestIds[1]! } })
    expect(released?.status).toBe('RELEASED')

    const custody = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(custody?.status).toBe('RESERVED')
  })

  it('never expires a hold with no expiry', async () => {
    const [first] = await softReserveAll()
    await prisma.$transaction((tx) => reservations.promote(tx, first!))

    // Far in the future: every timed hold in the database would be stale by
    // now — the sweep is global, so other suites' leftovers may go — but a
    // null-expiry hold backs a live booking and outlives any clock.
    await prisma.$transaction((tx) => reservations.expireStale(tx, new Date('2030-01-01T00:00:00Z')))

    const rows = await prisma.reservation.findMany({ where: { assetId } })
    expect(rows.filter((r) => r.status === 'ACTIVE')).toHaveLength(1)
    expect(rows.filter((r) => r.status === 'REQUESTED')).toHaveLength(2)
  })

  it('refuses to promote a claim on a unit that went out of action meanwhile', async () => {
    const [first] = await softReserveAll()
    await prisma.assetStatus.update({
      where: { assetId },
      data: { status: 'BLOCKED', blockNote: 'Dropped in the corridor' },
    })

    const refused = await prisma
      .$transaction((tx) => reservations.promote(tx, first!))
      .then(() => null)
      .catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(DomainError)
    expect((refused as DomainError).code).toBe('ASSET_BLOCKED')
  })
})
