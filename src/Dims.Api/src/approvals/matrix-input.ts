/**
 * The approval matrix, read for one requester.
 *
 * A plain function over a database handle rather than a method on a service,
 * because two things read the matrix from opposite sides of the module graph:
 * the chain a booking walks (the approvals module, which depends on cases) and
 * the extension an overrun demo asks for (the cases module). Putting the read
 * behind either one's service would make each depend on the other.
 */

import type { PrismaClient, RoleKey } from '@prisma/client'
import { NotFoundError } from '../common/domain-error'
import type { Tx } from '../infrastructure/prisma.service'
import type { ChainInput, ChainPerson, RouteRow } from '../domain/approval-chain'

type Db = Tx | PrismaClient

/** The role a column of the matrix needs its person to hold, to act for it. */
const NEEDS: Readonly<Record<'reviewerUserId' | 'managerUserId' | 'extensionUserId' | 'deskUserId', RoleKey>> = {
  reviewerUserId: 'REVIEWER',
  managerUserId: 'APPROVER',
  extensionUserId: 'APPROVER',
  deskUserId: 'SALES_ADMIN',
}

/**
 * The facts the pure resolvers take, for one requester.
 *
 * A person counts as able to act for a column only if they can sign in *and*
 * hold the role that column means — a reviewer IT has taken REVIEWER away
 * from cannot see a review queue, so routing to them would route to nobody.
 */
export async function matrixInput(
  db: Db,
  requesterUserId: string,
  raiser: { id: string; displayName: string; roles: readonly string[] },
): Promise<ChainInput> {
  const requester = await db.appUser.findUnique({
    where: { id: requesterUserId },
    select: { id: true, displayName: true, isActive: true },
  })
  if (!requester) throw new NotFoundError('That person')

  const rows = await db.approvalRoute.findMany({
    where: { requesterUserId, isActive: true },
    orderBy: [{ sheetRow: 'asc' }, { createdAt: 'asc' }],
  })
  const routes: RouteRow[] = rows.map((row) => ({
    id: row.id,
    reviewerUserId: row.reviewerUserId,
    deskUserId: row.deskUserId,
    managerUserId: row.managerUserId,
    extensionUserId: row.extensionUserId,
  }))

  const needed = new Map<string, Set<RoleKey>>()
  for (const row of rows) {
    for (const column of Object.keys(NEEDS) as (keyof typeof NEEDS)[]) {
      const id = row[column]
      if (!id) continue
      needed.set(id, (needed.get(id) ?? new Set()).add(NEEDS[column]))
    }
  }
  const users = await db.appUser.findMany({
    where: { id: { in: [...needed.keys()] } },
    select: { id: true, displayName: true, isActive: true, roles: { select: { roleKey: true } } },
  })
  const people = new Map<string, ChainPerson>(
    users.map((user) => {
      const held = new Set(user.roles.map((role) => role.roleKey))
      const able = [...(needed.get(user.id) ?? [])].every((role) => held.has(role))
      return [user.id, { id: user.id, name: user.displayName, isActive: user.isActive && able }]
    }),
  )

  return {
    requester: { id: requester.id, name: requester.displayName, isActive: requester.isActive },
    raiser: {
      id: raiser.id,
      name: raiser.displayName,
      isActive: true,
      isDesk: raiser.roles.includes('SALES_ADMIN'),
    },
    routes,
    people,
  }
}
