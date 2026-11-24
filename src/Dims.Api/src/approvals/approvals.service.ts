/**
 * Approval as a service, because two doors now lead here.
 *
 * Routing used to be a button on a screen; it is now the automatic tail of a
 * passed review, so the logic lives where both the review transaction and the
 * (legacy) controller can call it inside their own transaction. The decision
 * likewise serves two channels — the app and the emailed token — through one
 * implementation, so what an approver may do can never depend on which door
 * they came through.
 */

import { createHash, randomBytes } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { DomainError, NotFoundError } from '../common/domain-error'
import type { CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { OriginService } from '../infrastructure/origin.service'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { SettingsService } from '../infrastructure/settings.service'
import { ReservationService } from '../inventory/reservation.service'
import { CasesService, type ChallanTaxOverride } from '../cases/cases.service'
import { applyLegTransition, IllegalTransitionError } from '../domain/leg-state-machine'
import { CANDIDATE_PEOPLE, decidedFor, isLiveCandidate, primaryOf } from './steps'
import { staleWords } from './stale'
import { composeApprovalEmail, type ApprovalEmailFacts } from '../domain/approval-email'
import { resolveValuation } from '../domain/valuation'
import { caseClock } from '../domain/clocks'
import { inr } from '../domain/money'
import { unitLabel } from '../domain/unit-label'

export const TOKEN_TTL_HOURS = 24 * 14

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export interface DecisionInput {
  decision: 'APPROVE' | 'REJECT'
  reason?: string | undefined
}

/**
 * The stamping failed AFTER a legal decision. Tagged so the caller can tell
 * "the decision was refused" (propagate as-is) from "the decision was fine
 * but the challan could not be drawn" (roll the whole thing back and keep
 * the token alive).
 */
class ChallanStampFailed extends Error {
  constructor(readonly reason: string) {
    super(reason)
    this.name = 'ChallanStampFailed'
  }
}

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly reservations: ReservationService,
    private readonly settings: SettingsService,
    private readonly origin: OriginService,
    private readonly cases: CasesService,
  ) {}

  /**
   * The reviewer's rates, shaped for the challan. What was checked against
   * MM03 at review is what gets stamped — the master is read only where the
   * reviewer said nothing.
   */
  private async reviewedOverrides(tx: Tx, requestId: string): Promise<ChallanTaxOverride[]> {
    const lines = await tx.demoRequestLine.findMany({
      where: { demoRequestId: requestId, struckAt: null, reviewedHsnCode: { not: null } },
    })
    return lines
      .filter((l) => l.preferredAssetId)
      .map((l) => ({
        assetId: l.preferredAssetId!,
        hsnCode: l.reviewedHsnCode!,
        gstRate: l.reviewedGstRate?.toString(),
        reason: l.reviewedRateReason ?? undefined,
      }))
  }

  /**
   * The zero-touch tail of an approval: the leg opens, the challan stamps
   * with the reviewed rates — inside the decision's transaction. A failure here
   * is tagged so the whole decision rolls back rather than resting half-done.
   *
   * The challan and nothing else. Approving used to raise the carrier pickup
   * sheet and the e-way bill request too, which claimed authority DIMS does not
   * have: the pickup is booked with the carrier's own system and the e-way bill
   * is raised on the government portal. Both come back as documents somebody
   * uploads into the docket.
   */
  private async stampOnApproval(tx: Tx, requestId: string, actor: CurrentUser) {
    try {
      const opened = await this.cases.openLegFromRequestInTx(tx, requestId, actor)
      const overrides = await this.reviewedOverrides(tx, requestId)
      const stamped = await this.cases.generateChallanInTx(tx, opened.legId, actor, overrides)
      return {
        caseId: opened.caseId,
        caseRef: opened.caseRef,
        legId: opened.legId,
        direction: opened.direction,
        challanNumber: stamped.challanNumber as string,
      }
    } catch (error) {
      throw new ChallanStampFailed(error instanceof Error ? error.message : 'The challan could not be drawn.')
    }
  }

  /**
   * The facts ROUTE_FOR_APPROVAL's guard tests — everything the challan will
   * need, proven before the approver is asked, because approval stamps the
   * challan in the same transaction. Shared with the review screen so what
   * the guard refuses is exactly what the screen warns about.
   */
  async challanReadiness(tx: Tx, requestId: string) {
    const request = await tx.demoRequest.findUnique({
      where: { id: requestId },
      include: {
        shipToAddress: { select: { stateCode: true } },
        lines: { where: { struckAt: null }, include: { product: true } },
      },
    })
    if (!request) throw new NotFoundError('That request')

    const origin = await this.origin.originWarehouse(tx)
    const template = await tx.documentTemplate.findFirst({
      where: { templateCode: 'DELIVERY_CHALLAN', isActive: true },
      select: { id: true },
    })

    const linesMissingRates = request.lines.filter(
      (l) => !(l.reviewedHsnCode ?? l.product.hsnCode) || (l.reviewedGstRate ?? l.product.gstRate) === null,
    )

    return {
      everyLineHasHsnAndGst: linesMissingRates.length === 0,
      linesMissingRates: linesMissingRates.map((l) => l.product.catalogueNumber),
      placeOfSupplyDerivable: !!request.shipToAddress?.stateCode,
      issuerGstinResolved: !!origin.gstin,
      templateActive: !!template,
    }
  }

  /**
   * Routes a validated request to its approver — or, where the category says
   * an onward leg needs none, approves it on the spot. Runs inside the
   * caller's transaction: a passed review commits its routing or none of it.
   */
  async routeInTx(tx: Tx, requestId: string, actor: CurrentUser) {
    const request = await tx.demoRequest.findUnique({
      where: { id: requestId },
      include: { category: true },
    })
    if (!request) throw new NotFoundError('That request')
    if (request.status !== 'VALIDATED') {
      throw new DomainError('WRONG_STATE', `This request is ${request.status.toLowerCase()}, not ready to route.`)
    }

    // Routed by the business's matrix: the manager's step was written when it
    // was sent, and is reached now. No category shortcut applies to it.
    if (request.routingMode === 'MATRIX') return this.activateApproval(tx, request, actor)

    const matrix = await this.resolveApprover(tx, request.categoryCode, request.division, request.isOnwardLeg)
    const readiness = await this.challanReadiness(tx, requestId)

    // A category can be configured so an onward leg skips approval entirely
    // — Q-CAT-05 answered as configuration rather than as code.
    if (request.isOnwardLeg && !request.category.onwardLegRequiresApproval) {
      applyLegTransition('VALIDATED', 'AUTO_APPROVE', {
        isOnwardLeg: true,
        onwardLegRequiresApproval: false,
      })
      const updated = await tx.demoRequest.update({ where: { id: requestId }, data: { status: 'APPROVED' } })
      await this.reservations.consume(tx, requestId)
      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: requestId,
        action: 'REQUEST_AUTO_APPROVED',
        actor,
        detail: { basis: 'Category configured with onwardLegRequiresApproval = false' },
      })
      // No approver exists to stamp it, so the auto-approval stamps it here.
      const stamped = await this.stampOnApproval(tx, requestId, actor)
      return { autoApproved: true as const, request: updated, ...stamped }
    }

    applyLegTransition('VALIDATED', 'ROUTE_FOR_APPROVAL', {
      approverResolvesToExactlyOne: !!matrix,
      ...readiness,
    })
    if (!matrix) throw new NotFoundError('An approver for this route')

    const token = randomBytes(32).toString('base64url')

    /*
     * The delegate is a candidate too, when the matrix names one who still
     * exists: the column carries no foreign key, and a row naming somebody who
     * has since left is a stand-in who cannot stand in.
     */
    const delegate = matrix.delegateUserId && matrix.delegateUserId !== matrix.approverUserId
      ? await tx.appUser.findFirst({ where: { id: matrix.delegateUserId, isActive: true }, select: { id: true } })
      : null
    const now = new Date()

    const task = await tx.approvalTask.create({
      data: {
        demoRequestId: requestId,
        // Routed by category: one step per round, and it is the approval.
        round: Math.max(1, request.currentRound),
        sequence: 3,
        level: 'APPROVE',
        matrixRowId: matrix.id,
        status: 'PENDING',
        activatedAt: now,
        tokenUserId: matrix.approverUserId!,
        tokenHash: hashToken(token),
        tokenExpiresAt: new Date(now.getTime() + TOKEN_TTL_HOURS * 3_600_000),
        dueAt: new Date(now.getTime() + matrix.escalateAfterHours * 3_600_000),
        candidates: {
          create: [
            { userId: matrix.approverUserId!, kind: 'PRIMARY' },
            ...(delegate ? [{ userId: delegate.id, kind: 'DELEGATE' as const }] : []),
          ],
        },
      },
    })

    await tx.demoRequest.update({ where: { id: requestId }, data: { status: 'PENDING_APPROVAL' } })

    await this.audit.recordChanges(tx, {
      entityType: 'DemoRequest',
      entityId: requestId,
      action: 'ROUTED_FOR_APPROVAL',
      actor,
      changes: [{ field: 'status', from: 'VALIDATED', to: 'PENDING_APPROVAL' }],
    })

    /**
     * The raw token leaves only in the email; only its hash is stored. The
     * composed body travels with it so the dispatcher sends exactly what was
     * agreed, and so the message can be read in the app before any mail
     * transport exists.
     */
    const email = await this.composeFor(tx, task.id, token)

    await this.notifications.notify(tx, 'APPROVAL_REQUESTED', {
      requestId,
      requestRef: request.requestRef,
      taskId: task.id,
      token,
      subject: email.subject,
      body: email.body,
    })

    return { autoApproved: false as const, taskId: task.id, approverUserId: matrix.approverUserId! }
  }

  /**
   * The manager's step of a matrix-routed request, reached.
   *
   * WAITING since the request was sent; PENDING now, with the moment it became
   * theirs, a due date counted from then, and the one-time link minted for the
   * person it is mailed to. The same readiness check a category-routed request
   * gets, because the challan is drawn at approval either way.
   */
  private async activateApproval(
    tx: Tx,
    request: { id: string; requestRef: string; currentRound: number },
    actor: CurrentUser,
  ) {
    const step = await tx.approvalTask.findFirst({
      where: { demoRequestId: request.id, round: request.currentRound, level: 'APPROVE' },
      include: { candidates: CANDIDATE_PEOPLE },
    })
    const readiness = await this.challanReadiness(tx, request.id)
    const named = step ? primaryOf(step.candidates.filter((c) => c.user.isActive)) : null
    applyLegTransition('VALIDATED', 'ROUTE_FOR_APPROVAL', {
      approverResolvesToExactlyOne: !!named,
      ...readiness,
    })
    if (!step || !named) throw new NotFoundError('An approver for this route')

    const token = randomBytes(32).toString('base64url')
    const now = new Date()
    const reached = await tx.approvalTask.updateMany({
      where: { id: step.id, status: 'WAITING' },
      data: {
        status: 'PENDING',
        activatedAt: now,
        dueAt: new Date(now.getTime() + 48 * 3_600_000),
        tokenUserId: named.id,
        tokenHash: hashToken(token),
        tokenExpiresAt: new Date(now.getTime() + TOKEN_TTL_HOURS * 3_600_000),
      },
    })
    if (reached.count === 0) throw new DomainError('WRONG_STATE', 'The manager’s step is not waiting to be reached.')

    await tx.demoRequest.update({ where: { id: request.id }, data: { status: 'PENDING_APPROVAL' } })
    await this.audit.recordChanges(tx, {
      entityType: 'DemoRequest',
      entityId: request.id,
      action: 'ROUTED_FOR_APPROVAL',
      actor,
      changes: [{ field: 'status', from: 'VALIDATED', to: 'PENDING_APPROVAL' }],
    })

    const email = await this.composeFor(tx, step.id, token)
    await this.notifications.notify(tx, 'APPROVAL_REQUESTED', {
      requestId: request.id,
      requestRef: request.requestRef,
      taskId: step.id,
      token,
      subject: email.subject,
      body: email.body,
      // The link acts as the person it is bound to, so it goes to them alone.
      onlyUserIds: [named.id],
    })
    return { autoApproved: false as const, taskId: step.id, approverUserId: named.id }
  }

  /**
   * One decision implementation for both channels. What an approver may do
   * cannot depend on which door they came through.
   *
   * An approval is the issuing act: the leg opens and the challan stamps in
   * the same transaction, so series order equals issue order by construction
   * — issuing IS approving now. If the stamping fails (a template deactivated
   * between review and decision), the whole transaction rolls back: no
   * decision recorded, the token still live, and Sales Admin alerted — an
   * approver must never have approved something the system failed to issue.
   */
  async applyDecision(taskId: string, dto: DecisionInput, actor: CurrentUser, channel: 'APP' | 'EMAIL') {
    try {
      return await this.applyDecisionInner(taskId, dto, actor, channel)
    } catch (error) {
      if (!(error instanceof ChallanStampFailed)) throw error

      // A separate, small transaction: the decision is gone, but the fact
      // that it could not be taken is itself worth recording and telling.
      await this.prisma.runInTransaction(async (tx) => {
        const task = await tx.approvalTask.findUnique({
          where: { id: taskId },
          include: { demoRequest: { select: { id: true, requestRef: true } } },
        })
        if (!task) return
        await this.audit.record(tx, {
          entityType: 'DemoRequest',
          entityId: task.demoRequest.id,
          action: 'CHALLAN_BLOCKED_AT_APPROVAL',
          actor,
          detail: { reason: error.reason, channel },
        })
        await this.notifications.notify(tx, 'CHALLAN_BLOCKED', {
          requestId: task.demoRequest.id,
          requestRef: task.demoRequest.requestRef,
          reason: error.reason,
        })
      })

      throw new DomainError(
        'CHALLAN_BLOCKED',
        `Your decision was not recorded — the challan could not be drawn: ${error.reason} The link stays usable; Sales Admin has been alerted.`,
        { reason: error.reason },
      )
    }
  }

  private async applyDecisionInner(taskId: string, dto: DecisionInput, actor: CurrentUser, channel: 'APP' | 'EMAIL') {
    return this.prisma.runInTransaction(async (tx) => {
      const task = await tx.approvalTask.findUnique({
        where: { id: taskId },
        include: { demoRequest: true, candidates: CANDIDATE_PEOPLE },
      })
      if (!task) throw new NotFoundError('That approval task')

      // Read now, not at routing: somebody who has since lost access has lost
      // it for the decisions still waiting on them too.
      const authorised = isLiveCandidate(task.candidates, actor)
      const alreadyDecided = task.status !== 'PENDING'

      /**
       * Stale means the request moved on without this task — withdrawn, sent
       * back, decided another way. The emailed buttons must land on that fact,
       * not on a decision that would resurrect a dead booking. A task that was
       * itself already decided says so instead — that is the clearer answer.
       */
      if (
        !alreadyDecided &&
        (task.demoRequest.status !== 'PENDING_APPROVAL' || task.round !== task.demoRequest.currentRound)
      ) {
        throw new DomainError('TASK_STALE', staleWords(task.demoRequest.status), {
          requestStatus: task.demoRequest.status,
        })
      }

      /*
       * One person, one decision per round. The matrix never builds a chain
       * that asks somebody twice, but User Management can change a pool after
       * a request was sent; the check made when the chain was built is made
       * again here, at the moment it matters.
       */
      if (!alreadyDecided && task.level === 'APPROVE') {
        const earlier = await tx.approvalDecision.findFirst({
          where: {
            decidedByUserId: actor.id,
            approvalTask: { demoRequestId: task.demoRequestId, round: task.round, level: 'DESK' },
          },
          select: { id: true },
        })
        if (earlier) {
          throw new DomainError('NOT_TWICE', 'You did the desk’s check on this round, so its approval is somebody else’s.')
        }
      }

      const trigger = dto.decision === 'APPROVE' ? 'APPROVE' : 'REJECT'
      applyLegTransition('PENDING_APPROVAL', trigger, {
        taskAlreadyDecided: alreadyDecided,
        approverAuthorised: authorised,
        rejectionReasonProvided: dto.decision === 'REJECT' ? !!dto.reason?.trim() : true,
      })

      /*
       * Closed on the condition that it is still open, before anything else is
       * written. Two clicks — the app and the emailed link, or two people in a
       * pool — both read PENDING above; exactly one of them changes a row here,
       * and the other is refused before a hold is consumed or a challan drawn.
       */
      const closed = await tx.approvalTask.updateMany({
        where: { id: taskId, status: 'PENDING' },
        data: {
          status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          tokenUsedAt: channel === 'EMAIL' ? new Date() : task.tokenUsedAt,
        },
      })
      if (closed.count === 0) {
        throw new IllegalTransitionError('PENDING_APPROVAL', trigger, 'This request has already been decided.')
      }

      // Immutable: a reversal is a new row, never an update.
      await tx.approvalDecision.create({
        data: {
          approvalTaskId: taskId,
          decision: dto.decision,
          reason: dto.reason ?? null,
          channel,
          decidedByUserId: actor.id,
          forGroupUserId: decidedFor(task.candidates, actor),
        },
      })

      const requestId = task.demoRequestId
      let stamped: Awaited<ReturnType<ApprovalsService['stampOnApproval']>> | null = null
      if (dto.decision === 'APPROVE') {
        await tx.demoRequest.update({ where: { id: requestId }, data: { status: 'APPROVED' } })
        // The hold becomes the commitment...
        await this.reservations.consume(tx, requestId)
        // ...and the approval issues the movement: leg, challan, papers.
        stamped = await this.stampOnApproval(tx, requestId, actor)
      } else {
        await tx.demoRequest.update({ where: { id: requestId }, data: { status: 'REJECTED' } })
        await this.reservations.release(tx, requestId, `Declined: ${dto.reason ?? 'no reason given'}`)
      }

      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: requestId,
        action: dto.decision === 'APPROVE' ? 'REQUEST_APPROVED' : 'REQUEST_REJECTED',
        actor,
        detail: {
          channel,
          reason: dto.reason ?? null,
          decidedAs: actor.displayName,
          ...(stamped ? { challanNumber: stamped.challanNumber, caseRef: stamped.caseRef } : {}),
        },
      })

      await this.notifications.notify(tx, 'APPROVAL_DECIDED', {
        requestId,
        requestRef: task.demoRequest.requestRef,
        decision: dto.decision,
        reason: dto.reason ?? null,
        actorName: actor.displayName,
        ...(stamped ? { challanNumber: stamped.challanNumber, caseRef: stamped.caseRef } : {}),
      })

      return { requestId, decision: dto.decision, ...(stamped ?? {}) }
    })
  }

  /**
   * Assembles the facts an approver needs to decide without opening anything.
   * An approver who has to open three screens to find what a request commits
   * Acme to will approve without opening them.
   */
  async composeFor(tx: Tx, taskId: string, token: string | null) {
    const task = await tx.approvalTask.findUnique({
      where: { id: taskId },
      include: {
        tokenUser: { select: { displayName: true } },
        candidates: CANDIDATE_PEOPLE,
        demoRequest: {
          include: {
            category: true,
            customer: { select: { name: true } },
            shipToAddress: { select: { name: true, city: true } },
            requestor: { select: { displayName: true } },
            raisedBy: { select: { displayName: true } },
            demoCase: { select: { firstDispatchedAt: true, grnAt: true, statutoryLimitDays: true } },
            reservations: {
              where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
              include: {
                asset: {
                  select: {
                    description1: true,
                    serialNumber: true,
                    assetNumber: true,
                    unitNumber: true,
                    netBookValue: true,
                    valueForMovement: true,
                  },
                },
              },
            },
          },
        },
      },
    })
    if (!task) throw new NotFoundError('That approval task')

    const request = task.demoRequest
    const base = process.env.PUBLIC_BASE_URL ?? ''
    const link = (decision: string) =>
      token ? `${base}/approve?token=${encodeURIComponent(token)}&decision=${decision}` : `${base}/approve?token=…`

    /**
     * What the challan will actually carry, not the raw book value. A fully
     * depreciated instrument has a net book value of nothing and the challan
     * substitutes a standard value; quoting the raw figure told an approver
     * they were signing off ₹0.
     */


    let value = 0
    let anySubstituted = false
    for (const r of request.reservations) {
      try {
        const resolved = resolveValuation({
          netBookValue: r.asset.netBookValue.toString(),
          valueForMovement: r.asset.valueForMovement?.toString() ?? null,
        })
        value += Number(resolved.unitValue)
        // The list's figure for a unit the books carry at nothing: say so, or ₹10,000 reads as a price.
        if (resolved.source !== 'NBV' && !r.asset.netBookValue.greaterThan(0)) anySubstituted = true
      } catch {
        // No book value and no substitute. The challan refuses this later and
        // says so; an approval email is not the place to fail on it.
      }
    }

    const used = request.demoCase?.firstDispatchedAt
      ? caseClock(
          {
            firstDispatchedAt: request.demoCase.firstDispatchedAt,
            grnAt: request.demoCase.grnAt,
            statutoryLimitDays: request.demoCase.statutoryLimitDays,
          },
          new Date(),
        ).elapsedDays
      : null

    const ewayThreshold = (await this.settings.ewayBillThreshold()).toNumber()

    const facts: ApprovalEmailFacts = {
      requestRef: request.requestRef,
      approverName: task.tokenUser?.displayName ?? primaryOf(task.candidates)?.displayName ?? 'Approver',
      requestorName: request.requestor.displayName,
      raisedByName:
        request.raisedByUserId === request.requestorUserId ? null : request.raisedBy.displayName,
      categoryName: request.category.name,
      division: request.division,
      customerName: request.customer?.name ?? request.shipToAddress?.name ?? 'no customer named',
      shipToCity: request.shipToAddress?.city ?? null,
      units: request.reservations.map((r) => ({
        description: r.asset.description1,
        serialNumber: unitLabel(r.asset),
      })),
      movementValue: anySubstituted ? `${inr(value)} (standard value — fully depreciated)` : inr(value),
      requiresEwayBill: value > ewayThreshold,
      legAllowanceDays: request.category.legMaxDurationDays,
      statutoryLimitDays: request.category.caseStatutoryLimitDays,
      statutoryDaysUsed: used,
      isOnwardLeg: request.isOnwardLeg,
      remarks: request.remarks,
      approveUrl: link('APPROVE'),
      rejectUrl: link('REJECT'),
      inAppUrl: `${base}/`,
      linkExpiresInHours: TOKEN_TTL_HOURS,
    }

    return composeApprovalEmail(facts)
  }

  /**
   * Who a request routed by the category table would go to, by name — or
   * null when the category approves an onward move by itself, or the table
   * does not resolve to one person. The wizard and the desk's review panel
   * ask this rather than repeating the table's scoring in the browser.
   */
  async categoryApproverName(
    db: Tx,
    request: { categoryCode: string; division: 'LSG' | 'CDG'; isOnwardLeg: boolean },
  ): Promise<string | null> {
    if (request.isOnwardLeg) {
      const category = await db.categoryMaster.findUnique({
        where: { categoryCode: request.categoryCode },
        select: { onwardLegRequiresApproval: true },
      })
      if (category && !category.onwardLegRequiresApproval) return null
    }
    const row = await this.resolveApprover(db, request.categoryCode, request.division, request.isOnwardLeg)
    if (!row?.approverUserId) return null
    const person = await db.appUser.findUnique({ where: { id: row.approverUserId }, select: { displayName: true } })
    return person?.displayName ?? null
  }

  /** Exactly one row must match, or the transition guard refuses the route. */
  private async resolveApprover(tx: Tx, categoryCode: string, division: 'LSG' | 'CDG', isOnwardLeg: boolean) {
    const now = new Date()
    const candidates = await tx.approvalMatrix.findMany({
      where: {
        categoryCode,
        effectiveFrom: { lte: now },
        AND: [
          { OR: [{ division }, { division: null }] },
          { OR: [{ isOnwardLeg }, { isOnwardLeg: null }] },
          { OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
        ],
      },
    })

    // Most specific wins: a row naming this division beats one that does not,
    // and a row naming this leg kind beats one that applies to either.
    const score = (row: (typeof candidates)[number]) =>
      (row.division === division ? 2 : 0) + (row.isOnwardLeg === isOnwardLeg ? 1 : 0)

    const ranked = [...candidates].sort((a, b) => score(b) - score(a))
    const best = ranked[0]
    if (!best?.approverUserId) return null

    // Ambiguity is a configuration error, not something to resolve by picking
    // one. The transition guard turns this into a refusal the admin can act on.
    const tied = ranked.filter((row) => score(row) === score(best))
    return tied.length === 1 ? best : null
  }
}
