/**
 * A bell somebody might read.
 *
 * Jorja's showed **743**. Arjun's showed 591. An approver with two decisions
 * waiting showed 169. Two things made those numbers: every kind of notice
 * counted towards the badge whether or not it was anybody's next move, and
 * 2,833 of them on the development database were about a case, a request or a
 * movement that no longer existed — nothing to open, nothing to act on, and
 * still counted.
 *
 * A badge that large is a badge nobody reads, which makes the eleven that
 * mattered as invisible as if they had never been sent.
 */

import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { AgeingJobs } from '../src/jobs/jobs.module'
import { NEEDS_YOU, NOTIFICATIONS } from '../src/domain/notifications'
import { prisma } from './fixtures'

let app: INestApplication
let jobs: AgeingJobs
let me = ''
let email = ''

const MINE = 'notices-spec'

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  await app.init()
  jobs = app.get(AgeingJobs)

  const person = await prisma.appUser.findFirst({ select: { id: true, email: true } })
  me = person?.id ?? ''
  email = person?.email ?? ''
  expect(Boolean(me)).toBe(true)
}, 120_000)

afterEach(async () => {
  await prisma.inAppNotification.deleteMany({ where: { title: { startsWith: MINE } } })
})

afterAll(async () => {
  await app?.close()
})

/** A notice for the person the test signs in as. */
async function notice(over: {
  kind: string
  entityType?: string | null
  entityId?: string | null
  readAt?: Date | null
}) {
  return prisma.inAppNotification.create({
    data: {
      userId: me,
      kind: over.kind,
      title: `${MINE} ${over.kind}`,
      body: 'Written by a test.',
      entityType: over.entityType ?? null,
      entityId: over.entityId ?? null,
      readAt: over.readAt ?? null,
    },
  })
}

const feed = () =>
  request(app.getHttpServer())
    .get('/api/notifications?scope=all')
    .set({ 'x-dims-dev-user': email })
    .expect(200)
    .then((response) => response.body as { unread: number; needsYou: number; rows: { needsYou: boolean }[] })

describe('what the badge counts', () => {
  it('counts a decision somebody owes as work', async () => {
    const before = (await feed()).needsYou
    await notice({ kind: 'APPROVAL_REQUESTED' })
    expect((await feed()).needsYou).toBe(before + 1)
  })

  /** "Your booking was approved" is news. Nobody has to do anything about it. */
  it('does not count news', async () => {
    const before = await feed()
    await notice({ kind: 'APPROVAL_DECIDED' })
    const after = await feed()
    expect(`needsYou ${after.needsYou} unread ${after.unread}`).toBe(
      `needsYou ${before.needsYou} unread ${before.unread + 1}`,
    )
  })

  it('says on the row which it is', async () => {
    await notice({ kind: 'DOCKET_SENT' })
    const rows = (await feed()).rows
    expect(rows.some((row) => row.needsYou === false)).toBe(true)
  })

  /**
   * Derived from the table, not written beside it. Fourteen leg-status sets in
   * the SPA, three of which disagreed, is what a second list turns into.
   */
  it('takes the list from the registry itself', () => {
    const fromTable = Object.entries(NOTIFICATIONS)
      .filter(([, spec]) => spec.needsYou)
      .map(([kind]) => kind)
    expect([...NEEDS_YOU].sort()).toEqual(fromTable.sort())
    expect(NEEDS_YOU.length).toBeGreaterThan(5)
    expect(NEEDS_YOU.length).toBeLessThan(Object.keys(NOTIFICATIONS).length)
  })
})

describe('reading everything about one thing', () => {
  it('marks them all when you open the case they are about', async () => {
    const one = await prisma.demoCase.findFirst({ select: { id: true } })
    expect(Boolean(one?.id)).toBe(true)
    await notice({ kind: 'LEG_REMINDER', entityType: 'DemoCase', entityId: one!.id })
    await notice({ kind: 'CASE_RED_ALERT', entityType: 'DemoCase', entityId: one!.id })

    await request(app.getHttpServer())
      .post(`/api/notifications/read-about/DemoCase/${one!.id}`)
      .set({ 'x-dims-dev-user': email })
      .expect(201)

    const left = await prisma.inAppNotification.count({
      where: { title: { startsWith: MINE }, readAt: null },
    })
    expect(left).toBe(0)
  })

  it('leaves alone what was about something else', async () => {
    const one = await prisma.demoCase.findFirst({ select: { id: true } })
    await notice({ kind: 'LEG_REMINDER', entityType: 'DemoCase', entityId: one!.id })
    await notice({ kind: 'LEG_REMINDER', entityType: 'DemoCase', entityId: '00000000-0000-0000-0000-000000000001' })

    await request(app.getHttpServer())
      .post(`/api/notifications/read-about/DemoCase/${one!.id}`)
      .set({ 'x-dims-dev-user': email })
      .expect(201)

    expect(await prisma.inAppNotification.count({ where: { title: { startsWith: MINE }, readAt: null } })).toBe(1)
  })
})

describe('the nightly clear-out', () => {
  it('deletes a notice whose case no longer exists', async () => {
    const orphan = await notice({
      kind: 'LEG_REMINDER',
      entityType: 'DemoCase',
      entityId: '00000000-0000-0000-0000-0000000000ff',
    })
    await jobs.pruneNotifications()
    expect(await prisma.inAppNotification.findUnique({ where: { id: orphan.id } })).toBeNull()
  })

  it('keeps one whose case is still there', async () => {
    const one = await prisma.demoCase.findFirst({ select: { id: true } })
    const kept = await notice({ kind: 'LEG_REMINDER', entityType: 'DemoCase', entityId: one!.id })
    await jobs.pruneNotifications()
    expect(await prisma.inAppNotification.findUnique({ where: { id: kept.id } })).not.toBeNull()
  })

  /**
   * However old it is. A bell that quietly forgets what it was asked to say
   * is worse than a full one.
   */
  it('never deletes an unread notice for being old', async () => {
    const old = await prisma.inAppNotification.create({
      data: {
        userId: me,
        kind: 'LEG_REMINDER',
        title: `${MINE} ancient`,
        body: 'Written by a test.',
        createdAt: new Date('2020-01-01T00:00:00Z'),
      },
    })
    await jobs.pruneNotifications()
    expect(await prisma.inAppNotification.findUnique({ where: { id: old.id } })).not.toBeNull()
  })

  it('deletes one read more than ninety days ago', async () => {
    const seen = await prisma.inAppNotification.create({
      data: {
        userId: me,
        kind: 'DOCKET_SENT',
        title: `${MINE} long read`,
        body: 'Written by a test.',
        readAt: new Date('2020-01-01T00:00:00Z'),
      },
    })
    await jobs.pruneNotifications()
    expect(await prisma.inAppNotification.findUnique({ where: { id: seen.id } })).toBeNull()
  })
})
