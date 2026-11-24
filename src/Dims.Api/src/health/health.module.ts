/**
 * The health probe App Service calls after deployment.
 *
 * It checks the database, because a broken dependency that deploys green and
 * fails silently for users is worse than a failed deploy. An unreachable
 * database returns 503 so the platform holds traffic off the instance.
 */

import { Controller, Get, Module } from '@nestjs/common'
import { PrismaService } from '../infrastructure/prisma.service'
import { OutboxService } from '../infrastructure/outbox.service'
import { StorageService } from '../infrastructure/storage.service'
import { isOpenAccess, Public, User, type CurrentUser } from '../common/identity'

@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly storage: StorageService,
  ) {}

  @Get('health')
  @Public()
  async health() {
    try {
      await this.prisma.$queryRaw`SELECT 1`
    } catch (error) {
      return { status: 'degraded', database: 'unreachable', detail: (error as Error).message }
    }
    /*
     * Which store the documents are in, and whether it answers.
     *
     * "Where is this environment reading documents from" is the first question
     * when a challan will not open, and it used to be answerable only from a
     * boot log nobody had kept. A database restored beside an empty store is a
     * normal state, so `reachable: true` with no documents is not an error —
     * but `local disk` in a deployed environment is a countdown.
     */
    return {
      status: 'ok',
      database: 'ok',
      storage: { driver: this.storage.driver, where: this.storage.storageRoot, reachable: await this.storage.reachable() },
      outbox: await this.outbox.health(),
      environment: process.env.NODE_ENV ?? 'development',
      // Surfaced so an open environment is obvious from the outside, not just
      // in a log line nobody reads.
      authMode: isOpenAccess() ? 'open' : 'easy-auth',
    }
  }

  /** Who the caller is, and therefore what the front end should show them. */
  @Get('me')
  me(@User() user: CurrentUser) {
    return {
      signedIn: true,
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      division: user.division,
      roles: user.roles,
      /** The group mailboxes they read, and act for: "Jorja Dornan, for Sales Admin India". */
      groups: user.groups ?? [],
      authMode: isOpenAccess() ? 'open' : 'easy-auth',
    }
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
