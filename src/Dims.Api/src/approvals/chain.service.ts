/**
 * The approval matrix's chain, run: review, the desk, the manager.
 *
 * `domain/approval-chain.ts` decides who a request goes to; this writes it
 * down and moves it along. A request routed by the matrix has its three steps
 * written when it is sent — the review current (or skipped, with the reason),
 * the desk and the manager WAITING — and each is reached in turn:
 *
 *   review passes      → the request arrives at the desk
 *   desk passes        → the manager's step is activated by the routing that
 *                        follows every pass, exactly as a category-routed
 *                        request's task is created by it
 *   manager approves   → the challan is drawn, in the same act, as always
 *
 * and any of the three may send it back, which ends the round.
 *
 * ## Arriving at the desk
 *
 * The user's rule: when the desk raised the request, the desk's check is
 * skipped *unless something changed before it got there*. What changed is a
 * fingerprint comparison — the request as it was when the round began against
 * the request now — so a reviewer who corrects something and puts it back has
 * changed nothing, and one who swaps a paper has. A skipped desk still does the
 * desk's work: the same pass runs, as the person who raised it, inside a
 * savepoint, and if it cannot carry the request (a missing rate, a contested
 * unit) the desk step becomes current with the reason kept, rather than the
 * reason travelling back to whoever happened to press Pass on the review.
 */

import { Injectable } from '@nestjs/common'
import type { PrismaClient, RequestStatus } from '@prisma/client'
import { DomainError, NotFoundError } from '../common/domain-error'
import type { CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { SettingsService } from '../infrastructure/settings.service'
import { ReservationService } from '../inventory/reservation.service'
import { resolveChain, type ChainInput, type ChainOutcome, type ChainStep } from '../domain/approval-chain'
import { applyLegTransition, IllegalTransitionError, type LegStatus } from '../domain/leg-state-machine'
import { ApprovalsService } from './approvals.service'
import { DeskService } from './desk.service'
import { matrixInput } from './matrix-input'
import { requestContent } from './request-content'
import { CANDIDATE_PEOPLE, decidedFor, isLiveCandidate } from './steps'
import { staleWords } from './stale'

type Db = Tx | PrismaClient

/** How long a step waits before the chase starts, from the moment it is reached. */
const STEP_DUE_HOURS = 48

export interface StepDecision {
  readonly decision: 'APPROVE' | 'REJECT' | 'PASS' | 'SEND_BACK'
  readonly reason?: string | undefined
}

/** What the wizard shows before anybody presses Send. */
export interface RoutePreview {
  readonly routingMode: 'CATEGORY' | 'MATRIX'
  readonly steps?: readonly {
    readonly level: string
    readonly names: string | null
    readonly skipped: string | null
    readonly skipIfUnchanged: string | null
  }[]
  readonly refused?: string
}

const due = (from: Date) => new Date(from.getTime() + STEP_DUE_HOURS * 3_600_000)

@Injectable()
export class ChainService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly reservations: ReservationService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
    private readonly desk: DeskService,
  ) {}

  // -------------------------------------------------------------------------
  // Reading the matrix
  // -------------------------------------------------------------------------

  /** The facts the pure resolver takes, for one requester. See `matrix-input.ts`. */
  async chainInput(
    db: Db,
    requesterUserId: string,
    raiser: { id: string; displayName: string; roles: readonly string[] },
  ): Promise<ChainInput> {
    return matrixInput(db, requesterUserId, raiser)
  }

  async resolve(db: Db, requesterUserId: string, raiser: CurrentUser): Promise<ChainOutcome> {
    return resolveChain(await this.chainInput(db, requesterUserId, raiser))
  }

  /**
   * The dry-run: what sending would do, in names.
   *
   * The same resolver submit calls, so what the wizard says and what happens
   * cannot drift apart — the Japan project kept a copy of its rules in the
   * browser, in step with the server by hand.
   */
  async preview(
    requesterUserId: string,
    raiser: CurrentUser,
    booking?: { categoryCode: string; division: 'LSG' | 'CDG'; isOnwardLeg: boolean },
  ): Promise<RoutePreview> {
    if (!(await this.settings.approvalChain())) {
      // The category table names one approver, once the purpose is known.
      const name = booking ? await this.approvals.categoryApproverName(this.prisma, booking) : null
      return {
        routingMode: 'CATEGORY',
        steps: name ? [{ level: 'APPROVE', names: name, skipped: null, skipIfUnchanged: null }] : [],
      }
    }
    const input = await this.chainInput(this.prisma, requesterUserId, raiser)
    const outcome = resolveChain(input)
    if (outcome.kind === 'refused') return { routingMode: 'MATRIX', refused: outcome.message }
    const namesOf = (ids: readonly string[]) =>
      ids.length ? ids.map((id) => input.people.get(id)?.name ?? '').filter(Boolean).join(' or ') : null
    return {
      routingMode: 'MATRIX',
      steps: outcome.steps.map((step) => ({
        level: step.level,
        names: step.level === 'DESK' ? (namesOf(step.notifyUserIds) ?? 'Sales Admin') : namesOf(step.candidateUserIds),
        skipped: step.skip?.words ?? null,
        skipIfUnchanged: step.skipIfUnchanged?.words ?? null,
      })),
    }
  }

  // -------------------------------------------------------------------------
  // Sending
  // -------------------------------------------------------------------------

  /**
   * A round's three steps, written together.
   *
   * The review is current or skipped, with the reason stored on it; the desk
   * and the manager wait. Their candidates are written now, from the matrix as
   * it stands at the moment of sending — the desk's are the people the matrix
   * names, told when it arrives; who may act on it is the role, read then.
   */
  async materialise(tx: Tx, demoRequestId: string, round: number, steps: readonly ChainStep[]): Promise<void> {
    const now = new Date()
    for (const step of steps) {
      const reviewNow = step.level === 'REVIEW' && !step.skip
      const people = step.level === 'DESK' ? step.notifyUserIds : step.candidateUserIds
      await tx.approvalTask.create({
        data: {
          demoRequestId,
          round,
          sequence: step.sequence,
          level: step.level,
          approvalRouteId: step.routeId,
          candidateRole: step.level === 'DESK' ? 'SALES_ADMIN' : null,
          status: step.skip ? 'SKIPPED' : reviewNow ? 'PENDING' : 'WAITING',
          skipReason: step.skip?.words ?? null,
          activatedAt: reviewNow ? now : null,
          dueAt: reviewNow ? due(now) : null,
          candidates: { create: people.map((userId) => ({ userId, kind: 'PRIMARY' as const })) },
        },
      })
    }
  }

  /** Tells a round's reviewers that the request is theirs to cross-check. */
  async askForReview(tx: Tx, demoRequestId: string, actor: CurrentUser): Promise<void> {
    const request = await tx.demoRequest.findUniqueOrThrow({
      where: { id: demoRequestId },
      select: {
        requestRef: true,
        currentRound: true,
        requestor: { select: { displayName: true } },
        lines: { select: { product: { select: { description: true } } }, take: 1 },
      },
    })
    const review = await tx.approvalTask.findFirst({
      where: { demoRequestId, round: request.currentRound, level: 'REVIEW', status: 'PENDING' },
      include: { candidates: { select: { userId: true } } },
    })
    if (!review) return
    await this.notifications.notify(tx, 'REVIEW_REQUESTED', {
      requestId: demoRequestId,
      requestRef: request.requestRef,
      taskId: review.id,
      actorName: actor.displayName,
      instrument: request.lines[0]?.product.description ?? null,
      requestorName: request.requestor.displayName,
      onlyUserIds: review.candidates.map((c) => c.userId),
    })
  }

  // -------------------------------------------------------------------------
  // Arriving at the desk
  // -------------------------------------------------------------------------

  /**
   * The request reaches the desk — straight after it is sent when there is no
   * review, or when the review passes.
   *
   * Must be called inside the transaction that moved the request to
   * SUBMITTED, after that move and whatever decision caused it are written:
   * a failed auto-pass rolls back to its own savepoint and cannot undo them.
   */
  async arriveAtDesk(
    tx: Tx,
    demoRequestId: string,
  ): Promise<{ autoReview: { passed: true } | { passed: false; note: string } | null }> {
    const request = await tx.demoRequest.findUniqueOrThrow({
      where: { id: demoRequestId },
      select: {
        id: true,
        requestRef: true,
        currentRound: true,
        raisedBy: {
          select: {
            id: true,
            email: true,
            displayName: true,
            division: true,
            isActive: true,
            roles: { select: { roleKey: true } },
          },
        },
        lines: { select: { product: { select: { description: true } } }, take: 1 },
        shipToAddress: { select: { city: true } },
      },
    })
    const deskStep = await tx.approvalTask.findFirst({
      where: { demoRequestId, round: request.currentRound, level: 'DESK' },
      include: { candidates: { select: { userId: true } } },
    })
    if (!deskStep) throw new NotFoundError('The desk step of this request')

    const roundRow = await tx.requestRound.findUnique({
      where: { demoRequestId_round: { demoRequestId, round: request.currentRound } },
      select: { contentHash: true },
    })
    const now = await requestContent(tx, demoRequestId)
    const unchanged = roundRow?.contentHash === now.hash
    const raiser = request.raisedBy
    const raiserIsDesk = raiser.isActive && raiser.roles.some((role) => role.roleKey === 'SALES_ADMIN')

    const tellTheDesk = async (note: string | null) => {
      await this.notifications.notify(tx, 'REQUEST_SUBMITTED', {
        requestId: demoRequestId,
        requestRef: request.requestRef,
        taskId: deskStep.id,
        actorName: raiser.displayName,
        instrument: request.lines[0]?.product.description ?? null,
        city: request.shipToAddress?.city ?? null,
        note,
        // The people the matrix names for the desk; the whole desk when it names nobody.
        ...(deskStep.candidates.length ? { onlyUserIds: deskStep.candidates.map((c) => c.userId) } : {}),
      })
    }
    const activate = async () => {
      const at = new Date()
      await tx.approvalTask.update({
        where: { id: deskStep.id },
        data: { status: 'PENDING', activatedAt: at, dueAt: due(at) },
      })
    }

    if (raiserIsDesk && unchanged) {
      const asRaiser: CurrentUser = {
        id: raiser.id,
        email: raiser.email,
        displayName: raiser.displayName,
        division: raiser.division,
        roles: raiser.roles.map((role) => role.roleKey),
      }
      await tx.$executeRawUnsafe('SAVEPOINT dims_auto_review')
      try {
        await tx.approvalTask.update({
          where: { id: deskStep.id },
          data: { status: 'SKIPPED', skipReason: `Raised by ${raiser.displayName} at the desk, and unchanged since.` },
        })
        const papers = await tx.attachment.findMany({
          where: { demoRequestId, isDeleted: false },
          select: { id: true },
        })
        // The raiser's own papers, counted as read by them: they attached them.
        await this.desk.passReview(tx, demoRequestId, { validatedDocumentIds: papers.map((p) => p.id) }, asRaiser)
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT dims_auto_review')
        return { autoReview: { passed: true } }
      } catch (error) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT dims_auto_review')
        const note = error instanceof Error ? error.message : 'The desk check could not run by itself.'
        await activate()
        /*
         * Kept, not only returned. Under the chain this runs from a
         * reviewer's Pass, so the HTTP response is the reviewer's; the desk
         * would otherwise find a request in its queue and no idea why it was
         * not carried through.
         */
        await this.audit.record(tx, {
          entityType: 'DemoRequest',
          entityId: demoRequestId,
          action: 'DESK_CHECK_STOPPED',
          actor: asRaiser,
          detail: { note },
        })
        await tellTheDesk(note)
        return { autoReview: { passed: false, note } }
      }
    }

    await activate()
    if (raiserIsDesk && !unchanged) {
      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: 'DESK_BROUGHT_BACK',
        detail: { because: 'it changed before it reached the desk' },
      })
    }
    await tellTheDesk(raiserIsDesk && !unchanged ? 'It changed before it reached you, so it needs your check.' : null)
    return { autoReview: null }
  }

  // -------------------------------------------------------------------------
  // Deciding a step
  // -------------------------------------------------------------------------

  /**
   * Every decision on a step taken in the app, whatever the step.
   *
   * Which decisions a step offers comes from its level, never from the
   * screen: a review is passed on or sent back; the manager approves, turns
   * down or sends back; the desk decides on its own review screen.
   */
  async decide(taskId: string, dto: StepDecision, actor: CurrentUser, channel: 'APP' | 'EMAIL') {
    const task = await this.prisma.approvalTask.findUnique({ where: { id: taskId }, select: { level: true } })
    if (!task) throw new NotFoundError('That approval task')

    if (task.level === 'REVIEW') {
      if (dto.decision !== 'PASS' && dto.decision !== 'SEND_BACK') {
        throw new DomainError('WRONG_STATE', 'A review is passed on or sent back. Declining it is the manager’s.')
      }
      return this.prisma.runInTransaction((tx) => this.decideReview(tx, taskId, dto, actor))
    }
    if (task.level === 'DESK') {
      throw new DomainError('WRONG_STATE', 'The desk decides on its own review screen.')
    }
    if (dto.decision === 'SEND_BACK') {
      return this.prisma.runInTransaction(async (tx) => {
        const step = await this.openStep(tx, taskId)
        return this.sendBack(tx, { requestId: step.demoRequestId, step, actor, reason: dto.reason })
      })
    }
    if (dto.decision === 'PASS') {
      throw new DomainError('WRONG_STATE', 'The manager approves or declines it.')
    }
    return this.approvals.applyDecision(taskId, { decision: dto.decision, reason: dto.reason }, actor, channel)
  }

  private async openStep(tx: Tx, taskId: string) {
    const step = await tx.approvalTask.findUnique({
      where: { id: taskId },
      include: { candidates: CANDIDATE_PEOPLE, demoRequest: true },
    })
    if (!step) throw new NotFoundError('That approval task')
    return step
  }

  /** The review: passed on to the desk, or sent back. */
  private async decideReview(tx: Tx, taskId: string, dto: StepDecision, actor: CurrentUser) {
    const step = await this.openStep(tx, taskId)
    const request = step.demoRequest
    this.refuseIfStale(step, request, 'IN_REVIEW')

    if (dto.decision === 'SEND_BACK') return this.sendBack(tx, { requestId: request.id, step, actor, reason: dto.reason })

    applyLegTransition('IN_REVIEW', 'PASS_REVIEW', {
      taskAlreadyDecided: step.status !== 'PENDING',
      reviewerAuthorised: isLiveCandidate(step.candidates, actor) && actor.roles.includes('REVIEWER'),
    })
    await this.close(tx, step.id, 'PASSED', 'PASS_REVIEW', 'IN_REVIEW')
    await tx.approvalDecision.create({
      data: {
        approvalTaskId: step.id,
        decision: 'PASS',
        reason: dto.reason ?? null,
        channel: 'APP',
        decidedByUserId: actor.id,
        forGroupUserId: decidedFor(step.candidates, actor),
      },
    })
    const moved = await tx.demoRequest.updateMany({
      where: { id: request.id, status: 'IN_REVIEW' },
      data: { status: 'SUBMITTED' },
    })
    if (moved.count === 0) throw new IllegalTransitionError('IN_REVIEW', 'PASS_REVIEW', 'This review has already been decided.')
    await this.audit.recordChanges(tx, {
      entityType: 'DemoRequest',
      entityId: request.id,
      action: 'REVIEW_PASSED',
      actor,
      changes: [{ field: 'status', from: 'IN_REVIEW', to: 'SUBMITTED' }],
    })
    const arrived = await this.arriveAtDesk(tx, request.id)
    return { requestId: request.id, decision: 'PASS' as const, ...arrived }
  }

  /**
   * Stale is a step whose request has moved on without it — worded by where
   * the request actually is. The old sentence called everything a withdrawal,
   * which was wrong the first time a request was sent back.
   */
  private refuseIfStale(
    step: { status: string; round: number },
    request: { status: string; currentRound: number },
    expected: LegStatus | readonly LegStatus[],
  ): void {
    if (step.status !== 'PENDING') return // the guard says "already decided"
    const fits = Array.isArray(expected) ? expected.includes(request.status as LegStatus) : request.status === expected
    if (fits && step.round === request.currentRound) return
    throw new DomainError('TASK_STALE', staleWords(request.status), { requestStatus: request.status })
  }

  /** Closes a step on the condition that it is still open, before anything else is written. */
  private async close(
    tx: Tx,
    taskId: string,
    to: 'PASSED' | 'SENT_BACK',
    trigger: 'PASS_REVIEW' | 'SEND_BACK',
    from: LegStatus,
  ): Promise<void> {
    const closed = await tx.approvalTask.updateMany({ where: { id: taskId, status: 'PENDING' }, data: { status: to } })
    if (closed.count === 0) throw new IllegalTransitionError(from, trigger, 'This request has already been decided.')
  }

  // -------------------------------------------------------------------------
  // Sending back
  // -------------------------------------------------------------------------

  /**
   * Back to whoever raised it, from the review, the desk or the manager.
   *
   * Not a refusal: the round ends — the step that sent it back SENT_BACK, the
   * rest CANCELLED, all kept — and the request waits to be changed and sent
   * again as the next round. Its units are held for the reservation hold
   * time rather than let go at once: releasing them would punish the raiser
   * for a question, and holding them for ever would strand them.
   */
  async sendBack(
    tx: Tx,
    input: {
      requestId: string
      step: { id: string; status: string; round: number; level: string; candidates: Parameters<typeof isLiveCandidate>[0] }
      actor: CurrentUser
      reason: string | undefined
    },
  ) {
    const request = await tx.demoRequest.findUniqueOrThrow({
      where: { id: input.requestId },
      select: {
        id: true,
        status: true,
        requestRef: true,
        currentRound: true,
        routingMode: true,
        requestorUserId: true,
        raisedByUserId: true,
      },
    })
    const from = request.status as LegStatus
    this.refuseIfStale(input.step, request, ['IN_REVIEW', 'SUBMITTED', 'AWAITING_STOCK', 'PENDING_APPROVAL'])

    const senderAuthorised =
      input.step.level === 'DESK'
        ? input.actor.roles.includes('SALES_ADMIN')
        : isLiveCandidate(input.step.candidates, input.actor)
    applyLegTransition(from, 'SEND_BACK', {
      routedByMatrix: request.routingMode === 'MATRIX',
      taskAlreadyDecided: input.step.status !== 'PENDING',
      senderAuthorised,
      sendBackReasonProvided: !!input.reason?.trim(),
    })
    const reason = input.reason!.trim()

    await this.close(tx, input.step.id, 'SENT_BACK', 'SEND_BACK', from)
    await tx.approvalTask.updateMany({
      where: { demoRequestId: request.id, round: request.currentRound, status: { in: ['PENDING', 'WAITING'] } },
      data: { status: 'CANCELLED' },
    })
    await tx.approvalDecision.create({
      data: {
        approvalTaskId: input.step.id,
        decision: 'SEND_BACK',
        reason,
        channel: 'APP',
        decidedByUserId: input.actor.id,
        forGroupUserId: decidedFor(input.step.candidates, input.actor),
      },
    })
    const moved = await tx.demoRequest.updateMany({
      where: { id: request.id, status: from as RequestStatus },
      data: { status: 'RETURNED' },
    })
    if (moved.count === 0) throw new IllegalTransitionError(from, 'SEND_BACK', 'This request has already been decided.')
    await tx.requestRound.updateMany({
      where: { demoRequestId: request.id, round: request.currentRound },
      data: { sentBackByUserId: input.actor.id, sentBackAt: new Date(), sentBackReason: reason },
    })
    await this.reservations.holdFor(tx, request.id, await this.settings.reservationHoldHours())

    await this.audit.recordChanges(tx, {
      entityType: 'DemoRequest',
      entityId: request.id,
      action: 'REQUEST_SENT_BACK',
      actor: input.actor,
      changes: [{ field: 'status', from, to: 'RETURNED' }],
    })
    await this.notifications.notify(tx, 'SENT_BACK', {
      requestId: request.id,
      requestRef: request.requestRef,
      actorName: input.actor.displayName,
      reason,
      onlyUserIds: [...new Set([request.requestorUserId, request.raisedByUserId])],
    })
    return { requestId: request.id, decision: 'SEND_BACK' as const, status: 'RETURNED' as const }
  }

  /** The desk sending a request back from its own review. */
  async sendBackFromDesk(demoRequestId: string, reason: string | undefined, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const request = await tx.demoRequest.findUnique({ where: { id: demoRequestId }, select: { currentRound: true } })
      if (!request) throw new NotFoundError('That request')
      const step = await tx.approvalTask.findFirst({
        where: { demoRequestId, round: request.currentRound, level: 'DESK' },
        include: { candidates: CANDIDATE_PEOPLE },
      })
      if (!step) {
        throw new DomainError('WRONG_STATE', 'Only a request routed by the approval matrix can be sent back.')
      }
      return this.sendBack(tx, { requestId: demoRequestId, step, actor, reason })
    })
  }
}

