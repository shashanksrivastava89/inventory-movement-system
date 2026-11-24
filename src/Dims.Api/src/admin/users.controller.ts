/**
 * User Management: who has access to DIMS, what they can do, and who their
 * requests go to.
 *
 * IT's screen, and nobody else's. Everybody the approval matrix names has an
 * account; this is where one is added, given or relieved of a role, switched
 * off, and — for a requester — given a different reviewer, manager or
 * extension approver than the last sheet said.
 *
 * ## What DIMS owns here and what it does not
 *
 * DIMS owns *access*: roles, whether somebody may sign in, and the routes. It
 * does not own identity. A person the directory knows — `entraObjectId` set —
 * has their name and address corrected in Entra, and this screen shows them
 * without offering to change them. A person DIMS typed in from the matrix has
 * a name guessed from their address, and until Graph reconciles them, that
 * guess can be put right here.
 *
 * Every change is audited one row per field that actually moved, and the
 * identity cache is told about both the old and the new address, so a role
 * taken away bites on the next request rather than thirty seconds later.
 */

import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import type { RoleKey } from '@prisma/client'
import { DomainError, NotFoundError } from '../common/domain-error'
import { forgetPerson, Roles, User, type CurrentUser } from '../common/identity'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { AuditService } from '../infrastructure/audit.service'
import { DirectoryService } from '../infrastructure/directory.service'
import { ACME_ADDRESS, nameFromAddress, normaliseAddress } from '../domain/names'

export const ROLE_KEYS: readonly RoleKey[] = [
  'REQUESTOR',
  'REVIEWER',
  'SALES_ADMIN',
  'APPROVER',
  'FINANCE_ASSETS',
  'FINANCE_INDIA',
  'SYS_ADMIN',
]

/** The role a column of the matrix gives whoever it names. */
const ROLE_FOR_COLUMN = {
  requesterUserId: 'REQUESTOR',
  reviewerUserId: 'REVIEWER',
  deskUserId: 'SALES_ADMIN',
  managerUserId: 'APPROVER',
  extensionUserId: 'APPROVER',
} as const satisfies Record<string, RoleKey>

type RouteColumn = Exclude<keyof typeof ROLE_FOR_COLUMN, 'requesterUserId'>
const ROUTE_COLUMNS: readonly RouteColumn[] = ['reviewerUserId', 'deskUserId', 'managerUserId', 'extensionUserId']

class AddPersonDto {
  @IsString() @MaxLength(200) email!: string
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) displayName?: string
  @IsOptional() @IsIn(['LSG', 'CDG']) division?: 'LSG' | 'CDG'
  @IsOptional() @IsArray() @IsIn(ROLE_KEYS, { each: true }) roles?: RoleKey[]
  /** A shared mailbox or a list: it never signs in, and its members act for it. */
  @IsOptional() @IsBoolean() isGroup?: boolean
}

class AddMemberDto {
  @IsString() userId!: string
}

class ReplaceDto {
  @IsString() fromUserId!: string
  @IsString() toUserId!: string
  /** Say what would change and change nothing. */
  @IsOptional() @IsBoolean() preview?: boolean
}

/** The matrix's four people columns, in the order a request meets them. */
const LEVELS = [
  { key: 'reviewerUserId', title: 'FAS cross-check', kind: 'REVIEW', says: 'reads it first' },
  { key: 'deskUserId', title: 'Sales Admin', kind: 'DESK', says: 'the desk' },
  { key: 'managerUserId', title: 'Sales Manager', kind: 'APPROVE', says: 'approves it' },
  { key: 'extensionUserId', title: 'If extension needed', kind: 'EXTENSION', says: 'decides an overrun' },
] as const satisfies readonly { key: RouteColumn; title: string; kind: string; says: string }[]

/** Absent means leave it; for division, an empty string means clear it. */
class EditPersonDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) displayName?: string
  @IsOptional() @IsString() @MaxLength(200) email?: string
  @IsOptional() @IsIn(['LSG', 'CDG', '']) division?: 'LSG' | 'CDG' | ''
  @IsOptional() @IsBoolean() isActive?: boolean
  @IsOptional() @IsArray() @IsIn(ROLE_KEYS, { each: true }) roles?: RoleKey[]
  /**
   * The address is a group mailbox rather than a person. The matrix import
   * makes an account for every address it names and cannot tell a mailbox
   * from a colleague; this is how IT says which it was.
   */
  @IsOptional() @IsBoolean() isGroup?: boolean
}

class AddRouteDto {
  @IsString() requesterUserId!: string
  @IsIn(['LSG', 'CDG']) division!: 'LSG' | 'CDG'
  @IsString() @MaxLength(40) team!: string
  @IsString() @MaxLength(40) region!: string
  @IsOptional() @IsString() reviewerUserId?: string
  @IsOptional() @IsString() deskUserId?: string
  @IsString() managerUserId!: string
  @IsOptional() @IsString() extensionUserId?: string
}

/** Absent means leave it and an empty string means clear it. */
class EditRouteDto {
  @IsOptional() @IsString() reviewerUserId?: string
  @IsOptional() @IsString() deskUserId?: string
  @IsOptional() @IsString() managerUserId?: string
  @IsOptional() @IsString() extensionUserId?: string
  @IsOptional() @IsBoolean() isActive?: boolean
}

const PERSON = { select: { id: true, displayName: true, email: true, isGroup: true, isActive: true } } as const

/** A member as a group's row lists them. */
const MEMBER = {
  orderBy: { member: { displayName: 'asc' } },
  select: { source: true, member: { select: { id: true, displayName: true, email: true, isActive: true } } },
} as const

@Controller('admin')
@Roles('SYS_ADMIN')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly trail: AuditService,
    private readonly directory: DirectoryService,
  ) {}

  /** Everybody, with their roles and — for a requester — their route. */
  @Get('users')
  async list(@Query('q') q?: string) {
    const term = q?.trim()
    const people = await this.prisma.appUser.findMany({
      where: term
        ? { OR: [{ displayName: { contains: term, mode: 'insensitive' } }, { email: { contains: term, mode: 'insensitive' } }] }
        : {},
      orderBy: [{ isActive: 'desc' }, { displayName: 'asc' }],
      include: {
        roles: { select: { roleKey: true } },
        members: MEMBER,
        memberships: {
          where: { group: { isGroup: true } },
          select: { group: { select: { id: true, displayName: true, email: true, isActive: true, roles: { select: { roleKey: true } } } } },
        },
        routesAsRequester: {
          orderBy: [{ isActive: 'desc' }, { sheetRow: 'asc' }],
          include: { reviewer: PERSON, desk: PERSON, manager: PERSON, extension: PERSON },
        },
        _count: {
          select: {
            routesAsReviewer: { where: { isActive: true } },
            routesAsDesk: { where: { isActive: true } },
            routesAsManager: { where: { isActive: true } },
            routesAsExtension: { where: { isActive: true } },
          },
        },
      },
    })
    const byOrder = (a: RoleKey, b: RoleKey) => ROLE_KEYS.indexOf(a) - ROLE_KEYS.indexOf(b)

    return people.map((person) => ({
      id: person.id,
      email: person.email,
      displayName: person.displayName,
      division: person.division,
      isActive: person.isActive,
      /** Entra holds their name and address; DIMS shows them and does not change them. */
      knownToEntra: person.entraObjectId !== null,
      roles: person.roles.map((role) => role.roleKey).sort(byOrder),
      /** A group mailbox: never signs in; the people below act for it. */
      isGroup: person.isGroup,
      groupSyncedAt: person.groupSyncedAt,
      members: person.isGroup
        ? person.members.map((one) => ({ ...one.member, source: one.source }))
        : [],
      /** The group mailboxes a person acts for, and what each lets them do. */
      groups: person.memberships.map((one) => ({
        id: one.group.id,
        displayName: one.group.displayName,
        email: one.group.email,
        isActive: one.group.isActive,
        roles: one.group.roles.map((role) => role.roleKey).sort(byOrder),
      })),
      routes: person.routesAsRequester.map((route) => ({
        id: route.id,
        division: route.division,
        team: route.team,
        region: route.region,
        sheetRow: route.sheetRow,
        isActive: route.isActive,
        reviewer: route.reviewer,
        desk: route.desk,
        manager: route.manager,
        extension: route.extension,
      })),
      /** How many requesters' routes name them, and as what. */
      reviews: person._count.routesAsReviewer,
      desks: person._count.routesAsDesk,
      approves: person._count.routesAsManager,
      extends: person._count.routesAsExtension,
    }))
  }

  /** Somebody new, with a name guessed from their address unless one is given. */
  @Post('users')
  async add(@Body() dto: AddPersonDto, @User() actor: CurrentUser) {
    const email = normaliseAddress(dto.email)
    if (!ACME_ADDRESS.test(email)) {
      throw new DomainError('NOT_A_ACME_ADDRESS', 'Everybody with access to DIMS has a Acme address.', { email })
    }
    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.appUser.findUnique({ where: { email }, select: { id: true } })
      if (existing) throw new DomainError('ALREADY_EXISTS', `${email} already has an account.`, { id: existing.id })

      const roles = dto.roles?.length ? [...new Set(dto.roles)] : (['REQUESTOR'] as RoleKey[])
      const home = await tx.location.findFirst({ where: { isOriginWarehouse: true }, select: { id: true } })
      const person = await tx.appUser.create({
        data: {
          email,
          displayName: dto.displayName?.trim() || nameFromAddress(email),
          division: dto.division ?? null,
          defaultLocationId: home?.id ?? null,
          isGroup: dto.isGroup === true,
          roles: { create: roles.map((roleKey) => ({ roleKey })) },
        },
      })
      await this.trail.record(tx, {
        entityType: 'AppUser',
        entityId: person.id,
        action: dto.isGroup ? 'GROUP_ADDED' : 'PERSON_ADDED',
        actor,
        detail: { email, displayName: person.displayName, division: person.division, roles, isGroup: person.isGroup },
      })
      forgetPerson(email)
      return { id: person.id, email, displayName: person.displayName }
    })
  }

  @Patch('users/:id')
  async edit(@Param('id') id: string, @Body() dto: EditPersonDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const person = await tx.appUser.findUnique({ where: { id }, include: { roles: true } })
      if (!person) throw new NotFoundError('That person')

      const email = dto.email === undefined ? person.email : normaliseAddress(dto.email)
      const displayName = dto.displayName === undefined ? person.displayName : dto.displayName.trim()
      if ((email !== person.email || displayName !== person.displayName) && person.entraObjectId) {
        throw new DomainError(
          'ENTRA_OWNS_THIS',
          `Entra holds ${person.displayName}'s name and address, so they are corrected there, not here.`,
        )
      }
      if (email !== person.email) {
        if (!ACME_ADDRESS.test(email)) {
          throw new DomainError('NOT_A_ACME_ADDRESS', 'Everybody with access to DIMS has a Acme address.', { email })
        }
        const taken = await tx.appUser.findUnique({ where: { email }, select: { id: true } })
        if (taken) throw new DomainError('ALREADY_EXISTS', `${email} already belongs to somebody else.`)
      }

      const had = person.roles.map((role) => role.roleKey)
      const roles = dto.roles === undefined ? had : [...new Set(dto.roles)]
      const isActive = dto.isActive ?? person.isActive
      if (person.id === actor.id && (!isActive || !roles.includes('SYS_ADMIN'))) {
        throw new DomainError(
          'CANNOT_LOCK_YOURSELF_OUT',
          'That would take your own access to User Management away. Ask another administrator to do it.',
        )
      }

      const division = dto.division === undefined ? person.division : dto.division || null
      const isGroup = dto.isGroup ?? person.isGroup
      if (isGroup && person.id === actor.id) {
        throw new DomainError(
          'CANNOT_LOCK_YOURSELF_OUT',
          'A group mailbox never signs in, so your own account cannot be one. Ask another administrator.',
        )
      }
      if (!isGroup && person.isGroup) {
        const members = await tx.groupMember.count({ where: { groupId: id } })
        if (members) {
          throw new DomainError(
            'GROUP_HAS_MEMBERS',
            `${person.displayName} has ${members === 1 ? 'a member' : `${members} members`}. Take them out first, so nobody loses what the group gave them without being told.`,
          )
        }
      }
      await tx.appUser.update({ where: { id }, data: { email, displayName, division, isActive, isGroup } })
      const added = roles.filter((role) => !had.includes(role))
      const removed = had.filter((role) => !roles.includes(role))
      if (removed.length) await tx.appRoleAssignment.deleteMany({ where: { userId: id, roleKey: { in: removed } } })
      for (const roleKey of added) await tx.appRoleAssignment.create({ data: { userId: id, roleKey } })

      await this.trail.recordChanges(tx, {
        entityType: 'AppUser',
        entityId: id,
        action: 'PERSON_EDITED',
        actor,
        changes: [
          { field: 'email', from: person.email, to: email },
          { field: 'displayName', from: person.displayName, to: displayName },
          { field: 'division', from: person.division, to: division },
          { field: 'isActive', from: String(person.isActive), to: String(isActive) },
          { field: 'roles', from: [...had].sort().join(', '), to: [...roles].sort().join(', ') },
          { field: 'isGroup', from: String(person.isGroup), to: String(isGroup) },
        ],
      })
      forgetPerson(person.email)
      forgetPerson(email)
      // A group's roles are its members': each of them reads afresh.
      if (person.isGroup || isGroup) await this.forgetMembers(tx, id)
      return { id, email, displayName, division, isActive, roles, isGroup }
    })
  }

  // -------------------------------------------------------------------------
  // Group mailboxes
  // -------------------------------------------------------------------------

  /**
   * Somebody who reads a group mailbox, and so acts for it.
   *
   * Kept here before Graph can say, and after it too for a shared mailbox,
   * which the directory cannot list (`infrastructure/directory.service.ts`).
   * A member gains whatever the group may do from their next request.
   */
  @Post('users/:id/members')
  async addMember(@Param('id') id: string, @Body() dto: AddMemberDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const group = await this.groupOf(tx, id)
      const member = await tx.appUser.findUnique({
        where: { id: dto.userId },
        select: { id: true, email: true, displayName: true, isGroup: true },
      })
      if (!member) throw new NotFoundError('That person')
      if (member.isGroup) {
        throw new DomainError('GROUP_IN_GROUP', `${member.displayName} is a group mailbox itself. Add the people who read it.`)
      }
      const already = await tx.groupMember.findUnique({
        where: { groupId_memberId: { groupId: group.id, memberId: member.id } },
        select: { id: true },
      })
      if (already) throw new DomainError('ALREADY_EXISTS', `${member.displayName} is already in ${group.displayName}.`)
      await tx.groupMember.create({ data: { groupId: group.id, memberId: member.id, addedById: actor.id } })
      await this.trail.record(tx, {
        entityType: 'AppUser',
        entityId: group.id,
        action: 'GROUP_MEMBER_ADDED',
        actor,
        detail: { group: group.email, member: member.email, name: member.displayName },
      })
      forgetPerson(member.email)
      return { groupId: group.id, memberId: member.id }
    })
  }

  @Delete('users/:id/members/:memberId')
  async removeMember(@Param('id') id: string, @Param('memberId') memberId: string, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const group = await this.groupOf(tx, id)
      const row = await tx.groupMember.findUnique({
        where: { groupId_memberId: { groupId: group.id, memberId } },
        include: { member: { select: { email: true, displayName: true } } },
      })
      if (!row) throw new NotFoundError('That member')
      if (memberId === actor.id && group.roles.some((role) => role.roleKey === 'SYS_ADMIN')) {
        throw new DomainError(
          'CANNOT_LOCK_YOURSELF_OUT',
          'That would take your own access to User Management away. Ask another administrator to do it.',
        )
      }
      await tx.groupMember.delete({ where: { id: row.id } })
      await this.trail.record(tx, {
        entityType: 'AppUser',
        entityId: group.id,
        action: 'GROUP_MEMBER_REMOVED',
        actor,
        detail: { group: group.email, member: row.member.email, name: row.member.displayName, source: row.source },
      })
      forgetPerson(row.member.email)
      return { groupId: group.id, memberId }
    })
  }

  /**
   * Ask the directory who is in it.
   *
   * A real group's members come in as DIRECTORY rows, and the DIRECTORY rows
   * it no longer lists go; the people added here stay, because they are what
   * DIMS was told by a person. A shared mailbox is answered in words: the
   * directory knows the address and not who opens it.
   */
  @Post('users/:id/members/sync')
  async syncMembers(@Param('id') id: string, @User() actor: CurrentUser) {
    const group = await this.groupOf(this.prisma, id)
    if (!this.directory.connected()) {
      throw new DomainError(
        'DIRECTORY_NOT_CONNECTED',
        'DIMS cannot reach the directory yet, so the members kept here are the ones that count.',
      )
    }
    const answer = await this.directory.membersOf(group.email)
    if (answer.kind !== 'group') {
      return {
        kind: answer.kind,
        added: 0,
        removed: 0,
        said:
          answer.kind === 'mailbox'
            ? `The directory knows ${group.email} as a shared mailbox. Who reads it is Exchange's to say, so its members are kept here.`
            : `The directory does not know ${group.email}. Its members are kept here.`,
      }
    }
    return this.prisma.runInTransaction(async (tx) => {
      const listed = new Set(answer.members.map((one) => one.email))
      let added = 0
      for (const one of answer.members) {
        const person =
          (await tx.appUser.findUnique({ where: { email: one.email }, select: { id: true, isGroup: true } })) ??
          (await tx.appUser.create({
            data: { email: one.email, displayName: one.displayName, entraObjectId: one.objectId },
            select: { id: true, isGroup: true },
          }))
        if (person.isGroup) continue
        const had = await tx.groupMember.findUnique({
          where: { groupId_memberId: { groupId: group.id, memberId: person.id } },
          select: { id: true },
        })
        if (had) continue
        await tx.groupMember.create({ data: { groupId: group.id, memberId: person.id, source: 'DIRECTORY' } })
        forgetPerson(one.email)
        added++
      }
      const gone = await tx.groupMember.findMany({
        where: { groupId: group.id, source: 'DIRECTORY' },
        include: { member: { select: { email: true } } },
      })
      const leaving = gone.filter((row) => !listed.has(row.member.email))
      if (leaving.length) await tx.groupMember.deleteMany({ where: { id: { in: leaving.map((row) => row.id) } } })
      for (const row of leaving) forgetPerson(row.member.email)
      await tx.appUser.update({ where: { id: group.id }, data: { groupSyncedAt: new Date() } })
      await this.trail.record(tx, {
        entityType: 'AppUser',
        entityId: group.id,
        action: 'GROUP_SYNCED',
        actor,
        detail: { group: group.email, added, removed: leaving.length, listed: answer.members.length },
      })
      return { kind: 'group' as const, added, removed: leaving.length, said: `${answer.name}: ${answer.members.length} in the directory.` }
    })
  }

  private async groupOf(db: Tx | PrismaService, id: string) {
    const group = await db.appUser.findUnique({
      where: { id },
      select: { id: true, email: true, displayName: true, isGroup: true, roles: { select: { roleKey: true } } },
    })
    if (!group) throw new NotFoundError('That group')
    if (!group.isGroup) {
      throw new DomainError('NOT_A_GROUP', `${group.displayName} is a person, not a group mailbox. Mark it as one first.`)
    }
    return group
  }

  private async forgetMembers(tx: Tx, groupId: string): Promise<void> {
    const members = await tx.groupMember.findMany({ where: { groupId }, select: { member: { select: { email: true } } } })
    for (const one of members) forgetPerson(one.member.email)
  }

  // -------------------------------------------------------------------------
  // The approval matrix, as the business reads it
  // -------------------------------------------------------------------------

  /**
   * Every lane of the matrix: one row per requester per place, the way Sample
   * Ordering draws its own, with the file it came from.
   *
   * A lane is a row of the business's workbook -- Group, Sub Group, Region, the
   * requester, and the four people a request of theirs meets. Two rows for one
   * requester are two lanes, and a request of theirs is asked of both lanes'
   * people at each level (`resolveChain`). Readable by the desk, whose work
   * the matrix routes; changed by IT.
   */
  @Get('approval-matrix')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async matrix() {
    const [routes, batch] = await Promise.all([
      this.prisma.approvalRoute.findMany({
        orderBy: [{ isActive: 'desc' }, { sheetRow: 'asc' }, { createdAt: 'asc' }],
        include: { requester: PERSON, reviewer: PERSON, desk: PERSON, manager: PERSON, extension: PERSON },
      }),
      this.prisma.importBatch.findFirst({
        where: { sourceType: 'APPROVAL_MATRIX', status: { in: ['APPLIED', 'PARTIALLY_APPLIED'] } },
        orderBy: { appliedAt: 'desc' },
        select: { sourceFileName: true, appliedAt: true, senderAddress: true },
      }),
    ])
    const since = batch?.appliedAt ?? new Date(0)
    const edited = await this.prisma.auditEvent.findMany({
      where: { entityType: 'ApprovalRoute', occurredAt: { gt: since } },
      distinct: ['entityId'],
      select: { entityId: true },
    })

    // "Lane 1", "Lane 2": a requester's rows, numbered in the order the sheet had them.
    const seen = new Map<string, number>()
    const lanes = routes.map((route) => {
      const n = (seen.get(route.requesterUserId) ?? 0) + 1
      seen.set(route.requesterUserId, n)
      return {
        id: route.id,
        sheetRow: route.sheetRow,
        lane: n,
        division: route.division,
        team: route.team,
        region: route.region,
        isActive: route.isActive,
        requester: route.requester,
        reviewer: route.reviewer,
        desk: route.desk,
        manager: route.manager,
        extension: route.extension,
      }
    })

    return {
      source: batch
        ? { fileName: batch.sourceFileName, appliedAt: batch.appliedAt, by: batch.senderAddress }
        : null,
      /** Lanes changed in User Management since that file. */
      editsSince: edited.length,
      levels: LEVELS.map((level) => ({ key: level.key.replace(/UserId$/, ''), title: level.title, kind: level.kind, says: level.says })),
      lanes,
    }
  }

  /** Where the matrix names somebody: every lane, and as what. */
  @Get('approval-matrix/people/:id')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async named(@Param('id') id: string) {
    const person = await this.prisma.appUser.findUnique({
      where: { id },
      select: { id: true, displayName: true, email: true, isActive: true, isGroup: true, roles: { select: { roleKey: true } } },
    })
    if (!person) throw new NotFoundError('That person')
    const routes = await this.prisma.approvalRoute.findMany({
      where: {
        isActive: true,
        OR: [{ requesterUserId: id }, ...LEVELS.map((level) => ({ [level.key]: id }))],
      },
      orderBy: { sheetRow: 'asc' },
      include: { requester: PERSON },
    })
    return {
      person: { ...person, roles: person.roles.map((role) => role.roleKey) },
      named: routes.flatMap((route) => [
        ...(route.requesterUserId === id
          ? [{ laneId: route.id, sheetRow: route.sheetRow, requester: route.requester.displayName, as: 'Requester' }]
          : []),
        ...LEVELS.filter((level) => route[level.key] === id).map((level) => ({
          laneId: route.id,
          sheetRow: route.sheetRow,
          requester: route.requester.displayName,
          as: level.title,
        })),
      ]),
    }
  }

  /**
   * Somebody leaves, somebody takes over: every lane at once.
   *
   * Sample Ordering's "Replace a person". It reaches the four people columns
   * and not the requester -- a requester's lanes are about their own
   * bookings, and a leaver's cases stay theirs until somebody moves them. The
   * person taking over is given the role each column means, as the import
   * would, and each lane is audited as its own change.
   */
  @Post('approval-matrix/replace')
  async replace(@Body() dto: ReplaceDto, @User() actor: CurrentUser) {
    if (dto.fromUserId === dto.toUserId) {
      throw new DomainError('ALREADY_EXISTS', 'That is the same person on both sides.')
    }
    return this.prisma.runInTransaction(async (tx) => {
      const [from, to] = await Promise.all([
        tx.appUser.findUnique({ where: { id: dto.fromUserId }, select: { id: true, displayName: true } }),
        tx.appUser.findUnique({ where: { id: dto.toUserId }, select: { id: true, displayName: true, isActive: true } }),
      ])
      if (!from || !to) throw new NotFoundError('That person')
      const routes = await tx.approvalRoute.findMany({
        where: { isActive: true, OR: LEVELS.map((level) => ({ [level.key]: from.id })) },
      })
      const places = routes.flatMap((route) =>
        LEVELS.filter((level) => route[level.key] === from.id).map((level) => ({ route, column: level.key })),
      )
      if (dto.preview) return { replaced: places.length, lanes: routes.length, from: from.displayName, to: to.displayName }
      if (!to.isActive) {
        throw new DomainError('MATRIX_INCOMPLETE', `${to.displayName} no longer has access to DIMS, so cannot take anything over.`)
      }

      await this.mayBeNamed(
        tx,
        Object.fromEntries([...new Set(places.map((place) => place.column))].map((column) => [column, to.id])),
      )
      for (const route of routes) {
        const next = Object.fromEntries(
          LEVELS.filter((level) => route[level.key] === from.id).map((level) => [level.key, to.id]),
        )
        await tx.approvalRoute.update({ where: { id: route.id }, data: next })
        await this.trail.recordChanges(tx, {
          entityType: 'ApprovalRoute',
          entityId: route.id,
          action: 'ROUTE_EDITED',
          actor,
          changes: Object.keys(next).map((column) => ({
            field: column.replace(/UserId$/, ''),
            from: from.displayName,
            to: to.displayName,
          })),
        })
      }
      return { replaced: places.length, lanes: routes.length, from: from.displayName, to: to.displayName }
    })
  }

  /** A requester added to the matrix without a new file. */
  @Post('routes')
  async addRoute(@Body() dto: AddRouteDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const exists = await tx.approvalRoute.findUnique({
        where: {
          requesterUserId_division_team_region: {
            requesterUserId: dto.requesterUserId,
            division: dto.division,
            team: dto.team.trim(),
            region: dto.region.trim(),
          },
        },
        select: { id: true },
      })
      if (exists) throw new DomainError('ALREADY_EXISTS', 'That requester already has a route for that place.')

      const people = {
        reviewerUserId: dto.reviewerUserId || null,
        deskUserId: dto.deskUserId || null,
        managerUserId: dto.managerUserId,
        extensionUserId: dto.extensionUserId || null,
      }
      await this.mayBeNamed(tx, { requesterUserId: dto.requesterUserId, ...people })
      const route = await tx.approvalRoute.create({
        data: {
          requesterUserId: dto.requesterUserId,
          division: dto.division,
          team: dto.team.trim(),
          region: dto.region.trim(),
          ...people,
        },
      })
      await this.trail.record(tx, {
        entityType: 'ApprovalRoute',
        entityId: route.id,
        action: 'ROUTE_ADDED',
        actor,
        detail: { ...people, requesterUserId: dto.requesterUserId, team: route.team, region: route.region },
      })
      return route
    })
  }

  @Patch('routes/:id')
  async editRoute(@Param('id') id: string, @Body() dto: EditRouteDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const route = await tx.approvalRoute.findUnique({ where: { id } })
      if (!route) throw new NotFoundError('That route')

      const next: Record<RouteColumn, string | null> = {
        reviewerUserId: route.reviewerUserId,
        deskUserId: route.deskUserId,
        managerUserId: route.managerUserId,
        extensionUserId: route.extensionUserId,
      }
      for (const column of ROUTE_COLUMNS) {
        const given = dto[column]
        if (given !== undefined) next[column] = given || null
      }
      if (!next.managerUserId) {
        throw new DomainError('MATRIX_INCOMPLETE', 'Every route needs a Sales Manager: they are the one signature asked for.')
      }
      await this.mayBeNamed(tx, next)
      const isActive = dto.isActive ?? route.isActive
      await tx.approvalRoute.update({ where: { id }, data: { ...next, isActive } })

      const names = await this.namesOf(tx, [...ROUTE_COLUMNS.flatMap((c) => [route[c], next[c]])])
      await this.trail.recordChanges(tx, {
        entityType: 'ApprovalRoute',
        entityId: id,
        action: 'ROUTE_EDITED',
        actor,
        changes: [
          ...ROUTE_COLUMNS.map((column) => ({
            field: column.replace(/UserId$/, ''),
            from: names.get(route[column] ?? '') ?? null,
            to: names.get(next[column] ?? '') ?? null,
          })),
          { field: 'isActive', from: String(route.isActive), to: String(isActive) },
        ],
      })
      return { id, ...next, isActive }
    })
  }

  /**
   * Everybody a route names has to exist and have access, and is given the
   * role their column means — the same thing applying the matrix file does,
   * so a route typed here and a route imported cannot differ.
   */
  private async mayBeNamed(tx: Tx, columns: Partial<Record<keyof typeof ROLE_FOR_COLUMN, string | null>>) {
    for (const [column, userId] of Object.entries(columns) as [keyof typeof ROLE_FOR_COLUMN, string | null][]) {
      if (!userId) continue
      const user = await tx.appUser.findUnique({ where: { id: userId }, select: { id: true, email: true, isActive: true, displayName: true } })
      if (!user) throw new NotFoundError('That person')
      if (!user.isActive) {
        throw new DomainError('MATRIX_INCOMPLETE', `${user.displayName} no longer has access to DIMS, so cannot be named on a route.`)
      }
      await tx.appRoleAssignment.upsert({
        where: { userId_roleKey: { userId, roleKey: ROLE_FOR_COLUMN[column] } },
        update: {},
        create: { userId, roleKey: ROLE_FOR_COLUMN[column] },
      })
      forgetPerson(user.email)
    }
  }

  private async namesOf(tx: Tx, ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))]
    const people = await tx.appUser.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })
    return new Map(people.map((person) => [person.id, person.displayName]))
  }
}
