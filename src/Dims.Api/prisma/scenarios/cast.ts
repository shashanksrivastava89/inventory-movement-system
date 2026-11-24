/**
 * The people and places the scenarios use, found rather than invented.
 *
 * Everything here already exists because `prisma/seed.ts` put it there from a
 * file the business supplied: the approval matrix names the approvers, the
 * asset register names the instruments, the SAP extract names the customers.
 * Inventing a second Arjun Pike would give the scenarios a cast nobody
 * recognises and, worse, an approval matrix that does not route.
 *
 * So this resolves against what is there and says plainly what is missing,
 * rather than creating it — a scenario seed that silently conjures its own
 * approver is a scenario seed that passes on a database where approval is
 * broken.
 */

import type { PrismaClient, RoleKey } from '@prisma/client'

export interface Cast {
  /** Raises bookings for himself. */
  readonly requestor: string
  /** A second requestor, so "raised for somebody else" has somebody else. */
  readonly holder: string
  /** The desk: reviews, ships, receives. */
  readonly salesAdmin: string
  /** Decides LSG bookings. */
  readonly approver: string
}

/**
 * The people the approval matrix names for one requester, read off his route.
 *
 * The demo cast above is off the matrix on purpose — Arjun is invented — so the
 * scenarios that walk the matrix's road are walked for Jairaj Ware, a sales
 * rep the business's file names, and everybody else is whoever his row says.
 * Asserted once, by name: if the file stops naming him, the seed says so here
 * rather than routing to somebody it guessed.
 */
export interface MatrixCast {
  readonly requester: string
  readonly reviewer: string
  readonly desk: string
  readonly manager: string
  readonly extension: string
  /** IT, who turns the switch. */
  readonly it: string
}

export const MATRIX_REQUESTER = 'jairaj_ware@example.com'

export async function findMatrixCast(prisma: PrismaClient): Promise<MatrixCast> {
  const route = await prisma.approvalRoute.findFirst({
    where: { isActive: true, requester: { email: MATRIX_REQUESTER } },
    select: {
      reviewer: { select: { email: true } },
      desk: {
        select: {
          email: true,
          isGroup: true,
          members: {
            where: { member: { isActive: true } },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: { member: { select: { email: true } } },
          },
        },
      },
      manager: { select: { email: true } },
      extension: { select: { email: true } },
    },
  })
  if (!route?.reviewer || !route.desk || !route.manager || !route.extension) {
    throw new Error(
      `The matrix scenarios are walked for ${MATRIX_REQUESTER}, and the approval matrix on this database ` +
        'does not name a reviewer, desk, manager and extension approver for him. Run `npm run seed` first.',
    )
  }
  return {
    requester: await personWithRole(prisma, 'REQUESTOR', MATRIX_REQUESTER),
    reviewer: await personWithRole(prisma, 'REVIEWER', route.reviewer.email),
    /*
     * From v3 the matrix names sa_india@, a group mailbox, as the desk. Nobody
     * signs in as a mailbox: whoever reads it does, as themselves.
     */
    desk: await personWithRole(
      prisma,
      'SALES_ADMIN',
      route.desk.isGroup ? (route.desk.members[0]?.member.email ?? route.desk.email) : route.desk.email,
    ),
    manager: await personWithRole(prisma, 'APPROVER', route.manager.email),
    extension: await personWithRole(prisma, 'APPROVER', route.extension.email),
    it: await personWithRole(prisma, 'SYS_ADMIN', 'shashank_srivastava@example.com'),
  }
}

export interface Place {
  readonly id: string
  readonly name: string
  readonly city: string
}

export interface Ground {
  readonly cast: Cast
  /** Where everything starts and comes back to. */
  readonly home: Place
  /** A real SAP customer to ship to, with a GSTIN so the tax split is real. */
  readonly customerId: string
  readonly customerName: string
  /** A second one, for the booking that goes on rather than home. */
  readonly nextCustomerId: string
  readonly nextCustomerName: string
  readonly nextCustomerCity: string
}

async function personWithRole(prisma: PrismaClient, roleKey: RoleKey, prefer?: string): Promise<string> {
  /*
   * A named person is that person, or a refusal. This used to fall back to
   * whoever held the role first alphabetically, which for APPROVER is Beauden
   * Vasquez -- CDG -- so an LSG scenario whose approver had gone missing was
   * quietly sent to the other division and failed three stages later, far
   * from the cause.
   */
  if (prefer) {
    const wanted = await prisma.appUser.findFirst({
      where: { email: prefer, isActive: true, roles: { some: { roleKey } } },
      select: { email: true },
    })
    if (wanted) return wanted.email
    throw new Error(
      `The scenarios need ${prefer} as ${roleKey}, and this database does not have them. Run \`npm run seed\` first.`,
    )
  }

  const anyone = await prisma.appUser.findFirst({
    where: { isActive: true, roles: { some: { roleKey } } },
    orderBy: { email: 'asc' },
    select: { email: true },
  })
  if (!anyone) {
    throw new Error(
      `No active user holds ${roleKey}. The scenario seed drives the real API, so it needs a real ` +
        `person for each part. Run \`npm run seed\` first.`,
    )
  }
  return anyone.email
}

export async function findGround(prisma: PrismaClient): Promise<Ground> {
  const home = await prisma.location.findFirst({
    where: { isOriginWarehouse: true },
    select: { id: true, name: true, city: true },
  })
  if (!home) throw new Error('No origin warehouse is flagged. Run `npm run seed` first.')

  /**
   * A customer with a GSTIN, because the challan's tax split derives from it
   * and a scenario that prints an unregistered recipient everywhere would hide
   * the one case that is genuinely interesting.
   */
  const [customer, next] = await prisma.customer.findMany({
    where: { gstin: { not: null }, isActive: true, city: { not: home.city } },
    orderBy: { name: 'asc' },
    take: 2,
    select: { id: true, name: true, city: true },
  })
  if (!customer || !next) {
    throw new Error('Fewer than two customers with a GSTIN outside Chennai. Run `npm run seed` first.')
  }

  return {
    cast: {
      // Arjun is an invented demo persona and keeps his dotted address; the
      // people from the approval matrix are underscored, which is how the
      // wrong Constance was picked the first time.
      requestor: await personWithRole(prisma, 'REQUESTOR', 'arjun.pike@example.com'),
      holder: await personWithRole(prisma, 'REQUESTOR', 'constance_condron@example.com'),
      salesAdmin: await personWithRole(prisma, 'SALES_ADMIN', 'jorja_dornan@example.com'),
      approver: await personWithRole(prisma, 'APPROVER', 'feargal_butala@example.com'),
    },
    home: { id: home.id, name: home.name, city: home.city },
    customerId: customer.id,
    customerName: customer.name,
    nextCustomerId: next.id,
    nextCustomerName: next.name,
    nextCustomerCity: next.city ?? 'Mumbai',
  }
}
