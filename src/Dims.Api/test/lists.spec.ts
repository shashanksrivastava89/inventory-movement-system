/**
 * What the two big lists send, and to whom.
 *
 * Measured on a scenario database of 313 cases: `GET /cases` returned 887 KB,
 * of which 763 KB was the 256 cases that are shut. A closed case reaches no
 * pile on Today, no count on the sidebar and no row on the chase board — it is
 * history, and history is something a person goes and looks at rather than
 * something pushed at every screen every sixty seconds.
 *
 * So the lists take a `status`, and these are the tests that it filters and
 * that it filters *as well as* the access rule rather than instead of it. The
 * second half is the one worth writing down: two `where` fragments merged with
 * a spread will silently drop the first if they share a key.
 */

import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { prisma } from './fixtures'

let app: INestApplication
let server: string
let desk = ''
let stranger = ''

const as = (email: string) => ({ 'x-dims-dev-user': email })

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  await app.init()
  await app.listen(0)
  server = await app.getUrl()

  const people = await prisma.appUser.findMany({
    select: { email: true, roles: { select: { roleKey: true } } },
  })
  const held = (one: (typeof people)[number]) => one.roles.map((role) => role.roleKey)
  const WIDE = ['SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS', 'APPROVER']
  desk = people.find((one) => held(one).includes('SALES_ADMIN'))?.email ?? ''
  stranger = people.find((one) => !held(one).some((role) => WIDE.includes(role)))?.email ?? ''
  expect(`desk ${Boolean(desk)} stranger ${Boolean(stranger)}`).toBe('desk true stranger true')
}, 120_000)

afterAll(async () => {
  await app?.close()
})

const get = (path: string, email: string) => request(server).get(path).set(as(email)).expect(200)

describe('which cases come back', () => {
  it('sends them all when nobody says otherwise', async () => {
    const all = await get('/api/cases', desk)
    const open = await get('/api/cases?status=open', desk)
    const shut = await get('/api/cases?status=shut', desk)
    expect(open.body.length + shut.body.length).toBe(all.body.length)
  })

  it('calls a case at risk open, because it is the last one to hide', async () => {
    const open = await get('/api/cases?status=open', desk)
    const statuses = new Set<string>(open.body.map((one: { status: string }) => one.status))
    for (const status of statuses) expect(`open holds ${status}`).toBe(`open holds ${status === 'AT_RISK' ? status : 'OPEN'}`)
  })

  it('holds only finished cases in the other half', async () => {
    const shut = await get('/api/cases?status=shut', desk)
    for (const one of shut.body as { status: string }[]) {
      expect(['CLOSED', 'CONVERTED_TO_SALE']).toContain(one.status)
    }
  })

  /** A word nobody recognises is not a licence to filter nothing out silently. */
  it('treats an unknown status as no filter at all', async () => {
    const all = await get('/api/cases', desk)
    const odd = await get('/api/cases?status=sideways', desk)
    expect(odd.body.length).toBe(all.body.length)
  })

  /**
   * The filter is merged into the access rule, not written over it. Spreading
   * two `where` objects that share a key keeps the last one, and the last one
   * here would be the filter.
   */
  it('still only shows a stranger what they are allowed to see', async () => {
    const theirs = await get('/api/cases?status=open', stranger)
    const everyones = await get('/api/cases?status=open', desk)
    expect(theirs.body.length).toBeLessThanOrEqual(everyones.body.length)

    const me = await prisma.appUser.findFirst({ where: { email: stranger }, select: { id: true } })
    for (const one of theirs.body as { requestorUserId: string }[]) {
      expect(one.requestorUserId).toBe(me?.id)
    }
  })
})

describe('which bookings come back', () => {
  it('splits them into the ones still going on and the ones that are over', async () => {
    const live = await get('/api/requests?status=live', desk)
    const over = await get('/api/requests?status=over', desk)
    expect(live.body.length + over.body.length).toBe(await prisma.demoRequest.count())
  })

  /**
   * The cap took 200 rows, newest first, and said nothing. On 324 requests the
   * desk could not see 124 of them, and because the order is newest first the
   * ones it dropped were the oldest -- which is exactly where a booking stuck
   * for thirty-one days lives.
   */
  it('says so on a header when the cap bites', async () => {
    const total = await prisma.demoRequest.count()
    const all = await get('/api/requests', desk)
    if (total < 500) {
      expect(all.body.length).toBe(total)
      expect(all.headers['x-truncated']).toBeUndefined()
      return
    }
    expect(all.body.length).toBe(500)
    expect(all.headers['x-truncated']).toBe('500')
    expect(Number(all.headers['x-total-count'])).toBe(total)
  })

  it('calls a fulfilled booking over — the case has taken it on', async () => {
    const live = await get('/api/requests?status=live', desk)
    for (const one of live.body as { status: string }[]) {
      expect(['FULFILLED', 'REJECTED', 'WITHDRAWN']).not.toContain(one.status)
    }
  })

  /**
   * "With Sales Admin" is a person-shaped fact with the person left out, and
   * `heldBy` is meant to fill it in. It was filled in with the wrong person.
   *
   * The name comes off the reservation, because that is where a desk claim is
   * recorded - but a requestor who picks a specific unit in the catalogue
   * holds one from the moment they submit, and the review only promotes it.
   * So on every booking made that way the holder was the requestor, and their
   * own page said "Sales Admin - checked by Arjun Pike".
   *
   * Nobody having claimed it is a true answer. The wrong name is not.
   */
  it('never names the person waiting as the desk holding it', async () => {
    const all = await get('/api/requests', desk)
    const rows = all.body as { requestRef: string; requestor: string; raisedBy: string | null; heldBy: string | null }[]
    const mistaken = rows.filter((one) => one.heldBy && [one.requestor, one.raisedBy].includes(one.heldBy))
    expect(mistaken.map((one) => `${one.requestRef}: held by ${one.heldBy ?? ''}`)).toEqual([])

    // And the booking the seed binds a unit to at submit is one of them.
    expect(rows.some((one) => one.heldBy === null)).toBe(true)
  })

  /** The case page loaded all two hundred to find the one it was about. */
  it('answers with one case worth of bookings', async () => {
    const all = await get('/api/requests', desk)
    const withCase = (all.body as { demoCaseId: string | null }[]).find((one) => one.demoCaseId)
    expect(withCase).toBeTruthy()

    const mine = await get(`/api/requests?caseId=${withCase?.demoCaseId}`, desk)
    expect(mine.body.length).toBeGreaterThan(0)
    for (const one of mine.body as { demoCaseId: string }[]) {
      expect(one.demoCaseId).toBe(withCase?.demoCaseId)
    }
  })
})
