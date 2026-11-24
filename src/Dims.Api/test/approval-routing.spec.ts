/**
 * Who a purpose routes to.
 *
 * The approval matrix is data, not code (AP-2), and it is the sort of data
 * that changes by somebody saying so in a meeting — which is how these two
 * facts arrived. Both are asserted against the seeded matrix rather than
 * against the seed's own source, so a rule that fails to reach a database
 * fails here.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { prisma } from './fixtures'

const MARKETING = 'F'

let matrix: { categoryCode: string; division: string | null; approver: string; delegate: string | null }[] = []

beforeAll(async () => {
  // `ApprovalMatrix` holds user ids rather than a relation, so the join is here.
  const [rows, people] = await Promise.all([
    prisma.approvalMatrix.findMany({ where: { isOnwardLeg: null } }),
    prisma.appUser.findMany({ select: { id: true, email: true } }),
  ])
  const emailOf = new Map(people.map((one) => [one.id, one.email]))
  matrix = rows.map((row) => ({
    categoryCode: row.categoryCode,
    division: row.division,
    approver: emailOf.get(row.approverUserId ?? '') ?? `no such user: ${row.approverUserId}`,
    delegate: row.delegateUserId ? (emailOf.get(row.delegateUserId) ?? null) : null,
  }))
}, 60_000)

describe('marketing activities and tradeshows', () => {
  /**
   * Asked for by name at the UAT round: it is his budget and his stand. It
   * used to route to the LSG business head along with everything else that had
   * no rule of its own.
   */
  it('goes to Chavvi Hare, whichever division raises it', () => {
    const rows = matrix.filter((row) => row.categoryCode === MARKETING)
    expect(rows.map((row) => `${row.division ?? 'any division'} → ${row.approver}`)).toEqual([
      'any division → chavvi_hare@example.com',
    ])
  })

  it('gives him the role the routing needs, and only that one', async () => {
    const person = await prisma.appUser.findUniqueOrThrow({
      where: { email: 'chavvi_hare@example.com' },
      include: { roles: { select: { roleKey: true } } },
    })
    expect({ name: person.displayName, active: person.isActive, roles: person.roles.map((r) => r.roleKey) }).toEqual({
      name: 'Chavvi Hare',
      active: true,
      roles: ['APPROVER'],
    })
  })

  it('approves nothing else', () => {
    const his = matrix.filter((row) => row.approver === 'chavvi_hare@example.com')
    expect(his.map((row) => row.categoryCode)).toEqual([MARKETING])
  })
})

describe('the rest of the matrix', () => {
  /**
   * Every purpose the business has, routed. A category with no row is a
   * booking that reaches an approvals queue belonging to nobody.
   */
  it('names an approver for every purpose', async () => {
    const categories = await prisma.categoryMaster.findMany({ select: { categoryCode: true } })
    const routed = new Set(matrix.map((row) => row.categoryCode))
    const unrouted = categories.map((one) => one.categoryCode).filter((code) => !routed.has(code))
    expect(unrouted).toEqual([])
  })

  /** Nobody approves their own delegation. */
  it('never makes one person both approver and delegate on a row', () => {
    const both = matrix.filter((row) => row.delegate && row.delegate === row.approver)
    expect(both).toEqual([])
  })
})

describe('one kind of partner, not two', () => {
  /**
   * Distributor and Channel partner were the same party wearing two names,
   * and the only rule that read the field already treated them as one. Two
   * words for one thing is two ways to file the same movement.
   */
  it('has no Distributor left on any address or booking', async () => {
    const [addresses, requests] = await Promise.all([
      prisma.shipToAddress.count({ where: { partyType: 'Distributor' } }),
      prisma.demoRequest.count({ where: { shipToPartyType: 'Distributor' } }),
    ])
    expect({ addresses, requests }).toEqual({ addresses: 0, requests: 0 })
  })

  it('asks for the declaration letter on a channel partner alone', async () => {
    const rules = await prisma.categoryDocumentRequirement.findMany({
      where: { documentTypeCode: 'CHANNEL_PARTNER_LETTER' },
      select: { appliesWhen: true },
    })
    expect(rules.length).toBeGreaterThan(0)
    // Structurally: jsonb does not keep the order the keys were written in.
    for (const rule of rules) {
      expect(rule.appliesWhen).toEqual({ field: 'shipToPartyType', in: ['Channel partner'] })
    }
  })
})
