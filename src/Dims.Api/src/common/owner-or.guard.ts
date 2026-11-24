/**
 * `@OwnerOr` — the read guard, applied at the edge.
 *
 * Reads are guarded here and actions are guarded in the service. That split is
 * not arbitrary: by the time a service is acting it has already loaded the row
 * and knows far more than an id, so `assertMayAct` there costs nothing and
 * reads beside the rule it is protecting. A *read* handler, by contrast,
 * usually does nothing but hand a projection back, and putting the check
 * inside it would mean every one of forty handlers remembering to.
 *
 *   @Get('cases/:id')
 *   @OwnerOr({ subject: 'case' })
 *   detail(@Param('id') id: string) { … }
 *
 * `param` names the route parameter when it is not `id`. `roles` widens the
 * gate for a handler that some role may read regardless of ownership — the
 * audit log, say — and is a union with ownership, never a replacement.
 */

import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
  type CustomDecorator,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { RoleKey } from '@prisma/client'
import { AccessService } from './access.service'
import { assertMayRead } from './access'
import type { RequestWithUser } from './identity'

export type SubjectKind = 'case' | 'leg' | 'request' | 'attachment' | 'task'

export interface OwnerOrOptions {
  readonly subject: SubjectKind
  /** The route parameter holding the id. Defaults to `id`. */
  readonly param?: string
  /** Roles that may read this regardless of whose it is. */
  readonly roles?: readonly RoleKey[]
}

const OWNER_OR_KEY = 'dims:ownerOr'

/** What to call the thing in the not-found sentence. */
const NAMES: Record<SubjectKind, string> = {
  case: 'That case',
  leg: 'That movement',
  request: 'That request',
  attachment: 'That document',
  task: 'That approval',
}

@Injectable()
export class OwnerOrGuard implements CanActivate {
  constructor(
    private readonly access: AccessService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.getAllAndOverride<OwnerOrOptions | undefined>(OWNER_OR_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    // No metadata means the guard was attached without the decorator. Let it
    // through rather than refusing everything: the global IdentityGuard has
    // already established that somebody is signed in.
    if (!options) return true

    const request = context.switchToHttp().getRequest<RequestWithUser>()
    const actor = request.user
    if (!actor) return false

    if (options.roles?.some((role) => actor.roles.includes(role))) return true

    const id = request.params[options.param ?? 'id']
    if (!id) return true

    const subject = await this.resolve(options.subject, id)
    assertMayRead(actor, subject, NAMES[options.subject])
    return true
  }

  private resolve(kind: SubjectKind, id: string) {
    switch (kind) {
      case 'case':
        return this.access.forCase(id)
      case 'leg':
        return this.access.forLeg(id)
      case 'request':
        return this.access.forRequest(id)
      case 'attachment':
        return this.access.forAttachment(id)
      case 'task':
        return this.access.forTask(id)
    }
  }
}

export function OwnerOr(options: OwnerOrOptions): ReturnType<typeof applyDecorators> {
  const metadata: CustomDecorator = SetMetadata(OWNER_OR_KEY, options)
  return applyDecorators(metadata, UseGuards(OwnerOrGuard))
}
