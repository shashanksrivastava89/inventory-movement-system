/**
 * Starting a challan series where the paper stopped, against the real register.
 *
 * `src/domain/series-start.ts` holds the judgement; this holds the writing.
 * The refusals go through HTTP against the shared world and change nothing.
 * The start itself voids every number DIMS issued below it, which on the
 * shared world is every challan every scenario carries — so it runs inside a
 * transaction this spec rolls back, with the rest of the year's numbers set
 * aside first. What it stored on the way is swept afterwards, because a paper
 * is written once and a key left behind would refuse the next run.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import type { CurrentUser } from '../src/common/identity'
import { renderChallanHtml, type ChallanSnapshot } from '../src/domain/challan-html'
import { periodKeyFor } from '../src/domain/numbering-format'
import type { Tx } from '../src/infrastructure/prisma.service'
import { StorageService } from '../src/infrastructure/storage.service'
import { NumberingService } from '../src/numbering/numbering.service'
import { SeriesStartService, VOIDING_IS_IT } from '../src/numbering/series-start.service'
import { prisma } from './fixtures'

/** Sales Admin and only that. */
const DESK = 'gogan.boylan@example.com'
/** IT, who alone may void a number. */
const IT = 'shashank_srivastava@example.com'
const REQUESTOR = 'arjun.pike@example.com'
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
}, 60_000)

afterAll(async () => {
  await app.close()
})

async function seriesRow(code: string) {
  return prisma.numberingSeries.findUniqueOrThrow({ where: { seriesCode: code } })
}

describe('the two challan series', () => {
  it('are shown with the year, what was issued last and what comes next — to the desk, not a requestor', async () => {
    const shown = await http.get('/api/numbering/challan-series').set(as(DESK)).expect(200)
    expect(shown.body.map((one: { seriesCode: string; label: string }) => [one.seriesCode, one.label])).toEqual([
      ['DEMO_FWD', 'Forward'],
      ['DEMO_RET', 'Return'],
    ])
    const forward = shown.body[0]
    expect(forward.periodKey).toBe(periodKeyFor('FINANCIAL_YEAR', new Date()))
    expect(forward.nextNumber).toMatch(/^[A-Z0-9/]+\/\d{3,}\/\d{2}$/)
    await http.get('/api/numbering/challan-series').set(as(REQUESTOR)).expect(403)
  })
})

describe('a start, previewed', () => {
  it('names the numbers it clashes with, and says voiding them is IT’s', async () => {
    const [shown] = (await http.get('/api/numbering/challan-series').set(as(DESK)).expect(200)).body
    const ask = { startValue: shown.nextValue + 5, prefix: shown.prefix, sequenceWidth: shown.sequenceWidth }

    const desk = await http.post('/api/numbering/series/DEMO_FWD/start/preview').set(as(DESK)).send(ask).expect(201)
    expect(desk.body.clashes.length).toBe(shown.issued)
    expect(desk.body.voiding).toEqual({ may: false, why: VOIDING_IS_IT })
    expect(desk.body.continuesAt).toBe(ask.startValue)

    const it_ = await http.post('/api/numbering/series/DEMO_FWD/start/preview').set(as(IT)).send(ask).expect(201)
    expect(it_.body.voiding).toEqual({ may: true })
  })

  it('says what is wrong with an ask in sentences, rather than refusing to answer', async () => {
    const preview = await http
      .post('/api/numbering/series/DEMO_RET/start/preview')
      .set(as(DESK))
      .send({ startValue: 0, prefix: 'ret', sequenceWidth: 3 })
      .expect(201)
    expect(preview.body.problems).toEqual([
      'The next number is a whole number, 1 or more.',
      'The prefix is capital letters and digits, with slashes between them.',
    ])
  })
})

describe('a start, refused', () => {
  it('while it clashes and nobody asked for the clashes voided, and voiding to anyone but IT', async () => {
    const before = await seriesRow('DEMO_FWD')
    const ask = { startValue: before.nextValue + 5, prefix: before.prefix, sequenceWidth: before.sequenceWidth }
    const reason = 'The paper book stopped at this number'

    // A start with nothing to clash with would be applied, not refused: make sure there is something.
    const preview = await http.post('/api/numbering/series/DEMO_FWD/start/preview').set(as(IT)).send(ask).expect(201)
    expect(preview.body.clashes.length, 'forward challans drawn this year — run npm run seed:scenarios:test').toBeGreaterThan(0)

    const clashing = await http.post('/api/numbering/series/DEMO_FWD/start').set(as(IT)).send({ ...ask, reason }).expect(409)
    expect(clashing.body.code).toBe('SERIES_START_CLASHES')
    expect(clashing.body.detail.clashes.length).toBeGreaterThan(0)

    const desk = await http
      .post('/api/numbering/series/DEMO_FWD/start')
      .set(as(DESK))
      .send({ ...ask, reason, voidClashes: true })
      .expect(403)
    expect(desk.body).toMatchObject({ code: 'VOIDING_IS_IT', message: VOIDING_IS_IT })

    const invalid = await http
      .post('/api/numbering/series/DEMO_FWD/start')
      .set(as(DESK))
      .send({ ...ask, prefix: 'DEMO/', reason })
      .expect(400)
    expect(invalid.body.code).toBe('SERIES_START_INVALID')

    await http.post('/api/numbering/series/CASE_REF/start').set(as(IT)).send({ ...ask, reason }).expect(404)
    await http.post('/api/numbering/series/DEMO_FWD/start').set(as(DESK)).send({ ...ask, reason: 'oops' }).expect(400)
    await http.post('/api/numbering/series/DEMO_FWD/start').set(as(REQUESTOR)).send({ ...ask, reason }).expect(403)

    const after = await seriesRow('DEMO_FWD')
    expect(after).toMatchObject({ prefix: before.prefix, sequenceWidth: before.sequenceWidth, nextValue: before.nextValue })
  })
})

describe('a start that clashes with nothing', () => {
  it('is recorded, and the series carries on exactly where it was', async () => {
    const before = (await http.get('/api/numbering/challan-series').set(as(DESK)).expect(200)).body[1]
    const started = await http
      .post('/api/numbering/series/DEMO_RET/start')
      .set(as(DESK))
      .send({ startValue: 1, prefix: before.prefix, sequenceWidth: before.sequenceWidth, reason: 'Checked against the paper book' })
      .expect(201)
    expect(started.body).toMatchObject({ voided: [], reissued: [], nextNumber: before.nextNumber })

    const after = (await http.get('/api/numbering/challan-series').set(as(DESK)).expect(200)).body[1]
    expect(after.nextNumber).toBe(before.nextNumber)
    expect(after.lastStart).toMatchObject({ startValue: 1, setBy: 'Gogan Boylan', reason: 'Checked against the paper book' })
    expect(await prisma.auditEvent.count({ where: { entityId: 'DEMO_RET', action: 'SERIES_STARTED' } })).toBeGreaterThan(0)
  })
})

describe('a start that voids', () => {
  class RolledBack extends Error {}

  it('voids the clashes, reissues their movements under new numbers, and prints the new one', async () => {
    const service = app.get(SeriesStartService)
    const storage = app.get(StorageService)
    const numbering = app.get(NumberingService)
    const person = await prisma.appUser.findFirstOrThrow({ where: { email: IT }, include: { roles: true } })
    const actor: CurrentUser = {
      id: person.id,
      email: person.email,
      displayName: person.displayName,
      division: null,
      roles: person.roles.map((one) => one.roleKey),
    }

    // Three live forward movements of this year whose challan this store holds.
    const period = periodKeyFor('FINANCIAL_YEAR', new Date())
    const candidates = await prisma.numberAllocation.findMany({
      where: {
        seriesCode: 'DEMO_FWD',
        periodKey: period,
        status: 'USED',
        movementLeg: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
      },
      orderBy: { sequenceValue: 'desc' },
      take: 20,
      include: {
        movementLeg: {
          include: { documents: { where: { documentTypeCode: 'DELIVERY_CHALLAN' }, orderBy: { version: 'desc' }, take: 1 } },
        },
      },
    })
    const held = []
    for (const one of candidates) {
      const paper = one.movementLeg?.documents[0]
      if (paper && (await storage.has(paper.blobPath))) held.push(one)
      if (held.length === 3) break
    }
    expect(held, 'three forward challans drawn this year — run npm run seed:scenarios:test').toHaveLength(3)
    const [first, second, cancelled] = held.sort((a, b) => a.sequenceValue - b.sequenceValue) as [
      (typeof held)[number],
      (typeof held)[number],
      (typeof held)[number],
    ]

    const top = await prisma.numberAllocation.aggregate({
      where: { seriesCode: 'DEMO_FWD', periodKey: period },
      _max: { sequenceValue: true },
    })
    const series = await seriesRow('DEMO_FWD')
    // Past everything drawn this year, whatever became of its row: the counter never goes backwards.
    const startValue = Math.max(top._max.sequenceValue! + 1, series.periodKey === period ? series.nextValue : 1)
    const written: string[] = []

    const box: { seen?: Awaited<ReturnType<typeof readBack>> } = {}
    async function readBack(tx: Tx) {
      const legs = await tx.movementLeg.findMany({
        where: { id: { in: [first.movementLegId!, second.movementLegId!, cancelled.movementLegId!] } },
        select: { id: true, challanNumber: true, voidedChallanNumber: true, challanReissuedAt: true },
      })
      const byId = (id: string | null) => legs.find((one) => one.id === id)!
      const voided = await tx.numberAllocation.findMany({
        where: { id: { in: [first.id, second.id, cancelled.id] } },
        orderBy: { sequenceValue: 'asc' },
      })
      const drawn = await tx.numberAllocation.findMany({
        where: { movementLegId: { in: [first.movementLegId!, second.movementLegId!] } },
        orderBy: { sequenceValue: 'asc' },
      })
      const paper = await tx.generatedDocument.findFirstOrThrow({
        where: { movementLegId: first.movementLegId, documentTypeCode: 'DELIVERY_CHALLAN' },
        orderBy: { version: 'desc' },
      })
      const snapshot = JSON.parse((await storage.get(paper.blobPath)).toString('utf8')) as ChallanSnapshot
      const events = await tx.legEvent.findMany({ where: { movementLegId: first.movementLegId!, eventType: 'CHALLAN_REISSUED' } })
      const start = await tx.numberingSeriesStart.findFirstOrThrow({ where: { seriesCode: 'DEMO_FWD' }, orderBy: { setAt: 'desc' } })
      const report = await numbering.continuityReport(tx, 'DEMO_FWD', period)
      const counter = await tx.numberingSeries.findUniqueOrThrow({ where: { seriesCode: 'DEMO_FWD' } })

      // The trigger is shut again once the reissue is done: a second change is refused.
      await tx.$executeRawUnsafe('SAVEPOINT dims_series_start_spec')
      let refused = ''
      try {
        await tx.movementLeg.update({
          where: { id: first.movementLegId! },
          data: { challanNumber: 'TSTDEMO/999/99', voidedChallanNumber: byId(first.movementLegId).challanNumber },
        })
      } catch (error) {
        refused = (error as Error).message
      }
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT dims_series_start_spec')

      return {
        first: byId(first.movementLegId),
        second: byId(second.movementLegId),
        cancelled: byId(cancelled.movementLegId),
        voided,
        drawn,
        paper,
        snapshot,
        events,
        start,
        report,
        counter,
        refused,
      }
    }

    try {
      await expect(
        prisma.$transaction(
          async (tx) => {
            await tx.numberAllocation.updateMany({
              where: { seriesCode: 'DEMO_FWD', periodKey: period, id: { notIn: [first.id, second.id, cancelled.id] } },
              data: { periodKey: 'SET_ASIDE_BY_SPEC' },
            })
            await tx.movementLeg.update({ where: { id: cancelled.movementLegId! }, data: { status: 'CANCELLED' } })
            await tx.numberAllocation.update({ where: { id: cancelled.id }, data: { status: 'CANCELLED' } })

            await service.startInTx(
              tx,
              'DEMO_FWD',
              { startValue, prefix: series.prefix, sequenceWidth: series.sequenceWidth },
              { voidClashes: true, reason: 'The paper book reached this number' },
              actor,
              new Date(),
              written,
            )
            box.seen = await readBack(tx)
            throw new RolledBack()
          },
          { timeout: 60_000 },
        ),
      ).rejects.toBeInstanceOf(RolledBack)
    } finally {
      for (const key of written) await storage.discard(key)
    }

    const after = box.seen!
    const next = (n: number) => `${series.prefix}/${String(n).padStart(series.sequenceWidth, '0')}/${period.slice(2, 4)}`

    // Each live movement moved on to a number from the start, and remembers the one it had.
    expect(after.first).toMatchObject({ challanNumber: next(startValue), voidedChallanNumber: first.formattedNumber })
    expect(after.second).toMatchObject({ challanNumber: next(startValue + 1), voidedChallanNumber: second.formattedNumber })
    expect(after.first.challanReissuedAt).not.toBeNull()
    // The cancelled one keeps its number: voided, with nothing to reissue.
    expect(after.cancelled).toMatchObject({ challanNumber: cancelled.formattedNumber, voidedChallanNumber: null })

    // The register keeps every voided number, with who, why and the movement it named.
    expect(after.voided.map((one) => [one.status, one.movementLegId, one.voidedLegId, one.voidReason])).toEqual([
      ['VOIDED', null, first.movementLegId, 'The paper book reached this number'],
      ['VOIDED', null, second.movementLegId, 'The paper book reached this number'],
      ['VOIDED', null, cancelled.movementLegId, 'The paper book reached this number'],
    ])
    expect(after.voided.every((one) => one.voidedByUserId === actor.id)).toBe(true)
    expect(after.drawn.map((one) => [one.formattedNumber, one.status])).toEqual([
      [next(startValue), 'USED'],
      [next(startValue + 1), 'USED'],
    ])

    // The challan is a new version under the new number, saying what it was first issued as.
    expect(after.paper.version).toBe(first.movementLeg!.documents[0]!.version + 1)
    expect(after.paper.supersedesId).toBe(first.movementLeg!.documents[0]!.id)
    expect(after.paper.regenerationReason).toContain(`Renumbered from ${first.formattedNumber}`)
    expect(after.snapshot.challanNumber).toBe(next(startValue))
    expect(after.snapshot.reissuedFrom?.number).toBe(first.formattedNumber)
    const printed = renderChallanHtml(after.snapshot)
    expect(printed).toContain(next(startValue))
    expect(printed).toContain(`first issued as <span class="mono">${first.formattedNumber}</span>`)
    expect(after.events.map((one) => one.payload)).toEqual([
      expect.objectContaining({ from: first.formattedNumber, to: next(startValue), seriesCode: 'DEMO_FWD' }),
    ])

    // The start is on record, and the continuity report runs from it: no gap, the voided counted apart.
    expect(after.start).toMatchObject({
      startValue,
      voidedNumbers: [first.formattedNumber, second.formattedNumber, cancelled.formattedNumber],
      setByUserId: actor.id,
    })
    expect(after.report).toMatchObject({ issued: 2, voided: 3, startedAt: startValue, gaps: [] })
    expect(after.counter.nextValue).toBe(startValue + 2)
    expect(after.refused).toContain('cannot be changed or reused')

    // And none of it happened: the shared world is as it was.
    const untouched = await prisma.movementLeg.findUniqueOrThrow({ where: { id: first.movementLegId! } })
    expect(untouched.challanNumber).toBe(first.formattedNumber)
    expect((await seriesRow('DEMO_FWD')).nextValue).toBe(series.nextValue)
  }, 90_000)

  it('still refuses to change a challan number anywhere else', async () => {
    const leg = await prisma.movementLeg.findFirstOrThrow({ where: { challanNumber: { not: null } }, select: { id: true, challanNumber: true } })
    await expect(
      prisma.movementLeg.update({
        where: { id: leg.id },
        data: { challanNumber: 'TSTDEMO/999/99', voidedChallanNumber: leg.challanNumber },
      }),
    ).rejects.toThrow(/cannot be changed or reused/)
  })
})
