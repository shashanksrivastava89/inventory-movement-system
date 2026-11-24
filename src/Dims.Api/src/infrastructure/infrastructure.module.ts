import { Global, Module } from '@nestjs/common'
import { AuditService } from './audit.service'
import { OriginService } from './origin.service'
import { OutboxService } from './outbox.service'
import { PrismaService } from './prisma.service'
import { SettingsService } from './settings.service'
import { JobRunnerService } from './job-runner.service'
import { StorageService } from './storage.service'
import { IdentityService } from '../common/identity'
import { AccessService } from '../common/access.service'
import { OwnerOrGuard } from '../common/owner-or.guard'

/**
 * Everything a use case needs and nothing it owns: the database, the single
 * audit writer, the outbox, configuration, blob storage and identity.
 *
 * Global because these are cross-cutting by definition — a feature module that
 * had to import the audit writer might reasonably decide not to.
 */
@Global()
@Module({
  providers: [
    PrismaService,
    AuditService,
    OutboxService,
    SettingsService,
    JobRunnerService,
    StorageService,
    IdentityService,
    OriginService,
    AccessService,
    OwnerOrGuard,
  ],
  exports: [
    PrismaService,
    AuditService,
    OutboxService,
    SettingsService,
    JobRunnerService,
    StorageService,
    IdentityService,
    OriginService,
    AccessService,
    OwnerOrGuard,
  ],
})
export class InfrastructureModule {}
