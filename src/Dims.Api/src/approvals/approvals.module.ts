/**
 * Approval — blueprint section 11.
 *
 * Approvers act from phone email, so the design is two taps from inbox to
 * decision. That is served by a signed, single-use, expiring token bound to
 * one task and one action, with a confirmation POST — never a GET that decides
 * something, because mail scanners follow links.
 *
 * Approving IS issuing: the leg opens and the challan stamps inside the
 * decision's own transaction, so the series order matches the issue order by
 * construction — the property Finance asked for, kept by moving the issuing
 * moment rather than by keeping a manual click.
 */

import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator'
import { DomainError, NotFoundError } from '../common/domain-error'
import { actingIds, actsFor, Public, Roles, User, type CurrentUser } from '../common/identity'
import { PrismaService } from '../infrastructure/prisma.service'
import { InventoryModule } from '../inventory/inventory.module'
import { CasesModule } from '../cases/cases.module'
import { ApprovalsService, hashToken } from './approvals.service'
import { DeskService } from './desk.service'
import { ChainService } from './chain.service'
import { CANDIDATE_PEOPLE, linkHolder, namesOnStep, primaryOf } from './steps'
import { OwnerOr } from '../common/owner-or.guard'
import { ApprovePageController } from './approve-page.controller'
import { ApprovalQueueDto } from '../common/queries'

/**
 * What this person decided: their own reviews and approvals, taken by them or by the group a
 * step named them in. The desk's passes are the desk's record, read on the case.
 */
function decidedBy(actor: CurrentUser): Prisma.ApprovalDecisionWhereInput {
  return {
    OR: [
      { decidedByUserId: actor.id },
      { approvalTask: { candidates: { some: { userId: { in: actingIds(actor) } } } } },
    ],
    approvalTask: { level: { in: ['REVIEW', 'APPROVE'] } },
  }
}

const DECIDED_INCLUDE = {
  decidedBy: { select: { id: true, displayName: true } },
  approvalTask: {
    include: {
      candidates: CANDIDATE_PEOPLE,
      demoRequest: {
        include: {
          category: { select: { name: true } },
          customer: { select: { name: true } },
          shipToAddress: { select: { name: true } },
          requestor: { select: { displayName: true } },
          demoCase: { select: { id: true, caseRef: true, status: true } },
        },
      },
    },
  },
} satisfies Prisma.ApprovalDecisionInclude

/**
 * A decision, as Decided shows it and as the record opens it.
 *
 * Read from the decision rather than the request, because the decision is the record: who,
 * when, through which channel, why, and it can never be updated (a trigger refuses UPDATE on
 * ApprovalDecision). A request declined and sent again shows both decisions.
 */
function decidedRow(d: Prisma.ApprovalDecisionGetPayload<{ include: typeof DECIDED_INCLUDE }>) {
  const request = d.approvalTask.demoRequest
  const since = d.approvalTask.activatedAt ?? d.approvalTask.createdAt
  const waitedHours = Math.max(0, Math.floor((d.decidedAt.getTime() - since.getTime()) / 3_600_000))
  const named = primaryOf(d.approvalTask.candidates)
  return {
    decisionId: d.id,
    taskId: d.approvalTaskId,
    /** A review passed or sent back, or an approval given or refused. */
    level: d.approvalTask.level,
    /** The round this was, and the one the request is on now: sent again since, if they differ. */
    round: d.approvalTask.round,
    currentRound: request.currentRound,
    requestId: request.id,
    requestRef: request.requestRef,
    decision: d.decision,
    reason: d.reason,
    // Whether it came through the app or straight from the email link.
    channel: d.channel,
    decidedAt: d.decidedAt,
    decidedBy: d.decidedBy.displayName,
    // A decision taken by someone other than the named approver is the
    // delegate having acted, and that is worth being able to see.
    onBehalfOf: !named || d.decidedByUserId === named.id ? null : (namesOnStep(d.approvalTask) ?? named.displayName),
    waitedHours,
    categoryName: request.category.name,
    division: request.division,
    requestor: request.requestor.displayName,
    customer: request.customer?.name ?? request.shipToAddress?.name ?? null,
    isOnwardLeg: request.isOnwardLeg,
    // Where it got to afterwards, which is the question a decided list
    // actually gets asked: did approving it achieve anything.
    requestStatus: request.status,
    caseRef: request.demoCase?.caseRef ?? null,
    caseId: request.demoCase?.id ?? null,
    caseStatus: request.demoCase?.status ?? null,
  }
}

/**
 * A decision on a step. Which of the four a step takes is its level's
 * business, decided in `ChainService.decide` — never by the screen.
 */
class DecisionDto {
  @IsIn(['APPROVE', 'REJECT', 'PASS', 'SEND_BACK']) decision!: 'APPROVE' | 'REJECT' | 'PASS' | 'SEND_BACK'
  @IsOptional() @IsString() @MaxLength(2000) reason?: string
}

/** The emailed link decides the manager's step, and only approves or declines. */
class TokenDecisionDto {
  @IsIn(['APPROVE', 'REJECT']) decision!: 'APPROVE' | 'REJECT'
  @IsOptional() @IsString() @MaxLength(2000) reason?: string
  @IsString() token!: string
}

@Controller('approvals')
export class ApprovalsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly chain: ChainService,
  ) {}

  /**
   * The P1 queue: what is waiting on the signed-in person — an approval, or a
   * FAS cross-check. The desk's own step is not here: the desk works it from
   * its review screen.
   */
  @Get()
  @Roles('APPROVER', 'SALES_ADMIN', 'REVIEWER')
  async queue(@User() actor: CurrentUser, @Query() query: ApprovalQueueDto) {
    const tasks = await this.prisma.approvalTask.findMany({
      where: {
        status: query.status ?? 'PENDING',
        level: { in: ['REVIEW', 'APPROVE'] },
        // Every candidate sees it — a delegate as well as the approver, each
        // reviewer in a pool — and whoever acts first closes it.
        // A step naming a group mailbox is waiting on everybody in it.
        candidates: { some: { userId: { in: actingIds(actor) } } },
      },
      orderBy: [{ activatedAt: 'asc' }, { createdAt: 'asc' }],
      include: {
        candidates: CANDIDATE_PEOPLE,
        demoRequest: {
          include: {
            category: true,
            customer: true,
            requestor: { select: { id: true, displayName: true } },
            shipToAddress: true,
            reservations: {
              where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
              include: { asset: { include: { product: true } } },
            },
            // What it asks for, for a cross-check: no unit is held until the desk awards one.
            lines: { where: { struckAt: null }, include: { product: true } },
            attachments: { where: { isDeleted: false }, include: { documentType: true } },
          },
        },
      },
    })

    // The requestor's open exposure. This does not exist in today's process and
    // is the single most useful decision input a Business Head can be given.
    const requestorIds = [...new Set(tasks.map((t) => t.demoRequest.requestorUserId))]
    const openCases = await this.prisma.demoCase.findMany({
      where: { requestorUserId: { in: requestorIds }, status: { in: ['OPEN', 'AT_RISK'] } },
      select: { requestorUserId: true, caseRef: true, firstDispatchedAt: true, statutoryLimitDays: true, legs: { select: { legDueDate: true, status: true } } },
    })

    const now = Date.now()
    return tasks.map((task) => {
      const request = task.demoRequest
      const mine = openCases.filter((c) => c.requestorUserId === request.requestorUserId)
      const overdue = mine.filter((c) => c.legs.some((l) => l.legDueDate && l.legDueDate.getTime() < now && l.status !== 'GRN_RECORDED'))
      // From when it became somebody's, not from when the row was written: a
      // step written at submit and reached a week later has waited a day.
      const ageHours = Math.floor((now - (task.activatedAt ?? task.createdAt).getTime()) / 3_600_000)

      return {
        taskId: task.id,
        /** A FAS cross-check or an approval: what the person is being asked for. */
        level: task.level,
        round: task.round,
        requestId: request.id,
        requestRef: request.requestRef,
        categoryCode: request.categoryCode,
        categoryName: request.category.name,
        legMaxDurationDays: request.category.legMaxDurationDays,
        statutoryLimitDays: request.category.caseStatutoryLimitDays,
        division: request.division,
        requestor: request.requestor.displayName,
        customer: request.customer?.name ?? request.shipToAddress?.name ?? null,
        shipTo: request.shipToAddress?.name ?? null,
        /* Where it is going. The one list in the app that did not say. */
        shipToCity: request.shipToAddress?.city ?? null,
        isOnwardLeg: request.isOnwardLeg,
        ageHours,
        // Past its escalation window it is also sitting with the standing
        // delegate. It stays here too — whoever acts first closes it.
        withDelegate: !!task.dueAt && task.dueAt.getTime() < now,
        units: request.reservations.length
          ? request.reservations.map((r) => ({
              serialNumber: r.asset.serialNumber,
              description: r.asset.description1,
              catalogueNumber: r.asset.product?.catalogueNumber ?? null,
            }))
          : request.lines.map((line) => ({
              serialNumber: null,
              description: line.product.description,
              catalogueNumber: line.product.catalogueNumber,
            })),
        documents: request.attachments.map((a) => ({ label: a.documentType.label, fileName: a.fileName })),
        requestorExposure: {
          openCases: mine.length,
          overdueCases: overdue.length,
          worst: overdue[0]?.caseRef ?? null,
        },
      }
    })
  }

  /**
   * What this approver has already decided (P2).
   *
   * Reads the decisions rather than the tasks, because the decision is the
   * record — it carries who decided, when, through which channel, and the
   * reason, and it can never be updated (a trigger refuses UPDATE on
   * ApprovalDecision). A rejected request that was later resubmitted shows
   * both decisions, which is the point.
   */
  @Get('decided')
  @Roles('APPROVER', 'SALES_ADMIN', 'REVIEWER')
  async decided(@User() actor: CurrentUser, @Query('take') take?: string) {
    const limit = Math.min(Math.max(Number(take) || 100, 1), 300)

    const decisions = await this.prisma.approvalDecision.findMany({
      where: decidedBy(actor),
      orderBy: { decidedAt: 'desc' },
      take: limit,
      include: DECIDED_INCLUDE,
    })
    return decisions.map(decidedRow)
  }

  /**
   * One decision this person took, to open from Decided (25-Sep-2026: "the approver cannot
   * see what they approved -- allow them to open exactly the request they approved or
   * rejected"). The same row as the list, so a link to an old one opens as readily as a
   * recent one; the request itself is read beside it, which an approver on any of its steps
   * may do.
   */
  @Get('decisions/:decisionId')
  @Roles('APPROVER', 'SALES_ADMIN', 'REVIEWER')
  async decision(@Param('decisionId') decisionId: string, @User() actor: CurrentUser) {
    const found = await this.prisma.approvalDecision.findFirst({
      where: { id: decisionId, ...decidedBy(actor) },
      include: DECIDED_INCLUDE,
    })
    if (!found) throw new NotFoundError('That decision')
    return decidedRow(found)
  }

  /** One step, as the person deciding it sees it. */
  @Get(':taskId')
  @Roles('APPROVER', 'SALES_ADMIN', 'REVIEWER', 'SYS_ADMIN')
  @OwnerOr({ subject: 'task', param: 'taskId', roles: ['SALES_ADMIN', 'SYS_ADMIN'] })
  async one(@Param('taskId') taskId: string, @User() actor: CurrentUser) {
    const task = await this.prisma.approvalTask.findUnique({
      where: { id: taskId },
      include: {
        candidates: CANDIDATE_PEOPLE,
        demoRequest: { select: { id: true, requestRef: true, status: true, currentRound: true } },
      },
    })
    if (!task) throw new NotFoundError('That approval')
    const mine = task.candidates.some((candidate) => actsFor(actor, candidate.userId))
    return {
      taskId: task.id,
      level: task.level,
      round: task.round,
      status: task.status,
      since: task.activatedAt,
      names: namesOnStep(task),
      requestId: task.demoRequest.id,
      requestRef: task.demoRequest.requestRef,
      requestStatus: task.demoRequest.status,
      /** Whether it is this person's to decide, now. */
      yours: mine && task.status === 'PENDING' && task.round === task.demoRequest.currentRound,
      decisions: task.level === 'REVIEW' ? ['PASS', 'SEND_BACK'] : task.level === 'APPROVE' ? ['APPROVE', 'REJECT', 'SEND_BACK'] : [],
    }
  }

  @Post(':taskId/decide')
  @Roles('APPROVER', 'SALES_ADMIN', 'REVIEWER')
  decide(@Param('taskId') taskId: string, @Body() dto: DecisionDto, @User() actor: CurrentUser) {
    return this.chain.decide(taskId, dto, actor, 'APP')
  }

  /**
   * The email path. Public because the token is the credential — but it is
   * single-use, expiring, bound to one task, and it still requires a POST.
   */
  @Post('decide-by-token')
  @Public()
  async decideByToken(@Body() dto: TokenDecisionDto) {
    const task = await this.prisma.approvalTask.findUnique({
      where: { tokenHash: hashToken(dto.token) },
      include: { tokenUser: true, candidates: CANDIDATE_PEOPLE },
    })
    // Only the manager's step is ever mailed a link; anything else is not one.
    if (!task || task.level !== 'APPROVE') throw new NotFoundError('That approval link')
    if (task.tokenUsedAt) throw new DomainError('TOKEN_USED', 'This link has already been used.')
    if (task.tokenExpiresAt && task.tokenExpiresAt < new Date()) {
      throw new DomainError('TOKEN_EXPIRED', 'This link has expired. Open DIMS to decide.')
    }
    const actor = linkHolder(task)
    return this.approvals.applyDecision(task.id, dto, actor, 'EMAIL')
  }

  /**
   * The approval email for a task, readable before anything is sent.
   *
   * Deliberately viewable: the wording of the one message an approver acts on
   * should be agreed by the people who will receive it, not discovered in
   * production. Passing no token renders the links as placeholders, because the
   * raw token exists only at the moment it is issued — only its hash is stored,
   * and re-deriving it later would defeat the point.
   */
  @Get(':taskId/email')
  @Roles('APPROVER', 'SALES_ADMIN', 'SYS_ADMIN')
  async approvalEmail(@Param('taskId') taskId: string) {
    const email = await this.approvals.composeFor(this.prisma, taskId, null)
    return { taskId, ...email, note: 'The one-time links are shown as placeholders. They exist only in the sent mail.' }
  }
}

@Module({
  imports: [InventoryModule, CasesModule],
  controllers: [ApprovalsController, ApprovePageController],
  providers: [ApprovalsService, DeskService, ChainService],
  exports: [ApprovalsService, DeskService, ChainService],
})
export class ApprovalsModule {}
