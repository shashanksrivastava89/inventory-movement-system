/**
 * The transactional outbox (blueprint C-4, AP-4).
 *
 * "No side effects inside a business transaction. Emails, PDF generation and
 * external calls go to the outbox and run after commit. A rolled-back
 * transaction must never have sent a challan."
 *
 * Enqueue takes the transaction client so the message commits with the change
 * that caused it. The dispatcher runs afterwards, on a timer, and retries with
 * backoff — a failing mail server surfaces as a retry queue, never as a
 * blocked user.
 */

import { randomUUID } from 'node:crypto'
import { Injectable, Logger } from '@nestjs/common'
import { Interval } from '@nestjs/schedule'
import { PrismaService, type Tx } from './prisma.service'

export type OutboxMessageType =
  /**
   * Every notification, whatever it is about and whoever it reaches. The
   * envelope carries the kind, the channel, the composed words and the resolved
   * audience — see domain/notifications.ts. The SEND_* types below it are the
   * shape this replaced; nothing enqueues them any more, and they stay only so
   * that rows queued before the change still find a handler when they drain.
   */
  | 'NOTIFY'
  | 'RENDER_CHALLAN_PDF'
  | 'SEND_APPROVAL_REQUEST'
  | 'SEND_APPROVAL_DECISION'
  | 'SEND_REQUEST_SUBMITTED'
  | 'SEND_DOCUMENT_PACK'
  | 'SEND_LEG_REMINDER'
  | 'SEND_CASE_RED_ALERT'
  | 'SEND_RESERVATION_RELEASED'
  | 'NOTIFY_STOCK_AVAILABLE'
  | 'SEND_RETURN_INITIATED'
  /** A holder has finished with an instrument and Sales Admin has to route it. */
  | 'SEND_READY_TO_MOVE'
  /** A deliberate chase, raised by a person rather than by a clock. */
  | 'SEND_FOLLOW_UP'
  /** An instrument written off where it stood. Finance has an entry to make. */
  | 'SEND_ASSET_WRITTEN_OFF'
  /** The requestor withdrew while an approval was still open — the mail is dead. */
  | 'SEND_REQUEST_WITHDRAWN'
  /** A booking lost its unit to a competing request at review. */
  | 'SEND_SLOT_LOST'
  /** The movement is over the threshold; the e-way bill sheet wants a number. */
  | 'SEND_EWB_REQUEST'
  /** An approval decision could not stamp its challan; Sales Admin must look. */
  | 'SEND_CHALLAN_BLOCKED'
  /** The statutory wall is close and the system raised the return itself. */
  | 'SEND_AUTO_RETURN_RAISED'
  /** A requestor asked to cancel after dispatch; Sales Admin resolves it. */
  | 'SEND_CANCELLATION_REQUESTED'

export type OutboxHandler = (payload: Record<string, unknown>) => Promise<void>

/** What a claimed row hands back: only what the drain loop reads. */
interface OutboxRow {
  readonly id: string
  readonly messageType: string
  readonly payload: unknown
  readonly attempts: number
}

const MAX_ATTEMPTS = 8

/**
 * How long a claimed message may sit before it is assumed abandoned.
 *
 * Long enough that a slow handler is not swept out from under itself, short
 * enough that an instance killed mid-send does not hold a notice hostage for
 * an afternoon.
 */
const STUCK_AFTER_MS = 60_000

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name)
  private readonly handlers = new Map<OutboxMessageType, OutboxHandler>()
  private draining = false
  /** Who this process is, recorded on a claim so a stuck row names its instance. */
  private readonly holder = process.env['WEBSITE_INSTANCE_ID'] ?? randomUUID()

  constructor(private readonly prisma: PrismaService) {}

  /** Modules register what they know how to do with a message type. */
  register(type: OutboxMessageType, handler: OutboxHandler): void {
    this.handlers.set(type, handler)
  }

  /** MUST be called inside the business transaction it belongs to. */
  async enqueue(
    tx: Tx,
    type: OutboxMessageType,
    payload: Record<string, unknown>,
    options: { correlationId?: string | null } = {},
  ): Promise<void> {
    await tx.outboxMessage.create({
      data: {
        messageType: type,
        payload: payload as never,
        correlationId: options.correlationId ?? null,
      },
    })
  }

  /**
   * Take up to `take` messages, so that nobody else can.
   *
   * `FOR UPDATE SKIP LOCKED` inside one statement: the rows are locked,
   * marked PROCESSING and returned in a single round trip, and a second
   * drainer walks past them rather than waiting. Without it, two instances
   * both read the same PENDING rows five seconds apart and both send — and
   * the first anybody hears of it is somebody getting the same notice twice.
   */
  private async claim(take: number): Promise<OutboxRow[]> {
    return this.prisma.$queryRaw<OutboxRow[]>`
      UPDATE "OutboxMessage" AS m
         SET "status" = 'PROCESSING', "lockedAt" = now(), "lockedBy" = ${this.holder}
       WHERE m."id" IN (
         SELECT "id" FROM "OutboxMessage"
          WHERE "status" = 'PENDING' AND "availableAt" <= now()
          ORDER BY "createdAt" ASC
          LIMIT ${take}
          FOR UPDATE SKIP LOCKED
       )
      RETURNING m."id", m."messageType", m."payload", m."attempts"
    `
  }

  /**
   * Give back anything claimed by an instance that then went away.
   *
   * A row left PROCESSING is not a failure anybody can see — it simply never
   * arrives — so it is the one state that has to be swept rather than retried.
   */
  private async freeTheStuck(): Promise<void> {
    const before = new Date(Date.now() - STUCK_AFTER_MS)
    const { count } = await this.prisma.outboxMessage.updateMany({
      where: { status: 'PROCESSING', lockedAt: { lt: before } },
      data: { status: 'PENDING', lockedAt: null, lockedBy: null },
    })
    if (count) this.logger.warn(`Returned ${count} message(s) abandoned by an instance that stopped`)
  }

  /**
   * Drains pending messages. Each one runs in isolation: a handler that throws
   * marks its own message for retry and does not stop the others.
   */
  @Interval(5_000)
  async drain(): Promise<number> {
    if (this.draining) return 0
    this.draining = true
    let processed = 0

    try {
      await this.freeTheStuck()
      const pending = await this.claim(25)

      for (const message of pending) {
        const handler = this.handlers.get(message.messageType as OutboxMessageType)
        if (!handler) {
          this.logger.warn(`No handler registered for ${message.messageType}; leaving it pending`)
          // Claimed and not handled: put it back, or it sits in PROCESSING
          // until the sweeper notices a minute later.
          await this.prisma.outboxMessage.update({
            where: { id: message.id },
            data: { status: 'PENDING', lockedAt: null, lockedBy: null },
          })
          continue
        }

        try {
          await handler((message.payload ?? {}) as Record<string, unknown>)
          await this.prisma.outboxMessage.update({
            where: { id: message.id },
            data: {
              status: 'SENT',
              processedAt: new Date(),
              attempts: message.attempts + 1,
              lockedAt: null,
              lockedBy: null,
            },
          })
          processed++
        } catch (error) {
          const attempts = message.attempts + 1
          const giveUp = attempts >= MAX_ATTEMPTS
          // Exponential backoff, capped, so a flapping dependency does not
          // spin the queue.
          const delayMs = Math.min(2 ** attempts * 1_000, 15 * 60_000)
          await this.prisma.outboxMessage.update({
            where: { id: message.id },
            data: {
              status: giveUp ? 'FAILED' : 'PENDING',
              attempts,
              availableAt: new Date(Date.now() + delayMs),
              lastError: String((error as Error).message).slice(0, 1000),
              lockedAt: null,
              lockedBy: null,
            },
          })
          this.logger.error(
            `Outbox ${message.messageType} attempt ${attempts} failed: ${(error as Error).message}`,
          )
        }
      }
    } finally {
      this.draining = false
    }

    return processed
  }

  /** What the operations console shows: nothing stuck, or exactly what is. */
  async health() {
    const [pending, failed] = await Promise.all([
      this.prisma.outboxMessage.count({ where: { status: 'PENDING' } }),
      this.prisma.outboxMessage.count({ where: { status: 'FAILED' } }),
    ])
    return { pending, failed }
  }
}
