/**
 * User Management: IT's screen for who has access and who approves what.
 *
 * Held here: that only IT reaches it; that a requester's route can be read
 * and changed, with the change audited and the new person given the role
 * their column means; that a name Entra holds is Entra's to change; and that
 * nobody can take their own access to the screen away.
 */

import { Test } from '@nestjs/testing'
import { ValidationPipe, type INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

const IT = 'shashank_srivastava@example.com'
const DESK = 'gogan.boylan@example.com'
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

interface PersonRow {
  id: string
  email: string
  displayName: string
  roles: string[]
  knownToEntra: boolean
  routes: { id: string; reviewer: { displayName: string } | null; manager: { displayName: string } | null }[]
}

describe('who reaches it', () => {
  it('is IT, and not the desk or a requestor', async () => {
    await http.get('/api/admin/users').set(as(DESK)).expect(403)
    await http.get('/api/admin/users').set(as(REQUESTOR)).expect(403)
    await http.get('/api/admin/users').set(as(IT)).expect(200)
  })
})

describe('a requester on the matrix', () => {
  it('is listed with their route, as the sheet named it', async () => {
    const found = await http.get('/api/admin/users?q=jairaj_ware').set(as(IT)).expect(200)
    const jairaj = (found.body as PersonRow[]).find((one) => one.email === 'jairaj_ware@example.com')
    expect(jairaj?.roles).toContain('REQUESTOR')
    expect(jairaj?.routes[0]?.reviewer?.displayName).toBe('Beauden Ganga Kerlin')
    expect(jairaj?.routes[0]?.manager?.displayName).toBe('Feargal Butala')
  })

  it('can be given another reviewer, who is given the role for it, and the change is on the trail', async () => {
    const jairaj = await prisma.approvalRoute.findFirstOrThrow({
      where: { requester: { email: 'jairaj_ware@example.com' } },
    })
    const idika = await prisma.appUser.findUniqueOrThrow({ where: { email: 'idika_crawford@example.com' } })
    try {
      await http.patch(`/api/admin/routes/${jairaj.id}`).set(as(IT)).send({ reviewerUserId: idika.id }).expect(200)
      const after = await prisma.approvalRoute.findUniqueOrThrow({ where: { id: jairaj.id } })
      expect(after.reviewerUserId).toBe(idika.id)
      const role = await prisma.appRoleAssignment.findUnique({
        where: { userId_roleKey: { userId: idika.id, roleKey: 'REVIEWER' } },
      })
      expect(role).not.toBeNull()
      const trail = await prisma.auditEvent.findFirst({
        where: { entityId: jairaj.id, action: 'ROUTE_EDITED', fieldName: 'reviewer' },
        orderBy: { occurredAt: 'desc' },
      })
      expect({ from: trail?.oldValue, to: trail?.newValue }).toEqual({ from: 'Beauden Ganga Kerlin', to: 'Idika Crawford' })
    } finally {
      await http
        .patch(`/api/admin/routes/${jairaj.id}`)
        .set(as(IT))
        .send({ reviewerUserId: jairaj.reviewerUserId ?? '' })
        .expect(200)
    }
  })

  it('cannot be left without a Sales Manager', async () => {
    const route = await prisma.approvalRoute.findFirstOrThrow({ where: { requester: { email: 'jairaj_ware@example.com' } } })
    const refused = await http.patch(`/api/admin/routes/${route.id}`).set(as(IT)).send({ managerUserId: '' }).expect(409)
    expect(refused.body).toMatchObject({ code: 'MATRIX_INCOMPLETE' })
  })
})

describe('a person', () => {
  it('is added with a name guessed from their address', async () => {
    const email = `um_spec_${Date.now()}@example.com`
    const added = await http.post('/api/admin/users').set(as(IT)).send({ email, roles: ['REQUESTOR'] }).expect(201)
    expect(added.body.displayName).toMatch(/^UM Spec \d+$/)
    await prisma.appUser.delete({ where: { id: added.body.id as string } })
  })

  it('keeps a name Entra holds, because Entra is where it is corrected', async () => {
    const email = `um_entra_${Date.now()}@example.com`
    const added = await http.post('/api/admin/users').set(as(IT)).send({ email }).expect(201)
    const id = added.body.id as string
    await prisma.appUser.update({ where: { id }, data: { entraObjectId: `spec-${Date.now()}` } })
    try {
      const refused = await http.patch(`/api/admin/users/${id}`).set(as(IT)).send({ displayName: 'Somebody Else' }).expect(409)
      expect(refused.body).toMatchObject({ code: 'ENTRA_OWNS_THIS' })
      // Their access is still DIMS's to decide.
      await http.patch(`/api/admin/users/${id}`).set(as(IT)).send({ roles: ['REQUESTOR', 'REVIEWER'] }).expect(200)
    } finally {
      await prisma.appUser.delete({ where: { id } })
    }
  })

  it('switched off cannot sign in at all, from the next request', async () => {
    const email = `um_off_${Date.now()}@example.com`
    const added = await http.post('/api/admin/users').set(as(IT)).send({ email }).expect(201)
    const id = added.body.id as string
    try {
      await http.get('/api/me').set(as(email)).expect(200)
      await http.patch(`/api/admin/users/${id}`).set(as(IT)).send({ isActive: false }).expect(200)
      await http.get('/api/me').set(as(email)).expect(401)
    } finally {
      await prisma.appUser.delete({ where: { id } })
    }
  })

  it('cannot take their own access to this screen away', async () => {
    const me = await prisma.appUser.findUniqueOrThrow({ where: { email: IT }, include: { roles: true } })
    const refused = await http
      .patch(`/api/admin/users/${me.id}`)
      .set(as(IT))
      .send({ roles: me.roles.map((r) => r.roleKey).filter((r) => r !== 'SYS_ADMIN') })
      .expect(409)
    expect(refused.body).toMatchObject({ code: 'CANNOT_LOCK_YOURSELF_OUT' })
  })
})
