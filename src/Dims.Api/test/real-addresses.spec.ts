/**
 * Jorja, Feargal and Beauden under the addresses Acme actually gives them.
 *
 * The seed invented dotted addresses for its cast, and the approval matrix
 * names the same three people with underscores. They were renamed rather than
 * twinned — same rows, same roles, same history — and this holds that the
 * rename happened and that nothing put the old accounts back.
 */

import { describe, expect, it } from 'vitest'
import { prisma } from './fixtures'

const RENAMED = [
  ['jorja.dornan@example.com', 'jorja_dornan@example.com'],
  ['feargal.butala@example.com', 'feargal_butala@example.com'],
  ['beauden.vasquez@example.com', 'beauden_vasquez@example.com'],
] as const

describe('the three people the seed and the matrix both name', () => {
  it('have no dotted account left', async () => {
    const dotted = await prisma.appUser.findMany({
      where: { email: { in: RENAMED.map(([old]) => old) } },
      select: { email: true },
    })
    expect(dotted).toEqual([])
  })

  it('keep the roles and divisions they had', async () => {
    const people = await prisma.appUser.findMany({
      where: { email: { in: RENAMED.map(([, real]) => real) } },
      select: { email: true, division: true, roles: { select: { roleKey: true } } },
      orderBy: { email: 'asc' },
    })
    const said = people.map((one) => ({
      email: one.email,
      division: one.division,
      roles: one.roles.map((role) => role.roleKey).sort(),
    }))
    expect(said).toEqual([
      { email: 'beauden_vasquez@example.com', division: 'CDG', roles: ['APPROVER'] },
      { email: 'feargal_butala@example.com', division: 'LSG', roles: ['APPROVER'] },
      {
        email: 'jorja_dornan@example.com',
        division: null,
        roles: ['APPROVER', 'FINANCE_ASSETS', 'REQUESTOR', 'SALES_ADMIN', 'SYS_ADMIN'],
      },
    ])
  })

  it('still decide what they decided before', async () => {
    const lsg = await prisma.approvalMatrix.findFirst({
      where: { categoryCode: 'A', division: 'LSG', isOnwardLeg: null },
      select: { approverUserId: true },
    })
    const feargal = await prisma.appUser.findUniqueOrThrow({ where: { email: 'feargal_butala@example.com' } })
    expect(lsg?.approverUserId).toBe(feargal.id)
  })
})
