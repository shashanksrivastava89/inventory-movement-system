/**
 * Group mailboxes: an address the approval matrix names that no person signs
 * in as (sa_india@example.com in the Sales Admin column, from v3 of the file).
 *
 * Held here, the way the Japan returns project settled its service review
 * mailbox: nobody signs in as the group; its members sign in as themselves and
 * may do what it may do; a step that names it is theirs to decide, and the
 * record says who decided for which group; mail goes to the group's own
 * address while its members see the notice in the app; membership is kept in
 * DIMS and the directory is asked only where Graph is connected. And the two
 * lists that draw people -- the approval matrix and the switcher's one list --
 * say the same thing about them.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { actingIds, actsFor, throughGroup } from '../src/common/identity'
import { isLiveCandidate, decidedFor } from '../src/approvals/steps'
import { NotificationsService } from '../src/notifications/notifications.service'
import { prisma } from './fixtures'

const IT = 'shashank_srivastava@example.com'
const DESK = 'gogan.boylan@example.com'
const JORJA = 'jorja_dornan@example.com'
const GROUP = 'sa_india@example.com'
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

const group = () => prisma.appUser.findUniqueOrThrow({ where: { email: GROUP }, select: { id: true, isGroup: true } })

describe('the group the matrix names', () => {
  it('is seeded as a group, holding the desk role, with Jorja reading it', async () => {
    const row = await prisma.appUser.findUniqueOrThrow({
      where: { email: GROUP },
      include: { roles: true, members: { include: { member: { select: { email: true } } } } },
    })
    expect(row.isGroup).toBe(true)
    expect(row.roles.map((one) => one.roleKey)).toContain('SALES_ADMIN')
    expect(row.members.map((one) => one.member.email)).toContain(JORJA)
  })

  it('is the Sales Admin on every lane the v3 file carries', async () => {
    const view = await http.get('/api/admin/approval-matrix').set(as(DESK)).expect(200)
    const live = (view.body.lanes as { isActive: boolean; desk: { email: string; isGroup: boolean } | null }[]).filter(
      (lane) => lane.isActive,
    )
    expect(live.length).toBe(61)
    expect(live.every((lane) => lane.desk?.email === GROUP && lane.desk.isGroup)).toBe(true)
    // The last file taken in: the seed's v3, or whatever another spec sent through the import since.
    expect(view.body.source.fileName).toMatch(/\.xlsx$/)
    const seeded = await prisma.importBatch.findFirst({
      where: { sourceType: 'APPROVAL_MATRIX', sourceFileName: 'Approval_Matrix_v3_2026-09-24.xlsx' },
    })
    expect(seeded).not.toBeNull()
  })
})

describe('signing in', () => {
  it('is refused to the mailbox itself, with the names of the people who read it', async () => {
    const refused = await http.get('/api/me').set(as(GROUP)).expect(403)
    expect(refused.body.code).toBe('GROUP_CANNOT_SIGN_IN')
    expect(refused.body.message).toContain('Jorja Dornan')
  })

  it('gives a member the group’s roles, and takes them away when they leave it', async () => {
    const email = `group-member-${Date.now()}@example.com`
    const person = await prisma.appUser.create({
      data: { email, displayName: 'Temporary Member', roles: { create: [{ roleKey: 'REQUESTOR' }] } },
    })
    const { id: groupId } = await group()
    try {
      const before = await http.get('/api/me').set(as(email)).expect(200)
      expect(before.body.roles).not.toContain('SALES_ADMIN')

      await http.post(`/api/admin/users/${groupId}/members`).set(as(IT)).send({ userId: person.id }).expect(201)
      const inside = await http.get('/api/me').set(as(email)).expect(200)
      expect(inside.body.roles).toContain('SALES_ADMIN')
      expect(inside.body.groups.map((one: { email: string }) => one.email)).toEqual([GROUP])
      // The desk's own screen, reached through the group.
      await http.get('/api/admin/approval-matrix').set(as(email)).expect(200)

      await http.delete(`/api/admin/users/${groupId}/members/${person.id}`).set(as(IT)).expect(200)
      const after = await http.get('/api/me').set(as(email)).expect(200)
      expect(after.body.roles).not.toContain('SALES_ADMIN')

      const trail = await prisma.auditEvent.findMany({
        where: { entityId: groupId, action: { in: ['GROUP_MEMBER_ADDED', 'GROUP_MEMBER_REMOVED'] } },
      })
      expect(trail.length).toBeGreaterThanOrEqual(2)
    } finally {
      await prisma.groupMember.deleteMany({ where: { memberId: person.id } })
      await prisma.appUser.delete({ where: { id: person.id } })
    }
  })
})

describe('membership', () => {
  it('refuses a group inside a group, and members of a person', async () => {
    const { id: groupId } = await group()
    const jorja = await prisma.appUser.findUniqueOrThrow({ where: { email: JORJA } })
    const inGroup = await http.post(`/api/admin/users/${groupId}/members`).set(as(IT)).send({ userId: groupId }).expect(409)
    expect(inGroup.body.code).toBe('GROUP_IN_GROUP')
    const ofPerson = await http.post(`/api/admin/users/${jorja.id}/members`).set(as(IT)).send({ userId: groupId }).expect(409)
    expect(ofPerson.body.code).toBe('NOT_A_GROUP')
  })

  it('asks the directory only where Graph is connected, and says so in words', async () => {
    const { id: groupId } = await group()
    const refused = await http.post(`/api/admin/users/${groupId}/members/sync`).set(as(IT)).expect(409)
    expect(refused.body.code).toBe('DIRECTORY_NOT_CONNECTED')
  })

  it('is IT’s to change, not the desk’s', async () => {
    const { id: groupId } = await group()
    const jorja = await prisma.appUser.findUniqueOrThrow({ where: { email: JORJA } })
    await http.delete(`/api/admin/users/${groupId}/members/${jorja.id}`).set(as(DESK)).expect(403)
  })
})

describe('a step that names a group', () => {
  const candidates = [{ userId: 'group-1', user: { isActive: true } }]
  const member = { id: 'jorja', groups: [{ id: 'group-1', email: GROUP, displayName: 'Sales Admin India' }] }
  const stranger = { id: 'someone', groups: [] }

  it('is anybody’s in the group to decide, and nobody else’s', () => {
    expect(isLiveCandidate(candidates, member)).toBe(true)
    expect(isLiveCandidate(candidates, stranger)).toBe(false)
    expect(actsFor(member, 'group-1')).toBe(true)
    expect(actingIds(member)).toEqual(['jorja', 'group-1'])
  })

  it('records the group the decision was taken for, beside who took it', () => {
    expect(decidedFor(candidates, member)).toBe('group-1')
    expect(throughGroup(member, ['jorja'])).toBeNull()
  })
})

describe('what a group is told', () => {
  it('goes to its own address for the mail, and to its members’ bells', async () => {
    const { id: groupId } = await group()
    const jorja = await prisma.appUser.findUniqueOrThrow({ where: { email: JORJA } })
    const notices = app.get(NotificationsService)
    const since = new Date()
    await prisma.$transaction(async (tx) =>
      notices.notify(tx as never, 'DOCKET_SENT', { onlyUserIds: [groupId], challanNumber: 'TST/GROUP/1' }),
    )
    const sent = await prisma.outboxMessage.findMany({ where: { messageType: 'NOTIFY', createdAt: { gte: since } } })
    const mine = sent
      .map((one) => one.payload as { channel: string; emails: string[]; userIds: string[]; title: string })
      .filter((one) => one.title.includes('TST/GROUP/1'))
    const mail = mine.find((one) => one.channel === 'EMAIL')
    const bell = mine.find((one) => one.channel === 'IN_APP')
    expect(mail?.emails).toEqual([GROUP])
    expect(bell?.userIds).toContain(jorja.id)
    expect(bell?.userIds).not.toContain(groupId)
  })
})

describe('the lists that draw people', () => {
  it('offer the switcher everybody but the mailbox, with their roles and where the matrix names them', async () => {
    const found = await http.get('/api/reference/people/everyone').set(as(IT)).expect(200)
    const people = found.body as { email: string; roles: string[]; groups: { email: string }[]; matrix: { requester: number } }[]
    expect(people.some((one) => one.email === GROUP)).toBe(false)
    const jorja = people.find((one) => one.email === JORJA)
    expect(jorja?.groups.map((one) => one.email)).toEqual([GROUP])
    expect(people.find((one) => one.email === 'jairaj_ware@example.com')?.matrix.requester).toBeGreaterThanOrEqual(1)
  })

  it('never offer a group mailbox as somebody to raise a request for', async () => {
    const found = await http.get('/api/reference/people?q=sa_india').set(as(DESK)).expect(200)
    expect(found.body).toEqual([])
  })

  it('say where the matrix names somebody, and how many places a replacement would change, changing none', async () => {
    const feargal = await prisma.appUser.findUniqueOrThrow({ where: { email: 'feargal_butala@example.com' } })
    const rachael = await prisma.appUser.findUniqueOrThrow({ where: { email: 'rachael_butala@example.com' } })
    const named = await http.get(`/api/admin/approval-matrix/people/${feargal.id}`).set(as(DESK)).expect(200)
    const asManager = (named.body.named as { as: string }[]).filter((one) => one.as === 'Sales Manager').length
    expect(asManager).toBeGreaterThan(0)

    const before = await prisma.approvalRoute.count({ where: { managerUserId: feargal.id, isActive: true } })
    const preview = await http
      .post('/api/admin/approval-matrix/replace')
      .set(as(IT))
      .send({ fromUserId: feargal.id, toUserId: rachael.id, preview: true })
      .expect(201)
    expect(preview.body.replaced).toBeGreaterThanOrEqual(asManager)
    expect(await prisma.approvalRoute.count({ where: { managerUserId: feargal.id, isActive: true } })).toBe(before)
    // The desk reads the matrix; replacing somebody on it is IT's.
    await http
      .post('/api/admin/approval-matrix/replace')
      .set(as(DESK))
      .send({ fromUserId: feargal.id, toUserId: rachael.id, preview: true })
      .expect(403)
  })
})

describe('the chase board with everything', () => {
  it('carries the cases on track as well, each with its promise', async () => {
    const plain = await http.get('/api/admin/follow-ups').set(as(DESK)).expect(200)
    const all = await http.get('/api/admin/follow-ups?all=1').set(as(DESK)).expect(200)
    expect(all.body.rows.length).toBeGreaterThanOrEqual(plain.body.rows.length)
    expect(all.body.total).toBe(plain.body.total)
    expect(all.body.rows.every((row: object) => 'promise' in row)).toBe(true)
    const onTrack = (all.body.rows as { severity: string | null }[]).filter((row) => row.severity === null).length
    expect(all.body.onTrack).toBe(onTrack)
  })
})
