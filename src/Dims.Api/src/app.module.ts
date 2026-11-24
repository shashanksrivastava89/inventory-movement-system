/**
 * The modular monolith (blueprint AP-6).
 *
 * "One deployable until there is a reason for two. Microservices would add
 * distributed-transaction problems to a system whose core requirement is
 * transactional integrity."
 *
 * Module boundaries are the internal seams: each owns its use cases and its
 * transaction boundaries, and they share only the infrastructure module.
 */

import { Module, type DynamicModule } from '@nestjs/common'
import { APP_FILTER, APP_GUARD } from '@nestjs/core'
import { ScheduleModule } from '@nestjs/schedule'

import { InfrastructureModule } from './infrastructure/infrastructure.module'
import { IdentityGuard } from './common/identity'
import { DomainExceptionFilter } from './common/domain-exception.filter'
import { HealthModule } from './health/health.module'
import { ReferenceModule } from './reference/reference.module'
import { CatalogueModule } from './catalogue/catalogue.module'
import { CustomersModule } from './customers/customers.module'
import { InventoryModule } from './inventory/inventory.module'
import { NumberingModule } from './numbering/numbering.module'
import { RequestsModule } from './requests/requests.module'
import { ApprovalsModule } from './approvals/approvals.module'
import { CasesModule } from './cases/cases.module'
import { RollbackModule } from './rollback/rollback.module'
import { NotificationsModule } from './notifications/notifications.module'
import { AdminModule } from './admin/admin.module'
import { SearchModule } from './admin/search.module'
import { ImportsModule } from './imports/imports.module'
import { JobsModule } from './jobs/jobs.module'

/**
 * The jobs are the one part of DIMS that acts without being asked, and there
 * are two places where that is wrong rather than merely inconvenient.
 *
 * A test boots the application to drive the real services; a reservation
 * sweeper firing halfway through an assertion about a held reservation is a
 * failure that reproduces once in twenty runs and reads like a race in the
 * code under test. The scenario seed drives those same services to build a
 * case in every state; an ageing job moving one of them to OVERDUE while it is
 * being built is a seed that produces something different each time.
 *
 * Neither wants the jobs gone — `jobs.spec.ts` exercises every one of them by
 * calling it, which is the better test because it can say when the job ran.
 * They want them quiet until asked. Without the explorer the @Cron and
 * @Interval decorators are simply never registered.
 */
const scheduling: DynamicModule[] = process.env.DIMS_DISABLE_SCHEDULE === '1' ? [] : [ScheduleModule.forRoot()]

@Module({
  imports: [
    ...scheduling,
    InfrastructureModule,
    HealthModule,
    ReferenceModule,
    CatalogueModule,
    CustomersModule,
    InventoryModule,
    NumberingModule,
    RequestsModule,
    ApprovalsModule,
    CasesModule,
    RollbackModule,
    NotificationsModule,
    AdminModule,
    SearchModule,
    ImportsModule,
    JobsModule,
  ],
  providers: [
    // Every route requires a signed-in Acme account. Routes opt out
    // explicitly with @Public — currently only the health probe.
    { provide: APP_GUARD, useClass: IdentityGuard },
    // A guard refusing a transition is a 422 the user can act on, not a 500.
    { provide: APP_FILTER, useClass: DomainExceptionFilter },
  ],
})
export class AppModule {}
