/**
 * Test 2 of the five: reservation exclusivity under concurrency.
 *
 * The scenario the business described — several Sales Admins, one available
 * unit, no mechanism to stop two of them committing it. The database is the
 * arbiter; this proves it.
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

describe('reservation exclusivity', () => {
  let assetId: string
  let requestIds: string[]
  let userIds: string[]

  beforeEach(async () => {
    await resetTestData()
    await ensureCategoryA()

    const product = await makeProduct('GELIMAGER')
    const asset = await makeAsset('A1', product.id)
    assetId = asset.id

    const admins = await Promise.all([makeUser('gogan'), makeUser('jorja'), makeUser('kirstin'), makeUser('hritik')])
    userIds = admins.map((u) => u.id)

    const requests = await Promise.all(
      admins.map((u, i) => makeRequest(String(i), u.id, product.id)),
    )
    requestIds = requests.map((r) => r.id)
  })

  afterAll(async () => {
    await resetTestData()
    await prisma.$disconnect()
  })

  it('lets exactly one of four simultaneous admins hold the only unit', async () => {
    const attempts = requestIds.map((demoRequestId, i) =>
      prisma
        .$transaction((tx) =>
          reservations.reserve(tx, {
            assetId,
            demoRequestId,
            reservedByUserId: userIds[i]!,
            holdHours: 48,
          }),
        )
        .then(() => ({ won: true, error: null as unknown }))
        .catch((error: unknown) => ({ won: false, error })),
    )

    const results = await Promise.all(attempts)
    const winners = results.filter((r) => r.won)
    const losers = results.filter((r) => !r.won)

    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(3)

    // Exactly one ACTIVE row survives — the index, not the application, decided.
    const active = await prisma.reservation.count({ where: { assetId, status: 'ACTIVE' } })
    expect(active).toBe(1)

    // And the losers were told something useful, not handed a 500.
    for (const loser of losers) {
      expect(loser.error).toBeInstanceOf(DomainError)
      const error = loser.error as DomainError
      expect(error.code).toBe('ASSET_RESERVED')
      expect(error.message).toMatch(/Already reserved/)
      expect(error.message).toMatch(/First come, first served/)
      expect(error.detail).toHaveProperty('heldBy')
      expect(error.detail).toHaveProperty('heldForRequestRef')
    }
  })

  it('names the holder and how long ago they took it', async () => {
    await prisma.$transaction((tx) =>
      reservations.reserve(tx, {
        assetId,
        demoRequestId: requestIds[0]!,
        reservedByUserId: userIds[0]!,
        holdHours: 48,
      }),
    )

    const error = await prisma
      .$transaction((tx) =>
        reservations.reserve(tx, {
          assetId,
          demoRequestId: requestIds[1]!,
          reservedByUserId: userIds[1]!,
          holdHours: 48,
        }),
      )
      .catch((e: unknown) => e as DomainError)

    expect(error).toBeInstanceOf(DomainError)
    expect((error as DomainError).detail.heldBy).toBe('Test gogan')
    expect((error as DomainError).message).toContain('Test gogan')
  })

  it('refuses a unit still in use at a customer, and says when it comes free', async () => {
    const demoCase = await prisma.demoCase.create({
      data: {
        caseRef: 'TEST-CASE-0001',
        categoryCode: 'A',
        division: 'LSG',
        requestorUserId: userIds[0]!,
        assetId,
        originLocationId: (await originLocationId())!,
        status: 'OPEN',
        firstDispatchedAt: new Date('2026-05-01T00:00:00Z'),
      },
    })
    await prisma.assetStatus.update({
      where: { assetId },
      data: { status: 'AT_DESTINATION', currentCaseId: demoCase.id },
    })

    const error = await prisma
      .$transaction((tx) =>
        reservations.reserve(tx, {
          assetId,
          demoRequestId: requestIds[0]!,
          reservedByUserId: userIds[0]!,
          holdHours: 48,
        }),
      )
      .catch((e: unknown) => e as DomainError)

    expect((error as DomainError).code).toBe('ASSET_IN_USE')
    expect((error as DomainError).message).toContain('comes free when the holder says the demo is finished')

    await prisma.demoCase.deleteMany({ where: { caseRef: 'TEST-CASE-0001' } })
  })

  it('refuses a blocked unit and repeats the block reason', async () => {
    await prisma.assetStatus.update({
      where: { assetId },
      data: { status: 'BLOCKED', blockReasonCode: 'UNDER_QC', blockNote: 'Under QC check since 04-Aug-2026' },
    })

    const error = await prisma
      .$transaction((tx) =>
        reservations.reserve(tx, {
          assetId,
          demoRequestId: requestIds[0]!,
          reservedByUserId: userIds[0]!,
          holdHours: 48,
        }),
      )
      .catch((e: unknown) => e as DomainError)

    expect((error as DomainError).code).toBe('ASSET_BLOCKED')
    expect((error as DomainError).message).toContain('Under QC check')
  })

  it('frees the unit again when the hold is released, and the next admin wins it', async () => {
    await prisma.$transaction((tx) =>
      reservations.reserve(tx, {
        assetId,
        demoRequestId: requestIds[0]!,
        reservedByUserId: userIds[0]!,
        holdHours: 48,
      }),
    )
    await prisma.$transaction((tx) => reservations.release(tx, requestIds[0]!, 'Request rejected'))

    const status = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(status?.status).toBe('AVAILABLE')

    await expect(
      prisma.$transaction((tx) =>
        reservations.reserve(tx, {
          assetId,
          demoRequestId: requestIds[1]!,
          reservedByUserId: userIds[1]!,
          holdHours: 48,
        }),
      ),
    ).resolves.toBeDefined()
  })

  it('expires a stale hold so a stalled request cannot sit on an instrument forever', async () => {
    await prisma.$transaction((tx) =>
      reservations.reserve(tx, {
        assetId,
        demoRequestId: requestIds[0]!,
        reservedByUserId: userIds[0]!,
        holdHours: -1, // already expired
      }),
    )

    const released = await prisma.$transaction((tx) => reservations.expireStale(tx, new Date()))
    expect(released).toBe(1)

    const status = await prisma.assetStatus.findUnique({ where: { assetId } })
    expect(status?.status).toBe('AVAILABLE')
  })
})

async function originLocationId(): Promise<string | null> {
  const existing = await prisma.location.findFirst({ where: { isOriginWarehouse: true } })
  if (existing) return existing.id
  const created = await prisma.location.create({
    data: {
      code: 'TEST-CHENNAI',
      name: 'Test Chennai warehouse',
      type: 'WAREHOUSE',
      addressLines: 'No 116, Devaneri Village Road, Sholavaram',
      city: 'Chennai',
      state: 'Tamil Nadu',
      stateCode: '33',
      isOriginWarehouse: true,
    },
  })
  return created.id
}
