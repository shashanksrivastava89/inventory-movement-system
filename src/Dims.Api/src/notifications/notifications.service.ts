/**
 * One way to tell somebody something.
 *
 * Callers say what happened — `notify(tx, 'RETURN_INITIATED', { caseId, … })` —
 * and this resolves who cares, composes the words from the registry, and drops
 * one outbox row per channel. It runs inside the caller's transaction, which is
 * the whole point of the outbox (C-4): a rolled-back return has told nobody it
 * was raised.
 *
 * Resolution happens at enqueue time rather than at delivery time, deliberately.
 * The old dispatcher wrote "resolved from the approval matrix at send time" into
 * the recipients column because nothing had ever resolved them, and a
 * notification whose audience is computed a minute later can name somebody who
 * has since been reassigned. Freezing the audience with the event is both
 * honest and reproducible.
 *
 * Channels are adapters registered by the dispatcher. This service only decides
 * which of them are live: mail always (recording, until a transport exists),
 * in-app always, Teams only when a webhook has been configured — no URL of any
 * kind lives in this repository.
 */

import { Injectable, Logger } from '@nestjs/common'
import { CASE_LOG_MAILBOX } from '../domain/case-log-email'
import {
  NOTIFICATIONS,
  composeNotification,
  subjectOf,
  type Audience,
  type Channel,
  type NotificationFacts,
  type NotificationKind,
} from '../domain/notifications'
import { OriginService } from '../infrastructure/origin.service'
import { OutboxService } from '../infrastructure/outbox.service'
import type { Tx } from '../infrastructure/prisma.service'

/** A person who can be reached both ways. */
interface Person {
  readonly id: string
  readonly email: string
  readonly displayName: string
}

/**
 * What one channel is handed. This is the payload shape of a NOTIFY outbox
 * message, so it has to be plain JSON — no Dates, no Decimals.
 */
export interface NotificationEnvelope {
  readonly kind: NotificationKind
  readonly channel: Channel
  readonly cadence: 'DAY' | 'EVERY'
  readonly title: string
  readonly body: string
  readonly entityType: string
  readonly entityId: string
  /** People with DIMS accounts, for the in-app bell. */
  readonly userIds: readonly string[]
  /** Everyone the mail would go to, addresses only. */
  readonly emails: readonly string[]
  /** Names, purely so a log line reads like a sentence. */
  readonly to: string
  /**
   * The facts it was composed from, carried along.
   *
   * A channel that wants to build something richer than a subject and a body —
   * a Teams card with the challan number on it, a mail that renders its own
   * button around the approval token — should not have to parse prose to get
   * back what the composer already had.
   */
  readonly facts: NotificationFacts
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name)

  constructor(
    private readonly outbox: OutboxService,
    private readonly origin: OriginService,
  ) {}

  /**
   * Whether a channel can carry anything in this environment.
   *
   * Mail records rather than sends and in-app writes a row, so both are always
   * live. Teams needs a webhook that only a deployment can supply; until it
   * does, the adapter stays registered and unused, and nothing is queued for a
   * channel that would only fail.
   */
  private live(channel: Channel): boolean {
    if (channel === 'TEAMS') return !!process.env.TEAMS_WEBHOOK_URL
    return true
  }

  /** MUST be called inside the transaction whose change it announces. */
  async notify(tx: Tx, kind: NotificationKind, facts: NotificationFacts): Promise<void> {
    const spec = NOTIFICATIONS[kind]
    const { title, body } = composeNotification(kind, facts)
    const subject = subjectOf(facts) ?? { entityType: 'DemoRequest', entityId: 'unknown' }

    const resolved = await this.resolve(tx, facts.audienceOverride ?? spec.audience, facts)
    const { mailboxes } = resolved
    const { people, bell } = await this.withGroups(tx, resolved.people)
    const emails = facts.emailsOverride
      ? dedupe(facts.emailsOverride)
      : dedupe([
          ...people.map((p) => p.email).filter(Boolean),
          ...mailboxes,
          ...(facts.extraEmails ?? []),
        ])
    const userIds = dedupe(bell)

    if (!emails.length && !userIds.length) {
      // Worth a log rather than a silent nothing: it means an audience the
      // registry expects to exist does not, which is a data problem somebody
      // should fix (a ship-to with no contact, a role with no holder).
      this.logger.warn(`${kind} on ${subject.entityId} reached nobody — audience ${spec.audience.join('+')} resolved empty`)
      return
    }

    const to = people.length
      ? people.map((p) => p.displayName).join(', ') + (mailboxes.length ? `, ${mailboxes.join(', ')}` : '')
      : emails.join(', ')

    for (const channel of spec.channels) {
      if (!this.live(channel)) continue
      // In-app only reaches people who have an account; a docket that goes to
      // the warehouse mailbox has nobody to show a bell to.
      if (channel === 'IN_APP' && !userIds.length) continue

      const envelope: NotificationEnvelope = {
        kind,
        channel,
        cadence: spec.cadence,
        title,
        body: facts.body && channel === 'EMAIL' ? facts.body : body,
        entityType: subject.entityType,
        entityId: subject.entityId,
        userIds,
        emails,
        to,
        // The one-time token travels with the mail that carries it and with
        // nothing else: an in-app row or a Teams card is readable by whoever
        // can see the screen.
        facts: channel === 'EMAIL' ? facts : withoutToken(facts),
      }
      await this.outbox.enqueue(tx, 'NOTIFY', envelope as unknown as Record<string, unknown>)
    }
  }

  /**
   * A group mailbox among the people: its address gets the mail, its members
   * the bell.
   *
   * The Japan returns project mails its review mailbox and never expands it --
   * Exchange hands a message round, and a member mailed twice reads the same
   * thing twice. But a mailbox has nobody to show a bell to, so in DIMS the
   * members see the notice in the app. A member reached through the group is
   * not mailed on their own as well.
   */
  private async withGroups(tx: Tx, people: readonly Person[]): Promise<{ people: Person[]; bell: string[] }> {
    if (!people.length) return { people: [], bell: [] }
    const groups = await tx.appUser.findMany({
      where: { id: { in: people.map((p) => p.id) }, isGroup: true },
      select: { id: true, members: { where: { member: { isActive: true } }, select: { memberId: true } } },
    })
    if (!groups.length) return { people: [...people], bell: people.map((p) => p.id) }
    const groupIds = new Set(groups.map((group) => group.id))
    const covered = new Set(groups.flatMap((group) => group.members.map((one) => one.memberId)))
    return {
      people: people.filter((p) => groupIds.has(p.id) || !covered.has(p.id)),
      bell: [...people.filter((p) => !groupIds.has(p.id)).map((p) => p.id), ...covered],
    }
  }

  /**
   * Symbolic audiences into actual people and mailboxes.
   *
   * Every lookup goes through the caller's tx so a notification enqueued beside
   * a change reads the same world that change made — the requestor of a case
   * created two statements ago is resolvable, which it would not be from an
   * outside connection.
   */
  private async resolve(
    tx: Tx,
    audiences: readonly Audience[],
    facts: NotificationFacts,
  ): Promise<{ people: Person[]; mailboxes: string[] }> {
    const people: Person[] = []
    const mailboxes: string[] = []

    // An explicit list wins over the role table: the strike notice goes to the
    // requestor who lost the unit, not to whoever owns the winning request.
    if (facts.onlyUserIds?.length) {
      const named = await tx.appUser.findMany({
        where: { id: { in: [...facts.onlyUserIds] } },
        select: { id: true, email: true, displayName: true },
      })
      people.push(...named)
      return { people, mailboxes }
    }

    for (const audience of audiences) {
      switch (audience) {
        case 'REQUESTOR': {
          const person = await this.requestorOf(tx, facts)
          if (person) people.push(person)
          break
        }
        case 'SALES_ADMIN': {
          const admins = await tx.appUser.findMany({
            where: { isActive: true, roles: { some: { roleKey: 'SALES_ADMIN' } } },
            select: { id: true, email: true, displayName: true },
          })
          people.push(...admins)
          break
        }
        case 'APPROVER':
        case 'DELEGATE': {
          /*
           * The people a step is waiting on: its PRIMARY candidates, or — one
           * rung up the ladder — its DELEGATE ones, where the category table
           * named a stand-in. A route with no delegate simply has one fewer
           * rung, which is the honest answer rather than an escalation that
           * goes nowhere.
           *
           * Scoped to one step when the caller names it (`taskId`). Otherwise
           * it is everybody who has had a live approval step on this request,
           * whatever state it is in now: a withdrawal has to reach the person
           * whose pending step was just cancelled, and nobody whose step was
           * never reached — they were never asked.
           */
          const task = facts.taskId
            ? { id: facts.taskId }
            : facts.requestId
              ? { demoRequestId: facts.requestId, level: 'APPROVE' as const, activatedAt: { not: null } }
              : null
          if (!task) break
          const candidates = await tx.approvalTaskCandidate.findMany({
            where: {
              kind: audience === 'APPROVER' ? 'PRIMARY' : 'DELEGATE',
              task,
              ...(audience === 'DELEGATE' ? { user: { isActive: true } } : {}),
            },
            select: { user: { select: { id: true, email: true, displayName: true } } },
          })
          people.push(...candidates.map((one) => one.user))
          break
        }
        case 'WAREHOUSE': {
          const home = await this.origin.originWarehouse(tx)
          if (home.contactEmail) mailboxes.push(home.contactEmail)
          break
        }
        case 'CASELOG': {
          mailboxes.push(CASE_LOG_MAILBOX)
          break
        }
        case 'SHIP_TO_SPOC': {
          if (!facts.legId) break
          const leg = await tx.movementLeg.findUnique({
            where: { id: facts.legId },
            select: { shipToAddress: { select: { contactEmail: true } } },
          })
          if (leg?.shipToAddress?.contactEmail) mailboxes.push(leg.shipToAddress.contactEmail)
          break
        }
      }
    }

    return { people, mailboxes }
  }

  /** The one person a booking belongs to, found from whatever id we have. */
  private async requestorOf(tx: Tx, facts: NotificationFacts): Promise<Person | null> {
    const select = { requestor: { select: { id: true, email: true, displayName: true } } }

    if (facts.requestId) {
      const request = await tx.demoRequest.findUnique({ where: { id: facts.requestId }, select })
      if (request?.requestor) return request.requestor
    }
    if (facts.caseId) {
      const demoCase = await tx.demoCase.findUnique({ where: { id: facts.caseId }, select })
      if (demoCase?.requestor) return demoCase.requestor
    }
    if (facts.legId) {
      const leg = await tx.movementLeg.findUnique({
        where: { id: facts.legId },
        select: { demoCase: { select } },
      })
      if (leg?.demoCase?.requestor) return leg.demoCase.requestor
    }
    return null
  }
}

/** The facts, less the one-time approval token. */
function withoutToken(facts: NotificationFacts): NotificationFacts {
  if (!facts.token) return facts
  const { token: _token, ...rest } = facts
  return rest
}

function dedupe(values: readonly string[]): string[] {
  return [...new Set(values.filter((v) => !!v && v.trim().length > 0))]
}
