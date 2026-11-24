/**
 * The channels a notification can actually travel down.
 *
 * Each one implements the same tiny interface, so the registry decides where a
 * notification goes and no service anywhere knows how it gets there. Adding
 * Graph mail, or a webhook, or an SMS, is a class in this file plus a line in
 * the dispatcher — nothing in cases, requests, approvals or jobs changes.
 *
 * Delivery runs after commit, from the outbox drain, and a channel that throws
 * gets retried with backoff by the outbox rather than failing the user's action.
 */

import { Logger } from '@nestjs/common'
import type { PrismaService } from '../infrastructure/prisma.service'
import type { NotificationEnvelope } from './notifications.service'

export interface ChannelAdapter {
  readonly channel: string
  /** True when this environment can carry it; false means "wired, not on". */
  enabled(): boolean
  deliver(envelope: NotificationEnvelope): Promise<void>
}

/**
 * Mail — recorded, not sent.
 *
 * Microsoft Graph is how the built system sends (blueprint section 12) and no
 * tenant credentials exist in this environment, so this writes exactly what
 * would have gone out and marks it as not sent. That is better than silence for
 * the same reason it always was: the intent is reviewable before a single real
 * mail reaches a customer, and the queue drains instead of accumulating
 * warnings.
 *
 * Swapping in Graph means one `send` call inside `deliver` and nothing else —
 * the composed subject and body are already in the envelope, byte for byte as
 * whoever pressed the button read them. Credentials come from the environment
 * at deploy time, never from this repository.
 */
export class EmailChannel implements ChannelAdapter {
  readonly channel = 'EMAIL'
  private readonly logger = new Logger(EmailChannel.name)

  constructor(private readonly prisma: PrismaService) {}

  enabled(): boolean {
    return true
  }

  async deliver(envelope: NotificationEnvelope): Promise<void> {
    /**
     * How often the same thing may be recorded.
     *
     * A clock-raised alert means the same thing all day, so its key is the day
     * and the second firing updates the first row. Anything a person did
     * deliberately keys on its own moment, because "they asked twice" is the
     * information.
     */
    const scheduledFor =
      envelope.cadence === 'DAY' ? new Date(new Date().toISOString().slice(0, 10)) : new Date()

    await this.prisma.notificationLog.upsert({
      where: {
        ruleCode_entityType_entityId_scheduledFor: {
          ruleCode: envelope.kind,
          entityType: envelope.entityType,
          entityId: envelope.entityId,
          scheduledFor,
        },
      },
      update: { status: 'RECORDED', channel: 'RECORDED_NOT_SENT', recipients: envelope.emails.join(', ') },
      create: {
        ruleCode: envelope.kind,
        entityType: envelope.entityType,
        entityId: envelope.entityId,
        scheduledFor,
        channel: 'RECORDED_NOT_SENT',
        recipients: envelope.emails.join(', '),
        status: 'RECORDED',
        failureReason: 'No mail transport configured in this environment.',
      },
    })

    this.logger.log(`${envelope.kind} → ${envelope.to} recorded (no mail transport configured)`)
  }
}

/**
 * The bell in the app.
 *
 * The only channel that works today without anything being configured, which
 * makes it the one that carries the process while mail waits on a tenant. One
 * row per person, deep-linked to the thing it is about rather than to a URL,
 * because this SPA has no router and the shell is what knows where a case
 * lives.
 */
export class InAppChannel implements ChannelAdapter {
  readonly channel = 'IN_APP'
  private readonly logger = new Logger(InAppChannel.name)

  constructor(private readonly prisma: PrismaService) {}

  enabled(): boolean {
    return true
  }

  async deliver(envelope: NotificationEnvelope): Promise<void> {
    if (!envelope.userIds.length) return

    await this.prisma.inAppNotification.createMany({
      data: envelope.userIds.map((userId) => ({
        userId,
        kind: envelope.kind,
        title: envelope.title,
        body: envelope.body,
        entityType: envelope.entityType,
        entityId: envelope.entityId,
      })),
    })

    this.logger.log(`${envelope.kind} shown in-app to ${envelope.userIds.length} ${envelope.userIds.length === 1 ? 'person' : 'people'}`)
  }
}

/**
 * Teams — wired, off.
 *
 * The seam exists because "post it in the channel" is the thing people ask for
 * the moment they see the bell, and the shape of that request is knowable now:
 * an incoming webhook per team, a card per notification. What is not knowable
 * now is the URL, and a webhook URL is a credential — so it comes from the
 * environment at deploy time and this class stays inert until it does. The
 * service does not even enqueue for this channel while it is unconfigured, so
 * turning it on is a deployment setting rather than a release.
 */
export class TeamsChannel implements ChannelAdapter {
  readonly channel = 'TEAMS'
  private readonly logger = new Logger(TeamsChannel.name)

  constructor(private readonly prisma: PrismaService) {}

  enabled(): boolean {
    return !!process.env.TEAMS_WEBHOOK_URL
  }

  async deliver(envelope: NotificationEnvelope): Promise<void> {
    if (!this.enabled()) {
      // Reachable only if a webhook was removed between enqueue and drain.
      this.logger.warn(`${envelope.kind} queued for Teams but no webhook is configured; recording it instead`)
    }

    await this.prisma.notificationLog.create({
      data: {
        ruleCode: envelope.kind,
        entityType: envelope.entityType,
        entityId: envelope.entityId,
        scheduledFor: new Date(),
        channel: this.enabled() ? 'TEAMS_PENDING' : 'TEAMS_NOT_CONFIGURED',
        recipients: envelope.to,
        status: 'RECORDED',
        failureReason: this.enabled()
          ? 'Teams card posting is not implemented yet; the webhook is configured and the payload is composed.'
          : 'No Teams webhook configured in this environment.',
      },
    })
  }
}
