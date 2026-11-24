/**
 * The approval matrix, taken in: people, their roles, and who their requests
 * go to.
 *
 * One writer, shared by the import screen and the seed, so a matrix applied
 * by uploading it and a matrix applied by deploying it cannot come out
 * different. A version is applied whole: rows the file carries are written,
 * and a route the file no longer carries is retired — deactivated, not
 * deleted, because the steps of requests already sent point at it.
 *
 * What it does not do is take anything away from a person. Being dropped from
 * the sheet retires their route; whether they keep their access is a decision
 * for User Management, where somebody can see who they are before deciding.
 */

import type { PrismaClient, RoleKey } from '@prisma/client'
import type { Tx } from '../infrastructure/prisma.service'
import { forgetPerson } from '../common/identity'
import {
  matrixRowKey,
  peopleOfMatrix,
  type Division,
  type MatrixRole,
  type MatrixRow,
} from '../domain/approval-matrix-sheet'
import { nameFromAddress } from '../domain/names'

type Db = Tx | PrismaClient

/** A route as a file row, for the export and for comparing. */
export interface RouteAsRow extends MatrixRow {
  readonly key: string
}

/** Every route that is live, as the file would write it. */
export async function currentMatrix(db: Db): Promise<RouteAsRow[]> {
  const routes = await db.approvalRoute.findMany({
    where: { isActive: true },
    orderBy: [{ sheetRow: 'asc' }, { createdAt: 'asc' }],
    include: {
      requester: { select: { email: true } },
      reviewer: { select: { email: true } },
      desk: { select: { email: true } },
      manager: { select: { email: true } },
      extension: { select: { email: true } },
    },
  })
  return routes.map((route) => {
    const row: MatrixRow = {
      serial: route.sheetRow,
      division: route.division as Division,
      team: route.team,
      region: route.region,
      requester: route.requester.email,
      reviewer: route.reviewer?.email ?? null,
      desk: route.desk?.email ?? null,
      manager: route.manager?.email ?? '',
      extension: route.extension?.email ?? null,
    }
    return { ...row, key: matrixRowKey(row) }
  })
}

/** What changed between a stored route and a file row, column by column. */
export function routeChanges(
  before: MatrixRow | undefined,
  after: MatrixRow,
): { field: string; from: string | null; to: string | null }[] {
  const columns: (keyof MatrixRow)[] = ['reviewer', 'desk', 'manager', 'extension']
  if (!before) return columns.map((field) => ({ field, from: null, to: (after[field] as string | null) ?? null }))
  return columns
    .filter((field) => (before[field] ?? null) !== (after[field] ?? null))
    .map((field) => ({ field, from: (before[field] as string | null) ?? null, to: (after[field] as string | null) ?? null }))
}

const ROLE_OF: Readonly<Record<MatrixRole, RoleKey>> = {
  REQUESTOR: 'REQUESTOR',
  REVIEWER: 'REVIEWER',
  SALES_ADMIN: 'SALES_ADMIN',
  APPROVER: 'APPROVER',
}

/**
 * Writes the rows: everybody they name as a person with the roles their
 * columns give, then a route per row. Returns how many routes it wrote.
 *
 * A person the directory already knows keeps their name; one DIMS has never
 * seen gets a name guessed from their address and no `entraObjectId`, which
 * is the mark Graph reconciles against later.
 */
export async function applyMatrixRows(
  db: Db,
  rows: readonly MatrixRow[],
  retire: readonly string[] = [],
): Promise<{ routes: number; people: number; retired: number }> {
  const home = await db.location.findFirst({ where: { isOriginWarehouse: true }, select: { id: true } })
  const everyone = peopleOfMatrix(rows)

  const ids = new Map<string, string>()
  let created = 0
  for (const [address, person] of everyone) {
    const existing = await db.appUser.findUnique({
      where: { email: address },
      select: { id: true, division: true, isGroup: true },
    })
    // A group mailbox has no division: it reads for every lane that names it.
    const user = existing
      ? existing.division === null && person.division && !existing.isGroup
        ? await db.appUser.update({ where: { id: existing.id }, data: { division: person.division } })
        : existing
      : await db.appUser.create({
          data: {
            email: address,
            displayName: nameFromAddress(address),
            division: person.division,
            defaultLocationId: home?.id ?? null,
          },
        })
    if (!existing) created += 1
    ids.set(address, user.id)
    for (const role of person.roles) {
      await db.appRoleAssignment.upsert({
        where: { userId_roleKey: { userId: user.id, roleKey: ROLE_OF[role] } },
        update: {},
        create: { userId: user.id, roleKey: ROLE_OF[role] },
      })
    }
    forgetPerson(address)
  }

  const idOf = (address: string | null): string | null => (address ? (ids.get(address) ?? null) : null)
  let written = 0
  for (const row of rows) {
    const requesterUserId = idOf(row.requester)
    if (!requesterUserId) continue
    const data = {
      reviewerUserId: idOf(row.reviewer),
      deskUserId: idOf(row.desk),
      managerUserId: idOf(row.manager),
      extensionUserId: idOf(row.extension),
      sheetRow: row.serial,
      isActive: true,
    }
    await db.approvalRoute.upsert({
      where: {
        requesterUserId_division_team_region: {
          requesterUserId,
          division: row.division,
          team: row.team,
          region: row.region,
        },
      },
      update: data,
      create: { requesterUserId, division: row.division, team: row.team, region: row.region, ...data },
    })
    written += 1
  }

  let retired = 0
  if (retire.length) {
    const live = await currentMatrix(db)
    const gone = live.filter((route) => retire.includes(route.key))
    for (const route of gone) {
      const requester = await db.appUser.findUnique({ where: { email: route.requester }, select: { id: true } })
      if (!requester) continue
      const result = await db.approvalRoute.updateMany({
        where: { requesterUserId: requester.id, division: route.division, team: route.team, region: route.region },
        data: { isActive: false },
      })
      retired += result.count
    }
  }

  return { routes: written, people: created, retired }
}
