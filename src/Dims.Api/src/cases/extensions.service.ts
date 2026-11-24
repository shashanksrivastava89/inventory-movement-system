/**
 * More time on a demo that has run past its allowance — the approval matrix's
 * last column.
 *
 * Asked by the person the case belongs to or by the desk, with a date and a
 * reason, once the category's allowance is crossed; decided in the app by the
 * person the matrix names for that requester (their manager, where the column
 * is blank). Crossing the allowance extends nothing by itself, and an
 * extension nobody decides is chased, never granted by default.
 *
 * On the movement rather than the booking: the seeded history legs have no
 * request behind them, and an extension is about the demo, weeks after the
 * booking was decided.
 *
 * ## What a grant writes
 *
 * Days, not a date. The days go onto `MovementLeg.legMaxDurationDays`, which is
 * what every clock and the hourly ageing job read, and the two promises are
 * restated through `startTheDemoClock` from the day the demo clock started —
 * the one writer of both. An overdue movement goes back to due soon
 * (`EXTEND_ALLOWANCE`), because that is where installation, release, onward
 * and return all stay open. The statutory clock is not touched: nothing here
 * can move the 180 days.
 */

import { Injectable } from '@nestjs/common'
import { DomainError, NotEntitledError, NotFoundError } from '../common/domain-error'
import { assertMayAct, isOwner, isTheDesk } from '../common/access'
import { CASE_OWNERS_SELECT, ownersOfCase } from '../common/access.service'
import { actingIds, actsFor, throughGroup, type CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { SettingsService } from '../infrastructure/settings.service'
import { matrixInput } from '../approvals/matrix-input'
import { extensionApproversOf } from '../domain/approval-chain'
import { addDays, legClock, utcDayStart } from '../domain/clocks'
import { dayLabel } from '../domain/dates'
import {
  EXTENDABLE_STATUSES,
  extensionCap,
  extensionDays,
  mayAskForExtension,
  refuseExtensionDate,
} from '../domain/extension'
import { applyLegTransition, type LegStatus } from '../domain/leg-state-machine'
import { demoClockStartedAt, startTheDemoClock } from './demo-clock'

/** How long an extension waits before the chase starts. The same two days a step of the chain gets. */
const DECIDE_WITHIN_HOURS = 48

/** The settings every answer about an extension is measured against. */
export interface ExtensionTerms {
  readonly on: boolean
  readonly autoReturnLeadDays: number
  readonly returnBufferDays: number
}

/** Everything the leg must carry for an extension to be asked about or decided. */
const LEG_FOR_EXTENSION = {
  shipToAddress: { select: { name: true, city: true } },
  demoCase: {
    select: {
      id: true,
      caseRef: true,
      status: true,
      statutoryDueDate: true,
      ...CASE_OWNERS_SELECT,
      requestor: { select: { id: true, displayName: true } },
      category: { select: { name: true, legAgeingBasis: true } },
      asset: {
        select: { description1: true, serialNumber: true, product: { select: { requiresInstallation: true } } },
      },
    },
  },
} as const

const EXTENSION_VIEW = {
  raisedBy: { select: { id: true, displayName: true } },
  decidedBy: { select: { displayName: true } },
  candidates: { select: { userId: true, user: { select: { displayName: true, isActive: true } } } },
  leg: { include: LEG_FOR_EXTENSION },
} as const

type Loaded = NonNullable<Awaited<ReturnType<typeof loadExtension>>>

function loadExtension(db: Tx | PrismaService, id: string) {
  return db.demoExtension.findUnique({ where: { id }, include: EXTENSION_VIEW })
}

/** A day typed into a date box, as the start of that day in UTC. */
function dayOf(value: string): Date {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : new Date(Number.NaN)
  if (Number.isNaN(at.getTime())) throw new DomainError('BAD_DATE', 'That is not a date.')
  return at
}

@Injectable()
export class ExtensionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  /** Read once per call, like the chain's flag: a flip never changes an answer halfway through. */
  async terms(): Promise<ExtensionTerms> {
    return {
      on: await this.settings.approvalChain(),
      autoReturnLeadDays: await this.settings.autoReturnLeadDays(),
      returnBufferDays: await this.settings.returnBufferDays(),
    }
  }

  // -------------------------------------------------------------------------
  // Asking
  // -------------------------------------------------------------------------

  async ask(legId: string, input: { askedTo: string; reason: string }, actor: CurrentUser) {
    const terms = await this.terms()
    if (!terms.on) {
      throw new DomainError(
        'EXTENSION_NOT_OPEN',
        'More time is asked for through the business matrix, and approval by the matrix is switched off.',
      )
    }
    const reason = input.reason?.trim()
    if (!reason) throw new DomainError('REQUIRED', 'Say why the demo needs longer, so the person deciding knows.')
    const asked = dayOf(input.askedTo)

    const id = await this.prisma.runInTransaction(async (tx) => {
      // One at a time: the movement is locked, so two asks cannot both find none waiting.
      await tx.$queryRaw`SELECT "id" FROM "MovementLeg" WHERE "id" = ${legId} FOR UPDATE`
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: { ...LEG_FOR_EXTENSION, extensions: { where: { status: 'PENDING' }, select: { id: true } } },
      })
      if (!leg) throw new NotFoundError('That movement')
      assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'ask for more time')

      if (leg.direction !== 'FORWARD') {
        throw new DomainError('EXTENSION_NOT_OPEN', 'A movement home has no demo to extend.')
      }
      const now = new Date()
      const verdict = mayAskForExtension({
        legStatus: leg.status,
        clock: this.clockOf(leg, now),
        statutoryDueDate: leg.demoCase.statutoryDueDate,
        autoReturnLeadDays: terms.autoReturnLeadDays,
        returnBufferDays: terms.returnBufferDays,
        waitingExtension: leg.extensions.length > 0,
      })
      if (!verdict.may) throw new DomainError('EXTENSION_NOT_OPEN', verdict.why)
      const refused = refuseExtensionDate(asked, verdict.runsTo, verdict.latest, now)
      if (refused) throw new DomainError('EXTENSION_DATE_REFUSED', refused)

      /*
       * Who decides, looked up now from the case owner's route — the person
       * the demo is for, never whoever typed the ask. The matrix can change
       * between the booking and the overrun, and the overrun is today.
       */
      const decides = extensionApproversOf(await matrixInput(tx, leg.demoCase.requestorUserId, actor))
      if (decides.kind === 'refused') {
        if (decides.code === 'NOT_ON_MATRIX') throw new DomainError('NOT_ON_MATRIX', decides.message)
        throw new DomainError('MATRIX_INCOMPLETE', decides.message)
      }

      const days = extensionDays(verdict.runsTo, asked)
      const extension = await tx.demoExtension.create({
        data: {
          movementLegId: leg.id,
          raisedByUserId: actor.id,
          reason,
          runsTo: new Date(utcDayStart(verdict.runsTo)),
          askedTo: asked,
          days,
          dueAt: new Date(now.getTime() + DECIDE_WITHIN_HOURS * 3_600_000),
          candidates: { create: decides.userIds.map((userId) => ({ userId })) },
        },
      })

      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: leg.id,
        action: 'EXTENSION_ASKED',
        actor,
        detail: {
          extensionId: extension.id,
          runsTo: dayLabel(verdict.runsTo),
          askedTo: dayLabel(asked),
          days,
          reason,
          decidedBy: decides.fellBackToManager ? 'the requester’s manager' : 'the matrix’s extension approver',
        },
      })
      await this.notifications.notify(tx, 'EXTENSION_REQUESTED', {
        extensionId: extension.id,
        legId: leg.id,
        caseId: leg.demoCase.id,
        caseRef: leg.demoCase.caseRef,
        instrument: leg.demoCase.asset.description1,
        actorName: actor.displayName,
        requestorName: leg.demoCase.requestor.id === actor.id ? null : leg.demoCase.requestor.displayName,
        reason,
        dueDate: asked.toISOString(),
        onlyUserIds: decides.userIds,
      })
      return extension.id
    })

    return this.one(id, actor)
  }

  // -------------------------------------------------------------------------
  // Deciding
  // -------------------------------------------------------------------------

  async decide(id: string, input: { decision: 'GRANT' | 'REFUSE'; note?: string | undefined }, actor: CurrentUser) {
    const note = input.note?.trim() || null
    if (input.decision === 'REFUSE' && !note) {
      throw new DomainError('REQUIRED', 'Say why it is refused, so the person who asked knows what to do instead.')
    }
    const terms = await this.terms()

    await this.prisma.runInTransaction(async (tx) => {
      const extension = await loadExtension(tx, id)
      if (!extension) throw new NotFoundError('That extension')
      if (extension.status !== 'PENDING') throw new DomainError('EXTENSION_NOT_WAITING', notWaiting(extension))

      // Read now, not when it was asked: somebody who has since lost access has lost it here too.
      const mine = extension.candidates.some((one) => actsFor(actor, one.userId) && one.user.isActive)
      if (!mine) {
        throw new NotEntitledError(
          `This is for ${namesOf(extension) ?? 'the person the matrix names'} to decide.`,
        )
      }

      const leg = extension.leg
      const now = new Date()
      let grantedTo: Date | null = null
      if (input.decision === 'GRANT') {
        if (!EXTENDABLE_STATUSES.includes(leg.status)) {
          throw new DomainError('EXTENSION_NOT_OPEN', 'This demo has ended, so there is nothing to extend.')
        }
        /*
         * The wall has not moved, but a decision taken a week after the ask is
         * taken a week closer to it. What is kept is days, so the date this
         * grant would give is the demo's end now plus those days — which is
         * the date asked for unless the clock has moved since.
         */
        const clock = this.clockOf(leg, now)
        if (!clock.started || !clock.dueDate) {
          throw new DomainError('EXTENSION_NOT_OPEN', 'The demo clock has not started, so there is nothing to extend.')
        }
        const latest = extensionCap(leg.demoCase.statutoryDueDate, terms.autoReturnLeadDays, terms.returnBufferDays)
        grantedTo = addDays(clock.dueDate, extension.days)
        const refused = latest
          ? refuseExtensionDate(grantedTo, clock.dueDate, latest, now)
          : 'This case has no statutory clock, so there is nothing to measure more time against.'
        if (refused) throw new DomainError('EXTENSION_DATE_REFUSED', `${refused} Refuse it, and it can be asked again.`)
      }

      // Closed on the condition that it is still waiting, before anything else is written.
      const closed = await tx.demoExtension.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: input.decision === 'GRANT' ? 'GRANTED' : 'REFUSED',
          decidedByUserId: actor.id,
          decidedForGroupId: throughGroup(actor, extension.candidates.map((one) => one.userId))?.id ?? null,
          decidedAt: now,
          decisionNote: note,
        },
      })
      if (closed.count === 0) {
        const again = await loadExtension(tx, id)
        throw new DomainError('EXTENSION_NOT_WAITING', again ? notWaiting(again) : 'It was decided a moment ago.')
      }

      if (input.decision === 'GRANT') await this.extend(tx, extension, actor)

      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: leg.id,
        action: input.decision === 'GRANT' ? 'EXTENSION_GRANTED' : 'EXTENSION_REFUSED',
        actor,
        detail: {
          extensionId: extension.id,
          days: extension.days,
          ...(grantedTo ? { runsTo: dayLabel(grantedTo) } : {}),
          note,
        },
      })
      await this.notifications.notify(tx, 'EXTENSION_DECIDED', {
        legId: leg.id,
        caseId: leg.demoCase.id,
        caseRef: leg.demoCase.caseRef,
        instrument: leg.demoCase.asset.description1,
        actorName: actor.displayName,
        decision: input.decision,
        reason: note,
        dueDate: grantedTo?.toISOString() ?? null,
        // The person the demo is for, and whoever asked for them if that was somebody else.
        onlyUserIds: [...new Set([leg.demoCase.requestor.id, extension.raisedBy.id])],
      })
    })

    return this.one(id, actor)
  }

  /**
   * The one write a grant makes to the movement.
   *
   * Days onto the allowance, then both promises restated through the one
   * writer from the day the demo clock started. A unit whose clock was never
   * written — needing installation, delivered and never installed — keeps it
   * unwritten: the allowance grows and `legClock`'s delivery fallback counts
   * against it, but nothing promises a return-by date before an installation.
   */
  private async extend(tx: Tx, extension: Loaded, actor: CurrentUser): Promise<void> {
    const leg = extension.leg
    const allowance = (leg.legMaxDurationDays ?? 0) + extension.days
    const data: Record<string, unknown> = { legMaxDurationDays: allowance }

    const started = demoClockStartedAt({
      installedAt: leg.installedAt,
      deliveredAt: leg.deliveredAt,
      requiresInstallation: leg.demoCase.asset.product?.requiresInstallation ?? null,
    })
    if (started) {
      await startTheDemoClock(
        tx,
        this.settings,
        {
          legMaxDurationDays: allowance,
          demoRequestId: leg.demoRequestId,
          demoCase: { statutoryDueDate: leg.demoCase.statutoryDueDate },
        },
        started,
        data,
      )
    }

    // Overdue goes back to due soon; anywhere else in a running demo stays where it is.
    const to: LegStatus =
      leg.status === 'OVERDUE' ? applyLegTransition('OVERDUE', 'EXTEND_ALLOWANCE') : (leg.status as LegStatus)
    if (to !== leg.status) data.status = to

    await tx.movementLeg.update({ where: { id: leg.id }, data })
    await tx.legEvent.create({
      data: {
        movementLegId: leg.id,
        eventType: 'EXTEND_ALLOWANCE',
        fromStatus: leg.status,
        toStatus: to,
        actorUserId: actor.id,
        payload: { extensionId: extension.id, days: extension.days, allowanceDays: allowance },
      },
    })
    await this.audit.recordChanges(tx, {
      entityType: 'MovementLeg',
      entityId: leg.id,
      action: 'EXTEND_ALLOWANCE',
      actor,
      changes: [
        { field: 'legMaxDurationDays', from: leg.legMaxDurationDays, to: allowance },
        { field: 'legDueDate', from: leg.legDueDate, to: (data.legDueDate as Date | null | undefined) ?? leg.legDueDate },
        { field: 'status', from: leg.status, to },
      ],
    })
  }

  // -------------------------------------------------------------------------
  // Withdrawing
  // -------------------------------------------------------------------------

  /** Whoever asked, the person it is for, or the desk takes an ask back. */
  async withdraw(id: string, actor: CurrentUser) {
    await this.prisma.runInTransaction(async (tx) => {
      const extension = await loadExtension(tx, id)
      if (!extension) throw new NotFoundError('That extension')
      const owners = ownersOfCase(extension.leg.demoCase)
      if (extension.raisedBy.id !== actor.id) assertMayAct(actor, owners, 'case', 'take back an ask for more time')
      if (extension.status !== 'PENDING') throw new DomainError('EXTENSION_NOT_WAITING', notWaiting(extension))
      await this.close(tx, extension, `${actor.displayName} took the ask back.`, actor)
    })
    return this.one(id, actor)
  }

  /**
   * Withdraws whatever is waiting on a movement whose demo has just ended.
   *
   * Called by the three ways a demo ends — released, sent home (by a person or
   * by the auto-return), sent onward — inside their own transactions, so an
   * approver is never left deciding more time for an instrument that is
   * already in a truck.
   */
  async withdrawWaitingInTx(tx: Tx, legId: string, why: string, actor: CurrentUser | null): Promise<void> {
    const waiting = await tx.demoExtension.findMany({ where: { movementLegId: legId, status: 'PENDING' }, include: EXTENSION_VIEW })
    for (const extension of waiting) await this.close(tx, extension, why, actor)
  }

  private async close(tx: Tx, extension: Loaded, why: string, actor: CurrentUser | null): Promise<void> {
    const closed = await tx.demoExtension.updateMany({
      where: { id: extension.id, status: 'PENDING' },
      data: {
        status: 'WITHDRAWN',
        decidedAt: new Date(),
        // Somebody who took it back is named; a demo that ended is not a person.
        decidedByUserId: actor && !actor.id.startsWith('system:') ? actor.id : null,
        decisionNote: why,
      },
    })
    if (closed.count === 0) return
    await this.audit.record(tx, {
      entityType: 'MovementLeg',
      entityId: extension.leg.id,
      action: 'EXTENSION_WITHDRAWN',
      actor,
      detail: { extensionId: extension.id, why },
    })
    await this.notifications.notify(tx, 'EXTENSION_WITHDRAWN', {
      extensionId: extension.id,
      legId: extension.leg.id,
      caseRef: extension.leg.demoCase.caseRef,
      instrument: extension.leg.demoCase.asset.description1,
      reason: why,
      onlyUserIds: extension.candidates.map((one) => one.userId),
    })
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /** What is waiting on this person to decide. */
  async queue(actor: CurrentUser) {
    const rows = await this.prisma.demoExtension.findMany({
      where: { status: 'PENDING', candidates: { some: { userId: { in: actingIds(actor) } } } },
      orderBy: { createdAt: 'asc' },
      include: EXTENSION_VIEW,
    })
    const terms = await this.terms()
    return rows.map((row) => this.view(row, actor, terms))
  }

  /** What this person has decided, newest first. */
  async decided(actor: CurrentUser, take?: string) {
    const limit = Math.min(Math.max(Number(take) || 100, 1), 300)
    const rows = await this.prisma.demoExtension.findMany({
      where: {
        status: { in: ['GRANTED', 'REFUSED'] },
        OR: [{ decidedByUserId: actor.id }, { candidates: { some: { userId: { in: actingIds(actor) } } } }],
      },
      orderBy: { decidedAt: 'desc' },
      take: limit,
      include: EXTENSION_VIEW,
    })
    const terms = await this.terms()
    return rows.map((row) => this.view(row, actor, terms))
  }

  /**
   * One extension, as the person deciding it or waiting on it sees it.
   *
   * Everything the decision needs is here — the instrument, where it is, how
   * long it has had, the wall — so the approver does not need the case, which
   * their persona cannot open. Readable by its candidates, the case's owners
   * and the desk; anybody else is told it is not there.
   */
  async one(id: string, actor: CurrentUser) {
    const row = await loadExtension(this.prisma, id)
    if (!row) throw new NotFoundError('That extension')
    const candidate = row.candidates.some((one) => actsFor(actor, one.userId))
    if (!candidate && !isOwner(actor, ownersOfCase(row.leg.demoCase)) && !isTheDesk(actor)) {
      throw new NotFoundError('That extension')
    }
    return this.view(row, actor, await this.terms())
  }

  private view(row: Loaded, actor: CurrentUser, terms: ExtensionTerms) {
    const leg = row.leg
    const now = new Date()
    const clock = this.clockOf(leg, now)
    return {
      id: row.id,
      status: row.status,
      legId: leg.id,
      caseId: leg.demoCase.id,
      caseRef: leg.demoCase.caseRef,
      instrument: leg.demoCase.asset.description1,
      serialNumber: leg.demoCase.asset.serialNumber,
      categoryName: leg.demoCase.category.name,
      customer: leg.shipToAddress.name,
      city: leg.shipToAddress.city,
      requestor: leg.demoCase.requestor.displayName,
      askedBy: row.raisedBy.displayName,
      askedAt: row.createdAt,
      reason: row.reason,
      runsTo: row.runsTo,
      askedTo: row.askedTo,
      days: row.days,
      /** The allowance as it stands now — with any earlier grant already in it. */
      allowanceDays: leg.legMaxDurationDays,
      elapsedDays: clock.elapsedDays,
      statutoryDueDate: leg.demoCase.statutoryDueDate,
      latest: extensionCap(leg.demoCase.statutoryDueDate, terms.autoReturnLeadDays, terms.returnBufferDays),
      waitingOn: row.status === 'PENDING' ? namesOf(row) : null,
      decidedBy: row.decidedBy?.displayName ?? null,
      decidedAt: row.decidedAt,
      decisionNote: row.decisionNote,
      ageHours: Math.max(0, Math.floor((now.getTime() - row.createdAt.getTime()) / 3_600_000)),
      /** Whether it is this person's to decide, now. */
      yours: row.status === 'PENDING' && row.candidates.some((one) => actsFor(actor, one.userId) && one.user.isActive),
    }
  }

  /** The demo clock, live — the hourly job that marks a movement overdue lags. */
  private clockOf(
    leg: {
      dispatchedAt: Date | null
      installedAt: Date | null
      grnRecordedAt: Date | null
      deliveredAt: Date | null
      releasedAt: Date | null
      legMaxDurationDays: number | null
      demoCase: { category: { legAgeingBasis: 'DISPATCH' | 'INSTALLATION' } }
    },
    now: Date,
  ) {
    return legClock(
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
  }
}

/** Who an extension is waiting on, by name. */
function namesOf(row: Pick<Loaded, 'candidates'>): string | null {
  const names = row.candidates.filter((one) => one.user.isActive).map((one) => one.user.displayName)
  return names.length ? names.join(' or ') : null
}

/** Why an extension cannot be decided or withdrawn: worded by what happened to it. */
function notWaiting(row: Pick<Loaded, 'status' | 'decidedBy' | 'decidedAt' | 'decisionNote'>): string {
  const when = row.decidedAt ? ` on ${dayLabel(row.decidedAt)}` : ''
  const who = row.decidedBy?.displayName
  switch (row.status) {
    case 'GRANTED':
      return `It was granted${who ? ` by ${who}` : ''}${when}.`
    case 'REFUSED':
      return `It was refused${who ? ` by ${who}` : ''}${when}.`
    default:
      return `It was withdrawn${when}${row.decisionNote ? `: ${row.decisionNote}` : '.'}`
  }
}
