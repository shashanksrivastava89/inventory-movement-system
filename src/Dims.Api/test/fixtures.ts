/**
 * Fixtures for the integration tests.
 *
 * Blueprint section 18: "Concurrency tests must run against a real SQL engine,
 * not an in-memory provider. This is non-negotiable." An in-memory fake cannot
 * exhibit the behaviour these tests exist to prove — a partial unique index
 * refusing a second writer, and a row-level lock serialising two transactions.
 */

import { PrismaClient } from '@prisma/client'

export const prisma = new PrismaClient()

/** Everything created by a test run carries this prefix so cleanup is exact. */
export const TEST_PREFIX = 'TEST-'

export async function resetTestData(): Promise<void> {
  // Order matters: children before parents.
  await prisma.reservation.deleteMany({ where: { demoRequest: { requestRef: { startsWith: TEST_PREFIX } } } })
  await prisma.numberAllocation.deleteMany({ where: { seriesCode: { startsWith: TEST_PREFIX } } })
  await prisma.numberingSeries.deleteMany({ where: { seriesCode: { startsWith: TEST_PREFIX } } })
  await prisma.demoRequestLine.deleteMany({ where: { demoRequest: { requestRef: { startsWith: TEST_PREFIX } } } })
  await prisma.demoRequest.deleteMany({ where: { requestRef: { startsWith: TEST_PREFIX } } })
  await prisma.assetStatus.deleteMany({ where: { asset: { assetNumber: { startsWith: TEST_PREFIX } } } })
  await prisma.assetStatusHistory.deleteMany({ where: { asset: { assetNumber: { startsWith: TEST_PREFIX } } } })

  /**
   * Cases before assets, because a case references an asset and not the other
   * way round.
   *
   * This was the wrong way round and it was a latent trap rather than a passing
   * detail: the end-to-end test drives the real API, so the cases and requests
   * it creates carry real references (CASE-2026-0001) and never matched the
   * TEST- prefix. One aborted run left a case pointing at a test asset, and
   * from then on *every* suite failed in cleanup on
   * DemoCase_assetId_fkey — a broken test run that looked like broken code.
   *
   * So the scope is the asset, not the reference. Requests let go of the case
   * first because that foreign key does not cascade; legs, events and
   * follow-ups do cascade with the case.
   */
  const testAssets = await prisma.demoAsset.findMany({
    where: { assetNumber: { startsWith: TEST_PREFIX } },
    select: { id: true },
  })
  const assetIds = testAssets.map((a) => a.id)

  if (assetIds.length) {
    const orphanedCases = await prisma.demoCase.findMany({
      where: { assetId: { in: assetIds } },
      select: { id: true },
    })
    const caseIds = orphanedCases.map((c) => c.id)

    if (caseIds.length) {
      await prisma.demoRequest.updateMany({ where: { demoCaseId: { in: caseIds } }, data: { demoCaseId: null } })
      await prisma.demoCase.deleteMany({ where: { id: { in: caseIds } } })
    }

    await prisma.reservation.deleteMany({ where: { assetId: { in: assetIds } } })
  }

  await prisma.demoAsset.deleteMany({ where: { assetNumber: { startsWith: TEST_PREFIX } } })
  await prisma.demoCase.deleteMany({ where: { caseRef: { startsWith: TEST_PREFIX } } })
  await prisma.appRoleAssignment.deleteMany({ where: { user: { email: { startsWith: TEST_PREFIX } } } })
  await prisma.appUser.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } })
  await prisma.product.deleteMany({ where: { catalogueNumber: { startsWith: TEST_PREFIX } } })
  // Locations last, and this one matters: a leftover test warehouse carrying
  // isOriginWarehouse would block the real seed, because only one row may
  // carry that flag.
  await prisma.location.deleteMany({ where: { code: { startsWith: TEST_PREFIX } } })
}

/**
 * Removes one case and its request completely, including the rows that do not
 * follow it by cascade.
 *
 * The end-to-end test drives the real API against a real seeded instrument, so
 * what it creates carries real references and no test prefix — which meant
 * every run left a live case behind. Three runs, three cases on one instrument,
 * and the board fills up with movements nobody made.
 *
 * Two kinds of row need naming explicitly. A generated document and a number
 * allocation both null their leg reference when the leg goes rather than
 * following it, which is right in production — a document must outlive the row
 * that produced it — and wrong here, where the leg never really existed.
 * Notifications and outbox messages carry their subject in text or JSON, so no
 * foreign key reaches them at all.
 *
 * The number itself stays drawn. A challan number is never released, not even
 * by a test, so the series will show this run as a gap forever. That is the
 * rule working, and it is why the continuity test only asks about the stretch
 * it drew itself.
 */
export async function removeCaseCompletely(caseId: string, requestId?: string): Promise<void> {
  const legs = await prisma.movementLeg.findMany({ where: { demoCaseId: caseId }, select: { id: true } })
  const legIds = legs.map((l) => l.id)

  if (legIds.length) {
    await prisma.generatedDocument.deleteMany({ where: { movementLegId: { in: legIds } } })
    await prisma.numberAllocation.deleteMany({ where: { movementLegId: { in: legIds } } })
    await prisma.notificationLog.deleteMany({ where: { entityId: { in: legIds } } })
  }

  const ids = [caseId, ...(requestId ? [requestId] : []), ...legIds]
  await forgetMessagesAbout(ids)

  const demoCase = await prisma.demoCase.findUnique({ where: { id: caseId }, select: { assetId: true } })

  // The request lets go of the case first: that foreign key nulls rather than
  // cascades, so deleting the case alone would leave the request on the queue.
  await prisma.demoRequest.updateMany({ where: { demoCaseId: caseId }, data: { demoCaseId: null } })
  await prisma.demoCase.delete({ where: { id: caseId } })
  if (requestId) {
    await prisma.demoRequest.deleteMany({ where: { id: requestId } })
  }

  // And the instrument goes back on the shelf, since nothing is holding it now.
  if (demoCase) {
    await prisma.assetStatus.updateMany({
      where: { assetId: demoCase.assetId },
      data: { status: 'AVAILABLE', currentCaseId: null, currentLegId: null, currentCustodyType: null },
    })
  }
}

export async function makeUser(suffix: string) {
  return prisma.appUser.create({
    data: {
      email: `${TEST_PREFIX}${suffix}@example.com`,
      displayName: `Test ${suffix}`,
      roles: { create: [{ roleKey: 'SALES_ADMIN' }] },
    },
  })
}

export async function makeProduct(suffix: string) {
  return prisma.product.create({
    data: {
      catalogueNumber: `${TEST_PREFIX}${suffix}`,
      description: `Test product ${suffix}`,
      hsnCode: '90275090',
      gstRate: 18,
    },
  })
}

export async function makeAsset(suffix: string, productId: string) {
  const asset = await prisma.demoAsset.create({
    data: {
      companyCode: '3006',
      assetNumber: `${TEST_PREFIX}${suffix}`,
      description1: `Test asset ${suffix}`,
      serialNumber: `${TEST_PREFIX}SER${suffix}`,
      productId,
      netBookValue: 189871,
      isSerialised: true,
    },
  })
  await prisma.assetStatus.create({ data: { assetId: asset.id, status: 'AVAILABLE' } })
  return asset
}

export async function makeRequest(suffix: string, userId: string, productId: string) {
  return prisma.demoRequest.create({
    data: {
      requestRef: `${TEST_PREFIX}REQ-${suffix}`,
      categoryCode: 'A',
      division: 'LSG',
      requestingFunction: 'Sales',
      requestorUserId: userId,
      raisedByUserId: userId,
      status: 'SUBMITTED',
      lines: { create: [{ productId, quantityRequested: 1 }] },
    },
  })
}

export async function makeSeries(suffix: string, prefix: string) {
  return prisma.numberingSeries.create({
    data: {
      seriesCode: `${TEST_PREFIX}${suffix}`,
      description: `Test series ${suffix}`,
      prefix,
      sequenceWidth: 3,
      suffixPattern: 'YY',
      resetPolicy: 'FINANCIAL_YEAR',
      periodKey: 'FY2627',
      nextValue: 1,
    },
  })
}

/** Category A has to exist for the request foreign key. Seeded by prisma/seed.ts. */
export async function ensureCategoryA(): Promise<void> {
  await prisma.categoryMaster.upsert({
    where: { categoryCode: 'A' },
    update: {},
    create: {
      categoryCode: 'A',
      name: 'Sales — Evaluation',
      legMaxDurationDays: 90,
      legAgeingBasis: 'INSTALLATION',
      requiresEvaluationAgreement: true,
    },
  })
}

/**
 * Deletes every record of somebody having been told about these ids.
 *
 * Notifications, outbox messages and notification logs are all deliberately
 * unreachable by foreign key: a notice has to outlive the thing it was about,
 * or closing a case would erase the evidence that anybody was told. That is
 * right in production and wrong here, where the case never really existed.
 *
 * Skipping this is how the development database came to hold 2,833 in-app
 * notifications whose entity was gone, and a bell reading 737 unread for a
 * desk that had read everything.
 */
export async function forgetMessagesAbout(ids: string[]): Promise<void> {
  if (!ids.length) return

  await prisma.notificationLog.deleteMany({ where: { entityId: { in: ids } } })
  await prisma.inAppNotification.deleteMany({ where: { entityId: { in: ids } } })
  await prisma.outboxMessage.deleteMany({ where: { correlationId: { in: ids } } })

  // Most outbox rows carry the id only inside their payload, because the
  // handler needs the facts and not a pointer. A JSON containment test would
  // need to know each message's shape; the text of the row is enough to find
  // them and this runs against a disposable database.
  for (const id of ids) {
    await prisma.$executeRaw`delete from "OutboxMessage" where payload::text like ${'%' + id + '%'}`
  }
}

/**
 * Removes a request that never became a case — a draft, a withdrawal, a clone.
 *
 * `removeCaseCompletely` cannot reach these: there is no case to start from.
 * They are the rows that quietly accumulate one per run, until a queue that
 * should be empty on a fresh database has nine drafts in it.
 */
export async function removeRequestCompletely(requestId: string): Promise<void> {
  await prisma.reservation.deleteMany({ where: { demoRequestId: requestId } })
  await prisma.demoRequestLine.deleteMany({ where: { demoRequestId: requestId } })
  await forgetMessagesAbout([requestId])
  await prisma.demoRequest.deleteMany({ where: { id: requestId } })
}

/**
 * Sweeps the rows a run created that nothing points at.
 *
 * Some rows cannot be found from the case: a composed notification names
 * people by display name and carries a challan number, not an id, so there is
 * no key to match on and the shape of each payload would have to be known to
 * find them another way. A ship-to typed by one test is reachable only by its
 * own contents.
 *
 * Time is the one thing they all share. The suite owns this database, so
 * anything created after it started and still standing at the end is its
 * litter — and this stays true as tests are added, which a list of names
 * would not.
 */
export async function sweepCreatedSince(startedAt: Date): Promise<void> {
  await prisma.outboxMessage.deleteMany({ where: { createdAt: { gte: startedAt } } })
  await prisma.shipToAddress.deleteMany({
    where: { createdAt: { gte: startedAt }, requests: { none: {} }, legs: { none: {} } },
  })
}
