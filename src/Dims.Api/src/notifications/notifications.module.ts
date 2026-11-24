/**
 * What the outbox does with a notification.
 *
 * One handler now, for one message type. `NOTIFY` carries an envelope that the
 * notifications service already composed and addressed, and this routes it to
 * the channel named in it. Everything about *who* and *what it says* was decided
 * at enqueue time, inside the transaction that caused it; everything here is
 * about getting it there.
 *
 * The legacy `SEND_*` types stay registered below. They are no longer enqueued
 * by anything, but rows queued before this change are still in the table, and a
 * handler that disappears turns those into permanent warnings.
 */

import { Global, Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common'
import { PrismaService } from '../infrastructure/prisma.service'
import { OutboxService, type OutboxMessageType } from '../infrastructure/outbox.service'
import { EmailChannel, InAppChannel, TeamsChannel, type ChannelAdapter } from './channels'
import { NotificationsController } from './notifications.controller'
import { NotificationsService, type NotificationEnvelope } from './notifications.service'

/** Channel used while no mail transport is configured. */
const CHANNEL_NOT_SENT = 'RECORDED_NOT_SENT'

/**
 * Message types nothing enqueues any more.
 *
 * Kept so a queue drained after the deployment that replaced them still finds a
 * handler. They can go once no environment has pending rows older than the
 * change — which is a database check, not a code decision.
 */
const LEGACY_TYPES: OutboxMessageType[] = [
  'SEND_REQUEST_SUBMITTED',
  'SEND_APPROVAL_REQUEST',
  'SEND_APPROVAL_DECISION',
  'SEND_DOCUMENT_PACK',
  'SEND_LEG_REMINDER',
  'SEND_CASE_RED_ALERT',
  'SEND_RESERVATION_RELEASED',
  'NOTIFY_STOCK_AVAILABLE',
  'SEND_RETURN_INITIATED',
  'SEND_READY_TO_MOVE',
  'SEND_ASSET_WRITTEN_OFF',
  'SEND_REQUEST_WITHDRAWN',
  'SEND_SLOT_LOST',
  'SEND_EWB_REQUEST',
  'SEND_CHALLAN_BLOCKED',
  'SEND_AUTO_RETURN_RAISED',
  'SEND_CANCELLATION_REQUESTED',
  'SEND_FOLLOW_UP',
]

@Injectable()
export class NotificationDispatcher implements OnModuleInit {
  private readonly logger = new Logger(NotificationDispatcher.name)
  private readonly channels = new Map<string, ChannelAdapter>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
  ) {}

  onModuleInit(): void {
    for (const adapter of [
      new EmailChannel(this.prisma),
      new InAppChannel(this.prisma),
      new TeamsChannel(this.prisma),
    ]) {
      this.channels.set(adapter.channel, adapter)
    }

    this.outbox.register('NOTIFY', (payload) => this.route(payload as unknown as NotificationEnvelope))

    for (const type of LEGACY_TYPES) {
      this.outbox.register(type, (payload) => this.deliverLegacy(type, payload))
    }

    // Rendering the challan PDF is not a notification: it is a document the
    // system owes itself. Until the renderer exists the challan is fully
    // reproducible from stored line data, which is what the printable page reads.
    this.outbox.register('RENDER_CHALLAN_PDF', (payload) =>
      this.recordPending('RENDER_CHALLAN_PDF', payload),
    )

    const live = [...this.channels.values()].filter((c) => c.enabled()).map((c) => c.channel)
    const off = [...this.channels.values()].filter((c) => !c.enabled()).map((c) => c.channel)
    this.logger.log(
      `Notification channels live: ${live.join(', ')}${off.length ? ` · wired but off: ${off.join(', ')}` : ''}`,
    )
  }

  /** One envelope, one channel, decided by the registry before it was queued. */
  private async route(envelope: NotificationEnvelope): Promise<void> {
    const adapter = this.channels.get(envelope.channel)
    if (!adapter) throw new Error(`No adapter for channel ${envelope.channel}`)
    await adapter.deliver(envelope)
  }

  /** The old shape: a bare payload with no composed words and no audience. */
  private async deliverLegacy(type: OutboxMessageType, payload: Record<string, unknown>): Promise<void> {
    const [entityType, entityId] = payload.requestId || payload.demoRequestId
      ? ['DemoRequest', String(payload.requestId ?? payload.demoRequestId)]
      : payload.legId
        ? ['MovementLeg', String(payload.legId)]
        : payload.caseId
          ? ['DemoCase', String(payload.caseId)]
          : ['OutboxMessage', 'unknown']

    await this.prisma.notificationLog.create({
      data: {
        ruleCode: type,
        entityType,
        entityId,
        scheduledFor: new Date(),
        channel: CHANNEL_NOT_SENT,
        recipients: String(payload.recipients ?? 'unresolved'),
        status: 'RECORDED',
        failureReason: 'Queued before notifications were centralised; recorded as-is.',
      },
    })
  }

  private async recordPending(type: string, payload: Record<string, unknown>): Promise<void> {
    this.logger.log(`${type} acknowledged for leg ${String(payload.legId)} — renderer not yet implemented`)
  }
}

/**
 * Global because notifying is cross-cutting: cases, requests, approvals and the
 * clock jobs all do it, and a feature module that had to remember to import
 * this might reasonably decide not to.
 */
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationDispatcher, NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
