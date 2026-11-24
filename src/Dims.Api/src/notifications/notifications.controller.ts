/**
 * The bell.
 *
 * Two routes, both about the signed-in person and nobody else: what they have
 * been told, and marking one as read. There is no "all users" view here on
 * purpose — a notification is addressed, and an endpoint that let one person
 * read another's would be a quiet privacy hole in a system where everybody can
 * already see the audit trail for legitimate reasons.
 *
 * The deep link is returned as the entity it concerns rather than a URL: this
 * SPA has no router, so the shell maps entityType to a screen and passes the id
 * as the thing to land on.
 */

import { Controller, Get, Param, Post, Query } from '@nestjs/common'
import { IsIn, IsOptional, IsString } from 'class-validator'
import { PrismaService } from '../infrastructure/prisma.service'
import { NotFoundError } from '../common/domain-error'
import { User, type CurrentUser } from '../common/identity'
import { NEEDS_YOU } from '../domain/notifications'

class ListQuery {
  /** 'unread' by default — the bell is about what still wants attention. */
  @IsOptional() @IsString() @IsIn(['unread', 'all']) scope?: string
}

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Two counts, because they mean different things.
   *
   * The bell showed `unread` in yellow and it read 743 for Jorja, 591 for Arjun
   * and 169 for an approver with two decisions waiting. A badge that large is
   * a badge nobody reads, and the handful of notices that were somebody's next
   * move were indistinguishable from the seven hundred courtesy copies.
   *
   * `needsYou` counts only the kinds the registry marks as work. `unread`
   * stays, because the panel still says how many there are in total -- it is
   * the badge that had to stop shouting.
   */
  @Get()
  async mine(@Query() query: ListQuery, @User() actor: CurrentUser) {
    const unreadOnly = (query.scope ?? 'unread') === 'unread'

    const [rows, unread, needsYou] = await Promise.all([
      this.prisma.inAppNotification.findMany({
        where: { userId: actor.id, ...(unreadOnly ? { readAt: null } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.inAppNotification.count({ where: { userId: actor.id, readAt: null } }),
      this.prisma.inAppNotification.count({
        where: { userId: actor.id, readAt: null, kind: { in: [...NEEDS_YOU] } },
      }),
    ])

    return {
      unread,
      needsYou,
      rows: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        body: r.body,
        entityType: r.entityType,
        entityId: r.entityId,
        createdAt: r.createdAt,
        readAt: r.readAt,
        /** Whether this is work or news, so a row can say which it is. */
        needsYou: NEEDS_YOU.includes(r.kind as never),
      })),
    }
  }

  /**
   * Everything about one thing, read.
   *
   * Landing on the case a notice is about is the clearest possible signal that
   * the notice has been received, and leaving it unread afterwards is how a
   * bell reaches 743. The entity is named rather than the notice, because
   * four notices about one case are one thing that has been dealt with.
   */
  @Post('read-about/:entityType/:entityId')
  async markEntityRead(
    @Param('entityType') entityType: string,
    @Param('entityId') entityId: string,
    @User() actor: CurrentUser,
  ) {
    const { count } = await this.prisma.inAppNotification.updateMany({
      where: { userId: actor.id, readAt: null, entityType, entityId },
      data: { readAt: new Date() },
    })
    return { marked: count }
  }

  /** Idempotent: reading something twice is not an error. */
  @Post(':id/read')
  async markRead(@Param('id') id: string, @User() actor: CurrentUser) {
    const notification = await this.prisma.inAppNotification.findUnique({ where: { id } })
    // Not "forbidden": somebody else's notification simply is not theirs to
    // find, and saying which it is would leak that it exists.
    if (!notification || notification.userId !== actor.id) throw new NotFoundError('That notification')

    const updated = await this.prisma.inAppNotification.update({
      where: { id },
      data: { readAt: notification.readAt ?? new Date() },
    })
    return { id: updated.id, readAt: updated.readAt }
  }

  /** The "clear them all" the bell offers once there are more than a few. */
  @Post('read-all')
  async markAllRead(@User() actor: CurrentUser) {
    const now = new Date()
    const { count } = await this.prisma.inAppNotification.updateMany({
      where: { userId: actor.id, readAt: null },
      data: { readAt: now },
    })
    return { marked: count }
  }
}
