/**
 * Back to an earlier stage of a movement.
 *
 * `domain/rollback.ts` decides what may be gone back to and what each costs;
 * this writes it, in one transaction, and answers the screen's question first
 * with the same plan — so the losses a person reads before pressing are the
 * losses the press takes.
 *
 * A module of its own because it needs both sides of a seam that only goes
 * one way: the cases module cancels and restates a movement, and the approvals
 * module — which depends on cases — sends a booking back to its approver.
 */

import { Body, Controller, Get, Injectable, Module, Param, Post } from '@nestjs/common'
import { IsString, MaxLength, MinLength } from 'class-validator'
import { DomainError, NotFoundError } from '../common/domain-error'
import { Roles, User, type CurrentUser } from '../common/identity'
import { rollbackPlan, type RollbackFacts, type RollbackTarget } from '../domain/rollback'
import type { LegStatus } from '../domain/leg-state-machine'
import { AuditService } from '../infrastructure/audit.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { NotificationsService } from '../notifications/notifications.service'
import { CasesModule } from '../cases/cases.module'
import { CasesService } from '../cases/cases.service'
import { moveTheUnits } from '../cases/custody'
import { ExtensionsService } from '../cases/extensions.service'
import { ApprovalsModule } from '../approvals/approvals.module'
import { ApprovalsService } from '../approvals/approvals.service'
import { asJson, requestContent } from '../approvals/request-content'

/** Why, in a sentence: the trail's reader has nothing else to go on. */
class RollbackDto {
  @IsString() @MinLength(1) @MaxLength(60) to!: string
  @IsString() @MinLength(6) @MaxLength(200) reason!: string
}

type Db = Tx | PrismaService

/** What a screen is shown: every earlier stop, whether it may be gone back to, and its losses. */
function shown(target: RollbackTarget) {
  return {
    key: target.key,
    label: target.label,
    may: target.may,
    ...(target.why ? { why: target.why } : {}),
    loses: target.loses,
  }
}

@Injectable()
export class RollbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cases: CasesService,
    private readonly extensions: ExtensionsService,
    private readonly approvals: ApprovalsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async plan(legId: string) {
    const { facts } = await this.factsOf(this.prisma, legId)
    const plan = rollbackPlan(facts)
    return { targets: plan.targets.map(shown), ...(plan.why ? { why: plan.why } : {}) }
  }

  async rollBack(legId: string, to: string, reason: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const { facts, leg } = await this.factsOf(tx, legId)
      const plan = rollbackPlan(facts)
      const target = plan.targets.find((one) => one.key === to)
      if (!target) {
        throw new DomainError('CANNOT_ROLL_BACK', plan.why ?? `This movement has no earlier stage called "${to}".`)
      }
      if (!target.may) throw new DomainError('CANNOT_ROLL_BACK', target.why ?? 'That stage cannot be gone back to.')
      const apply = target.apply
      const note = `Rolled back to ${target.label.toLowerCase()}: ${reason}`

      /*
       * The movement that took over from this one goes first, while it has not
       * moved: cancelled, its number burnt, and the holder reinstated — which
       * is what puts this leg back at RELEASED before anything else is done.
       */
      if (apply.cancelsSuperseding && facts.superseding) {
        await this.cases.cancelLegInTx(
          tx,
          facts.superseding.id,
          { reasonCode: 'ROLLED_BACK', note, externalCancellationsDone: true },
          actor,
        )
        await this.unfulfil(tx, leg.demoRequestId)
      }

      const before = await tx.movementLeg.findUniqueOrThrow({ where: { id: legId } })
      const held = before as unknown as Record<string, unknown>
      const changes: { field: string; from: unknown; to: unknown }[] = []
      const data: Record<string, unknown> = {}
      for (const field of apply.clears) {
        if (held[field] === null || held[field] === undefined) continue
        data[field] = null
        changes.push({ field, from: held[field], to: null })
      }

      /*
       * The promise goes with the stage that made it — the leg's own due date
       * and the one the requestor is shown — because a date somebody is
       * measured against has no business outliving the event it counted from.
       */
      if (apply.stopsTheDemoClock && before.legDueDate) {
        data.legDueDate = null
        changes.push({ field: 'legDueDate', from: before.legDueDate, to: null })
        if (before.demoRequestId) {
          await tx.demoRequest.update({ where: { id: before.demoRequestId }, data: { returnByDate: null } })
        }
      }

      if (apply.cancelsThisLeg) {
        // Put where a cancellation may start from, then cancelled like any other.
        const cancellable: LegStatus =
          before.direction === 'RETURN'
            ? before.challanNumber
              ? 'CHALLAN_GENERATED'
              : 'RETURN_REQUESTED'
            : before.challanNumber
              ? 'CHALLAN_GENERATED'
              : 'APPROVED'
        await tx.movementLeg.update({ where: { id: legId }, data: { ...data, status: cancellable } as never })
        await this.cases.cancelLegInTx(
          tx,
          legId,
          { reasonCode: 'ROLLED_BACK', note, externalCancellationsDone: true },
          actor,
          { keepReservation: apply.reopensTheRequest },
        )
        if (before.direction === 'RETURN') {
          const forward = await tx.movementLeg.findFirst({
            where: { demoCaseId: before.demoCaseId, direction: 'FORWARD', status: 'RELEASED' },
            orderBy: { legSequence: 'desc' },
            select: { demoRequestId: true },
          })
          await this.unfulfil(tx, forward?.demoRequestId ?? null)
        }
        if (apply.reopensTheRequest && before.demoRequestId) {
          await this.reopenAtApproval(tx, before.demoRequestId, note, actor)
        }
      } else if (apply.status) {
        changes.unshift({ field: 'status', from: before.status, to: apply.status })
        await tx.movementLeg.update({ where: { id: legId }, data: { ...data, status: apply.status } as never })
      }

      /*
       * Every unit this movement carries stands where the stage says, not only
       * the case's own -- and back before this leg's own dispatch, on the
       * movement it took over from, with the holder, as before the box left.
       * The case is the same case: the 180 days are not the rollback's to touch.
       */
      if (apply.custody) {
        const holder = apply.handsBack ? await this.tookOverFrom(tx, before) : null
        await moveTheUnits(tx, legId, {
          status: apply.custody,
          ...(holder ? { currentLegId: holder.id, currentCaseId: before.demoCaseId } : {}),
        })
      }

      // A demo that no longer runs has nothing to extend.
      if (facts.waitingExtension && (apply.stopsTheDemoClock || apply.cancelsThisLeg)) {
        await this.extensions.withdrawWaitingInTx(tx, legId, note, actor)
      }

      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'ROLLED_BACK',
          fromStatus: before.status,
          toStatus: apply.status ?? 'CANCELLED',
          actorUserId: actor.id,
          payload: { to: target.key, label: target.label, reason, loses: target.loses } as never,
        },
      })
      if (changes.length) {
        await this.audit.recordChanges(tx, { entityType: 'MovementLeg', entityId: legId, action: 'ROLLED_BACK', actor, changes })
      }
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'ROLLED_BACK',
        actor,
        detail: { caseRef: facts.caseRef, to: target.label, reason, loses: [...target.loses] },
      })

      const kase = await tx.demoCase.findUniqueOrThrow({
        where: { id: before.demoCaseId },
        select: { caseRef: true, asset: { select: { description1: true } } },
      })
      await this.notifications.notify(tx, 'STEP_TAKEN_BACK', {
        caseId: before.demoCaseId,
        caseRef: kase.caseRef,
        legId,
        instrument: kase.asset.description1,
        actorName: actor.displayName,
        line: `back to ${target.label.toLowerCase()}`,
        reason,
      })

      return { legId, to: target.key, label: target.label, status: apply.status ?? 'CANCELLED', loses: target.loses }
    })
  }

  /**
   * The movement this one took over from: the case's latest forward leg before
   * it that was not cancelled -- the holder's, handed on to a return or an
   * onward move, or put back to RELEASED by a cancellation a moment ago.
   */
  private async tookOverFrom(tx: Tx, leg: { demoCaseId: string; legSequence: number }) {
    return tx.movementLeg.findFirst({
      where: {
        demoCaseId: leg.demoCaseId,
        direction: 'FORWARD',
        legSequence: { lt: leg.legSequence },
        status: { notIn: ['CANCELLED', 'REJECTED'] },
      },
      orderBy: { legSequence: 'desc' },
      select: { id: true },
    })
  }

  // ---- the facts ----------------------------------------------------------------------

  private async factsOf(db: Db, legId: string) {
    const leg = await db.movementLeg.findUnique({
      where: { id: legId },
      include: {
        demoCase: {
          select: {
            caseRef: true,
            status: true,
            firstDispatchedAt: true,
            asset: { select: { product: { select: { requiresInstallation: true } } } },
            legs: {
              select: { id: true, legSequence: true, direction: true, status: true, challanNumber: true, dispatchedAt: true, createdAt: true },
              orderBy: { legSequence: 'asc' },
            },
          },
        },
        demoRequest: {
          select: {
            status: true,
            approvalTasks: {
              where: { level: 'APPROVE' },
              orderBy: { round: 'desc' },
              take: 1,
              select: {
                decisions: { take: 1, select: { decidedBy: { select: { displayName: true } } } },
                candidates: { where: { kind: 'PRIMARY' }, take: 1, select: { user: { select: { displayName: true } } } },
              },
            },
          },
        },
        extensions: { where: { status: 'PENDING' }, select: { id: true } },
      },
    })
    if (!leg) throw new NotFoundError('That movement')

    /*
     * Whether this dispatch is the one the 180-day clock started from: the
     * case's clock is running and no other leg of it left earlier.
     */
    const others = leg.demoCase.legs.filter((one) => one.id !== leg.id)
    const startedTheStatutoryClock =
      Boolean(leg.dispatchedAt && leg.demoCase.firstDispatchedAt) &&
      !others.some((one) => one.dispatchedAt && leg.dispatchedAt && one.dispatchedAt <= leg.dispatchedAt)

    const next = others
      .filter((one) => one.legSequence > leg.legSequence && one.status !== 'CANCELLED' && one.status !== 'REJECTED')
      .sort((a, b) => a.legSequence - b.legSequence)[0]
    const task = leg.demoRequest?.approvalTasks[0]

    const facts: RollbackFacts = {
      leg: {
        id: leg.id,
        legSequence: leg.legSequence,
        direction: leg.direction,
        shipFromLocationId: leg.shipFromLocationId,
        pickupRequestedAt: leg.pickupRequestedAt,
        status: leg.status as LegStatus,
        challanNumber: leg.challanNumber,
        demoRequestId: leg.demoRequestId,
        carrierCode: leg.carrierCode,
        carrierToken: leg.carrierToken,
        awbNumber: leg.awbNumber,
        ewayBillNumber: leg.ewayBillNumber,
        docketSentAt: leg.docketSentAt,
        dispatchedAt: leg.dispatchedAt,
        deliveredAt: leg.deliveredAt,
        installedAt: leg.installedAt,
        workOrderNumber: leg.workOrderNumber,
        legDueDate: leg.legDueDate,
        releasedAt: leg.releasedAt,
        deInstalledAt: leg.deInstalledAt,
        createdAt: leg.createdAt,
      },
      caseRef: leg.demoCase.caseRef,
      caseOpen: leg.demoCase.status === 'OPEN' || leg.demoCase.status === 'AT_RISK',
      installs: leg.demoCase.asset.product?.requiresInstallation !== false,
      startedTheStatutoryClock,
      // The next live movement, which the domain reads only where this one was handed on to it.
      superseding:
        next
          ? {
              id: next.id,
              direction: next.direction,
              challanNumber: next.challanNumber,
              createdAt: next.createdAt,
              moved: Boolean(next.dispatchedAt),
            }
          : null,
      request: leg.demoRequest
        ? {
            status: leg.demoRequest.status,
            approver: task?.decisions[0]?.decidedBy.displayName ?? task?.candidates[0]?.user.displayName ?? null,
          }
        : null,
      waitingExtension: leg.extensions.length > 0,
    }
    return { facts, leg }
  }

  // ---- the booking, back with its approver -------------------------------------------------

  /**
   * The booking, back where it was before it was approved.
   *
   * A new round rather than the old one reopened: the round that approved it
   * is history and stays readable. Routed by the matrix, its review and desk
   * steps are skipped with the reason and the manager's step waits on the
   * same people it did; routed by category, `routeInTx` writes the approval
   * step as it always does. The unit it held is held again, as a hold rather
   * than a commitment, until somebody approves it.
   */
  private async reopenAtApproval(tx: Tx, requestId: string, note: string, actor: CurrentUser) {
    const request = await tx.demoRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: { id: true, currentRound: true, routingMode: true },
    })
    const round = request.currentRound + 1
    const content = await requestContent(tx, requestId)
    await tx.requestRound.create({
      data: {
        demoRequestId: requestId,
        round,
        routingMode: request.routingMode,
        snapshot: asJson(content.snapshot),
        contentHash: content.hash,
        changeNote: note,
        sentByUserId: actor.id,
      },
    })

    if (request.routingMode === 'MATRIX') {
      const last = await tx.approvalTask.findFirst({
        where: { demoRequestId: requestId, level: 'APPROVE' },
        orderBy: { round: 'desc' },
        select: { approvalRouteId: true, candidates: { select: { userId: true, kind: true } } },
      })
      const skipped = `Rolled back to the approval by ${actor.displayName}.`
      await tx.approvalTask.create({
        data: { demoRequestId: requestId, round, sequence: 1, level: 'REVIEW', status: 'SKIPPED', skipReason: skipped },
      })
      await tx.approvalTask.create({
        data: {
          demoRequestId: requestId,
          round,
          sequence: 2,
          level: 'DESK',
          candidateRole: 'SALES_ADMIN',
          status: 'SKIPPED',
          skipReason: skipped,
        },
      })
      await tx.approvalTask.create({
        data: {
          demoRequestId: requestId,
          round,
          sequence: 3,
          level: 'APPROVE',
          approvalRouteId: last?.approvalRouteId ?? null,
          status: 'WAITING',
          candidates: { create: (last?.candidates ?? []).map((one) => ({ userId: one.userId, kind: one.kind })) },
        },
      })
    }

    await tx.demoRequest.update({ where: { id: requestId }, data: { status: 'VALIDATED', currentRound: round } })
    // Held again, as a hold: the approval turns it into a commitment when it comes.
    await tx.reservation.updateMany({ where: { demoRequestId: requestId, status: 'CONSUMED' }, data: { status: 'ACTIVE' } })
    await this.approvals.routeInTx(tx, requestId, actor)
  }

  /**
   * The booking is the holder's again. Raising the return — or the move on —
   * is what marked it fulfilled, and that raising has been undone.
   */
  private async unfulfil(tx: Tx, requestId: string | null) {
    if (!requestId) return
    await tx.demoRequest.updateMany({
      where: { id: requestId, status: 'FULFILLED' },
      data: { status: 'APPROVED', fulfilledAt: null },
    })
  }
}

@Controller()
export class RollbackController {
  constructor(private readonly rollback: RollbackService) {}

  /**
   * Every earlier stage of a movement: whether it may be gone back to, why not
   * where it may not, and what going back to it loses. The screen draws this
   * on the rail's stops before anybody presses anything.
   */
  @Get('legs/:id/rollback')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  plan(@Param('id') id: string) {
    return this.rollback.plan(id)
  }

  /** Back to that stage, with a reason. The desk's or IT's, and audited every time. */
  @Post('legs/:id/rollback')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  rollBack(@Param('id') id: string, @Body() dto: RollbackDto, @User() actor: CurrentUser) {
    return this.rollback.rollBack(id, dto.to, dto.reason.trim(), actor)
  }
}

@Module({
  imports: [CasesModule, ApprovalsModule],
  controllers: [RollbackController],
  providers: [RollbackService],
})
export class RollbackModule {}
