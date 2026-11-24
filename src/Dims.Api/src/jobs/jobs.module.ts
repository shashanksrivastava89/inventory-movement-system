/**
 * The jobs that make time pass.
 *
 * Everything else in DIMS happens because someone did something. These three
 * happen because a date arrived, and without them the system quietly stops
 * being true: reservations would be held forever, a leg would sit at IN_USE
 * three months past its allowance, and the 180-day statutory limit would pass
 * with nobody told.
 *
 * All three are idempotent and safe to run again — they compute the state that
 * ought to hold and move only what disagrees. That matters because App Service
 * can restart at any moment and because a job that cannot be re-run is a job
 * nobody dares fix.
 *
 * They enqueue rather than send (C-4): the outbox owns delivery, so a job that
 * dies halfway has not half-emailed anybody.
 */

import { JobRunnerService } from '../infrastructure/job-runner.service'
import { approvalReminder, approvalStep } from '../domain/escalation'
import { DAY_MS, utcDayStart } from '../domain/clocks'
import { Controller, Get, Injectable, Logger, Module, Param, Post } from '@nestjs/common'
import { Cron, CronExpression, Interval } from '@nestjs/schedule'
import { PrismaService } from '../infrastructure/prisma.service'
import { NotificationsService } from '../notifications/notifications.service'
import { SettingsService } from '../infrastructure/settings.service'
import { ReservationService } from '../inventory/reservation.service'
import { InventoryModule } from '../inventory/inventory.module'
import { CasesService } from '../cases/cases.service'
import { CasesModule } from '../cases/cases.module'
import { caseClock, legClock, legTone } from '../domain/clocks'
import { shouldRaiseAutoReturn } from '../domain/slotting'
import { audienceOf, dueReminders, expectedArrival, logCodeOf, owedBack, type ReminderCase } from '../domain/reminders'
import { composeReminderMail } from '../domain/reminder-mail'
import { effectivePlan } from '../domain/promise'
import { extendedTo } from '../domain/extension'
import { carrierName } from '../domain/carriers'
import {
  applyLegTransition,
  IllegalTransitionError,
  openLegOf,
  type LegStatus,
} from '../domain/leg-state-machine'
import { Roles, type CurrentUser } from '../common/identity'
import { NotFoundError } from '../common/domain-error'

/**
 * Statuses a leg can still age out of. Anything else has finished. DELIVERED
 * and INSTALLED are here because legs genuinely rest there now — nobody has
 * to declare a demo started for the clock to matter.
 */
const AGEING_STATUSES: LegStatus[] = ['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON']

@Injectable()
export class AgeingJobs {
  private readonly logger = new Logger(AgeingJobs.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly reservations: ReservationService,
    private readonly settings: SettingsService,
    private readonly cases: CasesService,
    private readonly jobs: JobRunnerService,
  ) {}

  /**
   * Every scheduled job goes through here, and only one instance wins.
   *
   * These run on a timer inside the API process, so a second instance means
   * two of everything: two statutory alerts for the same case on the same day,
   * two chases to the same person, two auto-returns racing to raise one leg.
   * Invisible on one instance, which is exactly why it would first be noticed
   * by a customer getting the same email twice.
   *
   * A run somebody else has is not a failure — the caller is a timer, and the
   * next tick tries again.
   */
  private async once(name: string, work: () => Promise<void>): Promise<void> {
    try {
      const ran = await this.jobs.runExclusive(name, work)
      if (ran === null) this.logger.debug(`${name} is running on another instance`)
    } catch (error) {
      // A failed run is not a crash: the next one picks the same rows up.
      this.logger.error(`${name} failed: ${(error as Error).message}`)
    }
  }

  /**
   * Releases holds nobody acted on.
   *
   * Runs often, because the hold is what stops two people promising the same
   * instrument, and a stale one blocks a colleague for no reason. The window
   * itself is configuration — Sales Admin changes it on S1 without a release.
   */
  @Interval(300_000)
  async releaseExpiredReservations(): Promise<void> {
    await this.once('releaseExpiredReservations', async () => {
      const released = await this.prisma.runInTransaction((tx) => this.reservations.expireStale(tx, new Date()))
      if (released) this.logger.log(`Released ${released} reservation(s) whose hold had run out`)
    })
  }

  /**
   * Moves legs to DUE_SOON and OVERDUE, and reminds whoever can act.
   *
   * Hourly rather than daily because a return initiated this morning has to
   * reliably suppress this afternoon's reminder — chasing somebody for an
   * instrument they have already sent back is how people learn to ignore the
   * reminders (blueprint section 10).
   */
  @Cron(CronExpression.EVERY_HOUR)
  async ageLegs(): Promise<void> {
    await this.once('ageLegs', async () => {
      const now = new Date()

      const legs = await this.prisma.movementLeg.findMany({
        where: { status: { in: AGEING_STATUSES } },
        include: {
          demoCase: {
            include: {
              category: { select: { legAgeingBasis: true } },
              requestor: { select: { id: true, email: true, displayName: true } },
              asset: { select: { description1: true } },
            },
          },
        },
      })

      let moved = 0

      for (const leg of legs) {
        const clock = legClock(
          {
            dispatchedAt: leg.dispatchedAt,
            installedAt: leg.installedAt,
            grnRecordedAt: leg.grnRecordedAt,
            deliveredAt: leg.deliveredAt,
            releasedAt: leg.releasedAt,
            maxDurationDays: leg.legMaxDurationDays,
            ageingBasis: leg.demoCase.category.legAgeingBasis,
          },
          now,
        )

        // A category with no deadline never ages out. Regulatory work sits
        // with a customer for as long as it takes, by design.
        if (leg.legMaxDurationDays === null) continue

        const tone = legTone(clock.elapsedDays, leg.legMaxDurationDays)
        const wanted: LegStatus | null = tone === 'RED' ? 'OVERDUE' : tone === 'AMBER' ? 'DUE_SOON' : null
        if (!wanted || wanted === leg.status) continue

        const trigger = wanted === 'OVERDUE' ? 'MARK_OVERDUE' : 'MARK_DUE_SOON'

        try {
          applyLegTransition(leg.status as LegStatus, trigger)
        } catch (error) {
          // The leg moved under us between the read and now. Leave it alone.
          if (error instanceof IllegalTransitionError) continue
          throw error
        }

        await this.prisma.runInTransaction(async (tx) => {
          await tx.movementLeg.update({ where: { id: leg.id }, data: { status: wanted } })
          await tx.legEvent.create({
            data: {
              movementLegId: leg.id,
              eventType: trigger,
              fromStatus: leg.status,
              toStatus: wanted,
              payload: { elapsedDays: clock.elapsedDays, allowanceDays: leg.legMaxDurationDays },
            },
          })
          await this.notifications.notify(tx, 'LEG_REMINDER', {
            legId: leg.id,
            caseId: leg.demoCaseId,
            caseRef: leg.demoCase.caseRef,
            instrument: leg.demoCase.asset.description1,
            elapsedDays: clock.elapsedDays,
            allowanceDays: leg.legMaxDurationDays,
            status: wanted,
          })
        })

        moved += 1
      }

      if (moved) this.logger.log(`Aged ${moved} leg(s) into due-soon or overdue`)
    })
  }

  /**
   * The one with a consequence that cannot be negotiated.
   *
   * A case past 150 days of its 180 is a tax exposure, and unlike the leg
   * clock nobody can reset it. Raised once a day per case — the notification
   * log's unique key does the deduplication, so a restart does not re-alert
   * everyone.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async alertOnStatutoryLimit(): Promise<void> {
    await this.once('alertOnStatutoryLimit', async () => {
      const now = new Date()

      const cases = await this.prisma.demoCase.findMany({
        where: { status: { in: ['OPEN', 'AT_RISK'] }, firstDispatchedAt: { not: null }, grnAt: null },
        include: {
          requestor: { select: { email: true, displayName: true } },
          asset: { select: { description1: true } },
        },
      })

      let alerted = 0

      for (const demoCase of cases) {
        const clock = caseClock(
          {
            firstDispatchedAt: demoCase.firstDispatchedAt,
            grnAt: demoCase.grnAt,
            statutoryLimitDays: demoCase.statutoryLimitDays,
          },
          now,
        )
        if (!clock.started || clock.stopped) continue
        if (clock.remainingDays > 30 && !clock.breached) continue

        // Once a day per case, whatever the job cadence or restarts.
        const scheduledFor = new Date(now.toISOString().slice(0, 10))

        // Keyed on the notification kind, which is what the mail channel will
        // upsert under when it records the send: the row this job writes and
        // the row the delivery updates have to be the same row, or one alert
        // looks like two.
        const existing = await this.prisma.notificationLog.findUnique({
          where: {
            ruleCode_entityType_entityId_scheduledFor: {
              ruleCode: 'CASE_RED_ALERT',
              entityType: 'DemoCase',
              entityId: demoCase.id,
              scheduledFor,
            },
          },
        })
        if (existing) continue

        await this.prisma.runInTransaction(async (tx) => {
          // A case at risk says so on every screen that reads its status, not
          // only in somebody's inbox.
          if (demoCase.status !== 'AT_RISK') {
            await tx.demoCase.update({ where: { id: demoCase.id }, data: { status: 'AT_RISK' } })
            await tx.caseEvent.create({
              data: {
                demoCaseId: demoCase.id,
                eventType: 'CASE_AT_RISK',
                payload: { elapsedDays: clock.elapsedDays, remainingDays: clock.remainingDays },
              },
            })
          }

          await tx.notificationLog.create({
            data: {
              ruleCode: 'CASE_RED_ALERT',
              entityType: 'DemoCase',
              entityId: demoCase.id,
              scheduledFor,
              channel: 'QUEUED',
              recipients: demoCase.requestor.email,
              status: 'QUEUED',
            },
          })

          await this.notifications.notify(tx, 'CASE_RED_ALERT', {
            caseId: demoCase.id,
            caseRef: demoCase.caseRef,
            instrument: demoCase.asset?.description1 ?? null,
            elapsedDays: clock.elapsedDays,
            remainingDays: clock.remainingDays,
            breached: clock.breached,
          })
        })

        alerted += 1
      }

      if (alerted) this.logger.log(`Raised ${alerted} statutory-limit alert(s)`)
    })
  }


  /**
   * Ask again about a decision nobody has made, and widen who is asked.
   *
   * REQ-2026-00110 had waited **thirty days** on Feargal's decision. The matrix
   * says `escalateAfterHours: 48`, and all that ever did was add the delegate
   * to the list of people *allowed* to act — nobody was told, on day two or on
   * day thirty. An escalation with no ladder is a policy with one rung.
   *
   * Hourly, but at most one reminder per task per day, because a job that
   * notices an overdue approval twenty-four times a day is a job that gets
   * filtered to a folder. The rung decides who hears and what it says;
   * `domain/escalation.ts` owns both and is tested on its own.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async chaseApprovals(): Promise<void> {
    await this.once('chaseApprovals', async () => {
      const now = new Date()
      const waiting = await this.prisma.approvalTask.findMany({
        where: { status: 'PENDING', dueAt: { lt: now } },
        select: {
          id: true,
          dueAt: true,
          level: true,
          demoRequestId: true,
          demoRequest: {
            select: {
              requestRef: true,
              requestor: { select: { displayName: true } },
              lines: { select: { product: { select: { description: true } } }, take: 1 },
            },
          },
        },
      })

      let chased = 0
      for (const task of waiting) {
        if (!task.dueAt || !task.demoRequest) continue

        /*
         * When anybody was last told, from the log the send itself writes —
         * rather than a column on the task, which would be a second record of
         * the same fact and would disagree the first time a send failed.
         */
        const last = await this.prisma.notificationLog.findFirst({
          where: { ruleCode: 'APPROVAL_OVERDUE', entityType: 'ApprovalTask', entityId: task.id },
          orderBy: { scheduledFor: 'desc' },
          select: { scheduledFor: true },
        })

        const step = approvalStep({ dueAt: task.dueAt, lastToldAt: last?.scheduledFor ?? null, now })
        if (!step) continue

        const said = approvalReminder(step, {
          requestRef: task.demoRequest.requestRef,
          requestor: task.demoRequest.requestor.displayName,
          instrument: task.demoRequest.lines[0]?.product.description ?? 'an instrument',
          level: task.level,
        })
        const scheduledFor = new Date(utcDayStart(now))

        await this.prisma.runInTransaction(async (tx) => {
          await tx.notificationLog.create({
            data: {
              ruleCode: 'APPROVAL_OVERDUE',
              entityType: 'ApprovalTask',
              entityId: task.id,
              scheduledFor,
              channel: 'RECORDED_NOT_SENT',
              recipients: step.tell.join(', '),
            },
          })
          await this.notifications.notify(tx, 'APPROVAL_OVERDUE', {
            requestId: task.demoRequestId,
            requestRef: task.demoRequest!.requestRef,
            // The step being chased, so its own people are the ones told.
            taskId: task.id,
            subject: said.title,
            body: said.body,
            // The ladder decides the audience, not the registry: the registry
            // entry cannot know it is day thirty rather than day one.
            audienceOverride: step.tell,
          })
        })
        chased += 1
      }

      if (chased) this.logger.log(`Asked again about ${chased} overdue approval(s)`)
    })
  }

  /**
   * Ask again about more time nobody has decided.
   *
   * The same ladder as an approval, for the timing — once a day, from two
   * days after it was asked — and the same rule about who hears: the people
   * the extension names, with the desk added on the rung where an approval
   * would add it. Never granted by default: an instrument waiting on a
   * decision is an overdue instrument, and the reminder says so.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async chaseExtensions(): Promise<void> {
    await this.once('chaseExtensions', async () => {
      const now = new Date()
      const waiting = await this.prisma.demoExtension.findMany({
        where: { status: 'PENDING', dueAt: { lt: now } },
        select: {
          id: true,
          dueAt: true,
          askedTo: true,
          createdAt: true,
          movementLegId: true,
          raisedBy: { select: { displayName: true } },
          candidates: { select: { userId: true } },
          leg: { select: { demoCase: { select: { id: true, caseRef: true, asset: { select: { description1: true } } } } } },
        },
      })

      let chased = 0
      for (const extension of waiting) {
        if (!extension.dueAt) continue
        const last = await this.prisma.notificationLog.findFirst({
          where: { ruleCode: 'EXTENSION_OVERDUE', entityType: 'DemoExtension', entityId: extension.id },
          orderBy: { scheduledFor: 'desc' },
          select: { scheduledFor: true },
        })
        const step = approvalStep({ dueAt: extension.dueAt, lastToldAt: last?.scheduledFor ?? null, now })
        if (!step) continue

        const desk = step.tell.includes('SALES_ADMIN')
          ? await this.prisma.appUser.findMany({
              where: { isActive: true, roles: { some: { roleKey: 'SALES_ADMIN' } } },
              select: { id: true },
            })
          : []
        const tell = [...new Set([...extension.candidates.map((one) => one.userId), ...desk.map((one) => one.id)])]

        await this.prisma.runInTransaction(async (tx) => {
          await tx.notificationLog.create({
            data: {
              ruleCode: 'EXTENSION_OVERDUE',
              entityType: 'DemoExtension',
              entityId: extension.id,
              scheduledFor: new Date(utcDayStart(now)),
              channel: 'RECORDED_NOT_SENT',
              recipients: step.tell.join(', '),
            },
          })
          await this.notifications.notify(tx, 'EXTENSION_OVERDUE', {
            extensionId: extension.id,
            legId: extension.movementLegId,
            caseId: extension.leg.demoCase.id,
            caseRef: extension.leg.demoCase.caseRef,
            instrument: extension.leg.demoCase.asset.description1,
            actorName: extension.raisedBy.displayName,
            elapsedDays: Math.max(1, Math.floor((now.getTime() - extension.createdAt.getTime()) / DAY_MS)),
            dueDate: extension.askedTo.toISOString(),
            onlyUserIds: tell,
          })
        })
        chased += 1
      }

      if (chased) this.logger.log(`Asked again about ${chased} undecided extension(s)`)
    })
  }


  /**
   * Clearing out what nobody can act on any more.
   *
   * The development database carried 2,833 in-app notices whose case, request
   * or movement had been deleted -- mostly by test runs, but the shape is the
   * same in production: a notice is written about a thing and then outlives
   * it. They cannot be opened, they cannot be acted on, and they counted
   * towards the number in the bell, which is how Jorja came to have 743.
   *
   * Three rules, each the least aggressive thing that is clearly right:
   *
   *   - an orphan goes, because there is nothing to open
   *   - a notice read more than ninety days ago goes; it has been seen
   *   - an outbox row sent more than ninety days ago goes; the mailbox is for
   *     reviewing what DIMS composes, not an archive, and `NotificationLog`
   *     keeps the record of what was sent
   *
   * An *unread* notice is never deleted however old it is. A bell that
   * quietly forgets what it was asked to say is worse than a full one.
   */
  /**
   * The reminder schedule (28-Sep): what the requester -- and on a due date the
   * desk -- is asked, and when. See `domain/reminders.ts`.
   *
   * Hourly, like the ageing job, so a demo finished this morning suppresses
   * this afternoon's "Due back". Each milestone is written to the notification
   * log under its own day before it is composed, and the log's unique key is
   * what makes a second instance, a restart or an asked-for run send nothing
   * twice.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async remindOnSchedule(): Promise<void> {
    await this.once('remindOnSchedule', async () => {
      const now = new Date()
      const baseUrl = process.env.APP_BASE_URL?.trim() || null
      const cases = await this.prisma.demoCase.findMany({
        where: { status: { in: ['OPEN', 'AT_RISK'] } },
        include: {
          requestor: {
            select: {
              id: true,
              displayName: true,
              routesAsRequester: {
                where: { isActive: true },
                select: { division: true, manager: { select: { email: true, isActive: true } } },
              },
            },
          },
          asset: { select: { description1: true, serialNumber: true, product: { select: { requiresInstallation: true } } } },
          category: { select: { name: true, legMaxDurationDays: true } },
          requests: { orderBy: { createdAt: 'asc' }, take: 1, select: { id: true, expectedReturnDate: true } },
          legs: {
            orderBy: { legSequence: 'asc' },
            include: {
              shipToAddress: { select: { name: true, city: true, addressLines: true } },
              extensions: { select: { status: true, askedTo: true } },
            },
          },
        },
      })

      let sent = 0
      for (const one of cases) {
        const forward = [...one.legs].reverse().find((leg) => leg.direction === 'FORWARD' && leg.status !== 'CANCELLED' && !!leg.dispatchedAt)
        const planned = effectivePlan(
          one.requests[0]?.expectedReturnDate ?? null,
          forward ? extendedTo(forward) : null,
          forward?.legDueDate ?? null,
        )
        const facts: ReminderCase = {
          caseId: one.id,
          open: true,
          requiresInstallation: one.asset.product?.requiresInstallation ?? null,
          plannedReturnDate: planned,
          legs: one.legs.map((leg) => ({
            id: leg.id,
            direction: leg.direction,
            status: leg.status,
            dispatchedAt: leg.dispatchedAt,
            dispatchMode: leg.dispatchMode,
            deliveredAt: leg.deliveredAt,
            installedAt: leg.installedAt,
            releasedAt: leg.releasedAt,
            legDueDate: leg.legDueDate,
            pickupBookedAt: leg.pickupBookedAt,
            grnRecordedAt: leg.grnRecordedAt,
          })),
        }

        for (const due of dueReminders(facts, now)) {
          const code = logCodeOf(due.rule)
          const key = { ruleCode: code, entityType: 'DemoCase', entityId: one.id, scheduledFor: due.scheduledFor }
          const already = await this.prisma.notificationLog.findUnique({
            where: { ruleCode_entityType_entityId_scheduledFor: key },
          })
          if (already) continue

          const leg = one.legs.find((each) => each.id === due.legId) ?? forward
          const at = leg?.direction === 'RETURN' ? (forward?.shipToAddress ?? leg.shipToAddress) : leg?.shipToAddress
          const lanes = one.requestor.routesAsRequester
          const lane = lanes.find((route) => route.division === one.division) ?? lanes[0]
          const manager = due.copyManager && lane?.manager?.isActive ? lane.manager.email : null
          const mail = composeReminderMail({
            rule: due.rule,
            instrument: one.asset.description1,
            serialNumber: one.asset.serialNumber,
            customer: at?.name ?? 'the customer',
            city: at?.city ?? null,
            address: [at?.addressLines, at?.city].filter(Boolean).join(', ') || null,
            requestorName: one.requestor.displayName,
            requestId: one.requests[0]?.id ?? null,
            caseRef: one.caseRef,
            carrier: leg?.carrierCode ? carrierName(leg.carrierCode) : null,
            awbNumber: leg?.awbNumber ?? null,
            purpose: one.category.name,
            allowanceDays: forward?.legMaxDurationDays ?? one.category.legMaxDurationDays ?? null,
            dispatchedAt: leg?.dispatchedAt ?? null,
            expectedAt: forward ? expectedArrival(forward) : null,
            deliveredAt: forward?.deliveredAt ?? null,
            installedAt: forward?.installedAt ?? null,
            dueAt: forward ? owedBack(facts, forward) : null,
            plannedReturnDate: planned,
            daysOver: due.daysOver,
            copyManager: due.copyManager,
            pickupDate: leg?.pickupDate ?? null,
            baseUrl,
            now,
          })

          try {
            await this.prisma.runInTransaction(async (tx) => {
              await tx.notificationLog.create({
                data: { ...key, channel: 'EMAIL', recipients: audienceOf(due.rule).join(', '), status: 'SENT', sentAt: now },
              })
              await this.notifications.notify(tx, 'REMINDER', {
                caseId: one.id,
                caseRef: one.caseRef,
                legId: due.legId,
                instrument: one.asset.description1,
                serialNumber: one.asset.serialNumber,
                subject: mail.subject,
                body: mail.body,
                html: mail.html,
                line: mail.subject,
                audienceOverride: audienceOf(due.rule),
                ...(manager ? { extraEmails: [manager] } : {}),
              })
            })
            sent += 1
          } catch (error) {
            // Another instance wrote the same milestone a moment ago: it went once.
            if ((error as { code?: string }).code !== 'P2002') throw error
          }
        }
      }
      if (sent) this.logger.log(`Sent ${sent} reminder(s) on the schedule`)
    })
  }

  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async pruneNotifications(): Promise<void> {
    await this.once('pruneNotifications', async () => {
      const ninetyDaysAgo = new Date(Date.now() - 90 * DAY_MS)

      const orphans = await this.prisma.$executeRaw`
        DELETE FROM "InAppNotification" AS n
        WHERE n."entityId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "DemoCase" c WHERE c."id" = n."entityId")
          AND NOT EXISTS (SELECT 1 FROM "DemoRequest" r WHERE r."id" = n."entityId")
          AND NOT EXISTS (SELECT 1 FROM "MovementLeg" l WHERE l."id" = n."entityId")
          AND NOT EXISTS (SELECT 1 FROM "ApprovalTask" t WHERE t."id" = n."entityId")
          AND NOT EXISTS (SELECT 1 FROM "DemoExtension" e WHERE e."id" = n."entityId")
      `

      const { count: stale } = await this.prisma.inAppNotification.deleteMany({
        where: { readAt: { lt: ninetyDaysAgo } },
      })

      const { count: sent } = await this.prisma.outboxMessage.deleteMany({
        where: { status: 'SENT', processedAt: { lt: ninetyDaysAgo } },
      })

      if (orphans || stale || sent) {
        this.logger.log(`Pruned ${orphans} orphaned notice(s), ${stale} read long ago, ${sent} sent long ago`)
      }
    })
  }

  /**
   * The system calls an instrument home before the law has to.
   *
   * When a case is closer to its statutory wall than the configured lead and
   * nobody has raised the return, the return is raised — the same code path a
   * human uses, so the leg, the supersede, the challan attempt against the
   * papers on file and the notifications are identical. Idempotency is the
   * return leg itself: once one exists, this job has nothing to say about the
   * case, which is also what lets a human raising it early coexist.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async raiseAutoReturns(): Promise<void> {
    await this.once('raiseAutoReturns', async () => {
      const leadDays = await this.settings.autoReturnLeadDays()
      const now = new Date()

      const cases = await this.prisma.demoCase.findMany({
        where: {
          status: { in: ['OPEN', 'AT_RISK'] },
          firstDispatchedAt: { not: null },
          grnAt: null,
          statutoryDueDate: { not: null },
        },
        include: {
          legs: { orderBy: { legSequence: 'asc' }, select: { id: true, status: true, direction: true } },
          requestor: { select: { email: true } },
        },
      })

      let raised = 0
      for (const demoCase of cases) {
        const live = openLegOf(demoCase.legs)

        const should = shouldRaiseAutoReturn(
          {
            caseStatus: demoCase.status,
            firstDispatchedAt: demoCase.firstDispatchedAt,
            grnAt: demoCase.grnAt,
            statutoryDueDate: demoCase.statutoryDueDate,
            hasLiveReturnLeg: demoCase.legs.some(
              (l) => l.direction === 'RETURN' && !['CANCELLED', 'REJECTED'].includes(l.status),
            ),
            liveLegStatus: live?.status ?? null,
          },
          leadDays,
          now,
        )
        if (!should || !live) continue

        try {
          const result = await this.cases.requestReturn(live.id, SYSTEM_ACTOR)
          await this.prisma.runInTransaction((tx) =>
            this.notifications.notify(tx, 'AUTO_RETURN_RAISED', {
              caseId: demoCase.id,
              caseRef: demoCase.caseRef,
              dueDate: demoCase.statutoryDueDate?.toISOString() ?? null,
              challanNumber: result.challanNumber,
              stillMissing: result.challanBlockedOn,
            }),
          )
          raised += 1
        } catch (error) {
          // One stubborn case must not stop the sweep; it is retried next hour.
          this.logger.error(`Auto-return on ${demoCase.caseRef} failed: ${(error as Error).message}`)
        }
      }

      if (raised) this.logger.log(`Raised ${raised} return(s) against the statutory wall`)
    })
  }
}

/**
 * The clock as an actor. Both event tables hold the id as a plain string, so
 * the sentinel is written as-is — more informative than null, and the display
 * name is what the audit trail shows.
 */
const SYSTEM_ACTOR: CurrentUser = {
  id: 'system:auto-return',
  email: '',
  displayName: 'DIMS (auto-return)',
  division: null,
  roles: ['SALES_ADMIN'],
}

/**
 * Running a job on demand.
 *
 * The schedule is hourly, which is right in production and useless in a test
 * environment where somebody needs to see a reminder fire now rather than at
 * the top of the hour. The work is identical either way — this only calls the
 * same method the schedule calls, so what UAT sees is what production does.
 */
@Controller('admin/jobs')
export class JobsController {
  constructor(
    private readonly jobs: AgeingJobs,
    private readonly runner: JobRunnerService,
  ) {}

  /**
   * What each job last did, and which instance has it.
   *
   * "Did the nightly sweep run" was answerable only from the application log,
   * which App Service keeps for a while and nobody has when they need it.
   */
  @Get()
  @Roles('SYS_ADMIN', 'SALES_ADMIN')
  async leases() {
    return { thisInstance: this.runner.holder, jobs: await this.runner.leases() }
  }

  @Post(':name/run')
  @Roles('SYS_ADMIN', 'SALES_ADMIN')
  async run(@Param('name') name: string) {
    const runners: Record<string, () => Promise<void>> = {
      'reservation-expiry': () => this.jobs.releaseExpiredReservations(),
      'leg-ageing': () => this.jobs.ageLegs(),
      'statutory-alerts': () => this.jobs.alertOnStatutoryLimit(),
      'auto-return': () => this.jobs.raiseAutoReturns(),
      'chase-approvals': () => this.jobs.chaseApprovals(),
      'chase-extensions': () => this.jobs.chaseExtensions(),
      'prune-notifications': () => this.jobs.pruneNotifications(),
      reminders: () => this.jobs.remindOnSchedule(),
    }

    const runner = runners[name]
    if (!runner) {
      throw new NotFoundError(`The job ${name}`, { available: Object.keys(runners) })
    }

    const startedAt = Date.now()
    await runner()
    // What it did, from the lease it just released — an asked-for run on a
    // busy instance is a real answer ("somebody else has it"), not a silence.
    const lease = (await this.runner.leases()).find((one) => one.name === LEASE_NAMES[name])
    return { job: name, ranForMs: Date.now() - startedAt, outcome: lease?.lastOutcome ?? null }
  }
}

/** The lease each asked-for job runs under, by the name the URL uses. */
const LEASE_NAMES: Readonly<Record<string, string>> = {
  'reservation-expiry': 'releaseExpiredReservations',
  'leg-ageing': 'ageLegs',
  'statutory-alerts': 'alertOnStatutoryLimit',
  'auto-return': 'raiseAutoReturns',
  'chase-approvals': 'chaseApprovals',
  'chase-extensions': 'chaseExtensions',
  'prune-notifications': 'pruneNotifications',
  reminders: 'remindOnSchedule',
}

@Module({ imports: [InventoryModule, CasesModule], controllers: [JobsController], providers: [AgeingJobs] })
export class JobsModule {}
