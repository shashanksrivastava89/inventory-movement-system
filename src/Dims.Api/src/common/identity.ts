/**
 * Identity.
 *
 * Sign-in is Azure App Service Easy Auth, which authenticates the request
 * before it reaches this process. There is no authentication library here, no
 * login route, no token exchange and no password anywhere in the system
 * (blueprint AP-9, section 13).
 *
 * Easy Auth injects `x-ms-client-principal-name` and a base64 principal blob.
 * We trust those headers because the platform strips any inbound copy before
 * forwarding — that is the whole security model, and it only holds while the
 * app is reachable exclusively through App Service.
 *
 * Roles come from the database, keyed on the signed-in email, so a role change
 * takes effect without a redeploy and there is exactly one place that decides
 * what a person may do.
 */

import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import type { RoleKey } from '@prisma/client'
import { DomainError, NotEntitledError } from './domain-error'
import { TtlCache } from './ttl-cache'
import { PrismaService } from '../infrastructure/prisma.service'

/** A group mailbox a person acts for. See `GroupMember`. */
export interface GroupRef {
  readonly id: string
  readonly email: string
  readonly displayName: string
}

export interface CurrentUser {
  readonly id: string
  readonly email: string
  readonly displayName: string
  readonly division: 'LSG' | 'CDG' | null
  /**
   * What they may do: their own roles and those of every group mailbox they
   * are in. A member of sa_india@ is at the desk because the matrix names the
   * mailbox there, not because each of them was given the role one by one.
   */
  readonly roles: readonly RoleKey[]
  /** The group mailboxes they act for. Absent for the system and the link holder. */
  readonly groups?: readonly GroupRef[] | undefined
}

/**
 * Everybody this person answers for: themselves, and each group they are in.
 *
 * A step or an extension that names a group mailbox is anyone's in it -- the
 * rule the Japan returns project settled on for its service review, keyed on
 * the group rather than on one global team so a second mailbox is a second
 * group and not a second flag.
 */
export function actingIds(actor: Pick<CurrentUser, 'id' | 'groups'>): string[] {
  return [actor.id, ...(actor.groups ?? []).map((group) => group.id)]
}

/** Whether a step naming `userId` is this person's to act on. */
export function actsFor(actor: Pick<CurrentUser, 'id' | 'groups'>, userId: string): boolean {
  return userId === actor.id || (actor.groups ?? []).some((group) => group.id === userId)
}

/**
 * The group they acted through, when the step named a group and not them.
 * What the record keeps beside who decided: "Jorja Dornan for Sales Admin India".
 */
export function throughGroup(
  actor: Pick<CurrentUser, 'id' | 'groups'>,
  named: readonly string[],
): GroupRef | null {
  if (named.includes(actor.id)) return null
  return (actor.groups ?? []).find((group) => named.includes(group.id)) ?? null
}

export interface RequestWithUser extends Request {
  user?: CurrentUser
}

/**
 * True when this environment is deliberately running without sign-in.
 *
 * Local development is always open. A deployed environment is open only if it
 * was configured that way on purpose — AUTH_MODE=open — which is how the UAT
 * box lets the Acme India team test before Entra groups are granted.
 */
export function isOpenAccess(): boolean {
  if (process.env.AUTH_MODE === 'open') return true
  return process.env.NODE_ENV !== 'production'
}

/** Reads the Easy Auth headers. Returns null when nobody is signed in. */
export function principalFromHeaders(req: Request): { email: string; displayName: string } | null {
  const email = req.headers['x-ms-client-principal-name']
  if (typeof email !== 'string' || !email) return null

  let displayName = email
  const encoded = req.headers['x-ms-client-principal']
  if (typeof encoded === 'string' && encoded) {
    try {
      const claims = (JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')).claims ?? []) as {
        typ: string
        val: string
      }[]
      displayName = claims.find((c) => c.typ === 'name')?.val || email
    } catch {
      /* malformed header — treat as no claims */
    }
  }
  return { email, displayName }
}

/**
 * The signed-in person, held briefly.
 *
 * `IdentityGuard` runs before every handler, so this row was read once per
 * request: six times on a cold screen, and again on every poll. Sixty people
 * whose roles change about once a quarter do not need re-reading that often.
 *
 * Thirty seconds is the price of the staleness: a role granted or a person
 * deactivated takes up to that long to bite. Both happen through the seed
 * today, not through a request, and `forgetPerson` is the seam for the day one
 * of them does. A person who does not exist yet is never cached, so somebody
 * newly added can sign in at once.
 */
const PEOPLE = new TtlCache<CurrentUser>(30_000)

/** Called when a person is written, so the next request reads them afresh. */
export function forgetPerson(email: string): void {
  PEOPLE.forget(email.toLowerCase())
}

@Injectable()
export class IdentityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves the signed-in principal to a DIMS user.
   *
   * Easy Auth is the only real path. Two fallbacks exist and both are explicit:
   *
   *   NODE_ENV !== production   local development, where Easy Auth does not run
   *   AUTH_MODE === open        a UAT environment deliberately left open so the
   *                             business team can test without being granted
   *                             Entra access first
   *
   * Open mode is a deployment setting, never a code path chosen by a request,
   * and it is announced at boot and on /api/me so nobody mistakes a UAT box for
   * a secured one. Turning it off is a single app-setting change; no redeploy.
   */
  async resolve(req: Request): Promise<CurrentUser | null> {
    let principal = principalFromHeaders(req)

    if (!principal && isOpenAccess()) {
      // The persona switcher sends this. Where Easy Auth is on, the header
      // above wins and this is ignored entirely.
      const impersonated = req.headers['x-dims-dev-user']
      const email = (typeof impersonated === 'string' && impersonated) || process.env.DEV_USER_EMAIL
      if (email) principal = { email, displayName: email }
    }

    if (!principal) return null

    const email = principal.email.toLowerCase()
    const held = PEOPLE.get(email)
    if (held) return held

    const user = await this.prisma.appUser.findUnique({
      where: { email },
      include: {
        roles: true,
        memberships: {
          where: { group: { isActive: true, isGroup: true } },
          include: {
            group: { select: { id: true, email: true, displayName: true, roles: { select: { roleKey: true } } } },
          },
        },
      },
    })
    if (!user || !user.isActive) return null

    /*
     * A group mailbox never signs in. Nobody holds its password -- the platform
     * would not let them -- but an open environment takes whatever address it
     * is handed, and a switcher that became sa_india@ drew the desk for an
     * identity no person has. Its members sign in as themselves.
     */
    if (user.isGroup) {
      const members = await this.prisma.groupMember.findMany({
        where: { groupId: user.id, member: { isActive: true } },
        select: { member: { select: { displayName: true } } },
        orderBy: { member: { displayName: 'asc' } },
      })
      const names = members.map((one) => one.member.displayName)
      throw new DomainError(
        'GROUP_CANNOT_SIGN_IN',
        names.length
          ? `${user.email} is a group mailbox. Its members sign in as themselves: ${names.join(', ')}.`
          : `${user.email} is a group mailbox, and nobody is in it yet. IT adds members in User Management.`,
      )
    }

    const groups = user.memberships.map((one) => one.group)
    const roles = new Set<RoleKey>(user.roles.map((r) => r.roleKey))
    for (const group of groups) for (const role of group.roles) roles.add(role.roleKey)

    return PEOPLE.set(email, {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      division: user.division,
      roles: [...roles],
      groups: groups.map((group) => ({ id: group.id, email: group.email, displayName: group.displayName })),
    })
  }
}

export const ROLES_KEY = 'dims:roles'
export const PUBLIC_KEY = 'dims:public'

/** Restricts a route to the named roles. Absent means any signed-in user. */
export const Roles = (...roles: RoleKey[]) => SetMetadata(ROLES_KEY, roles)

/**
 * Opens a route to unauthenticated callers. The only legitimate use is the
 * platform health probe, which App Service calls before Easy Auth is in play.
 */
export const Public = () => SetMetadata(PUBLIC_KEY, true)

@Injectable()
export class IdentityGuard implements CanActivate {
  constructor(
    private readonly identity: IdentityService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const req = context.switchToHttp().getRequest<RequestWithUser>()
    const user = await this.identity.resolve(req)

    if (!user) {
      throw new UnauthorizedException({
        code: 'SIGN_IN_REQUIRED',
        message: 'Sign-in required.',
        loginUrl: '/.auth/login/aad',
      })
    }
    req.user = user

    const required = this.reflector.getAllAndOverride<RoleKey[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (required?.length && !required.some((role) => user.roles.includes(role))) {
      throw new NotEntitledError(
        'Your Acme account does not carry the role this action needs.',
        { required, held: user.roles },
      )
    }

    return true
  }
}

export const User = createParamDecorator((_data: unknown, context: ExecutionContext): CurrentUser => {
  const req = context.switchToHttp().getRequest<RequestWithUser>()
  if (!req.user) throw new UnauthorizedException('Sign-in required.')
  return req.user
})
