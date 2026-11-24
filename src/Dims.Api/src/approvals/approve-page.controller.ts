/**
 * The page the emailed buttons land on.
 *
 * The SPA has no router and the approver has no session — this page needs
 * neither. It is served by the API itself at /approve, rendered on the
 * server, works with JavaScript disabled, and loads nothing from anywhere:
 * inline styles only, a plain <form method="POST">, and the token as the
 * credential exactly as decide-by-token holds it. GET shows what is being
 * decided; POST decides it and shows what happened — including the challan
 * number, because approving is issuing now.
 *
 * Every dead-end is a sentence, not an error code: a used link, an expired
 * link, a booking withdrawn while the mail sat in the inbox.
 */

import { Controller, Get, Header, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { Public } from '../common/identity'
import type { CurrentUser } from '../common/identity'
import { PrismaService } from '../infrastructure/prisma.service'
import { DomainError } from '../common/domain-error'
import { ApprovalsService, hashToken } from './approvals.service'
import { CANDIDATE_PEOPLE, isLiveCandidate, linkHolder } from './steps'
import { escapeHtml as esc } from '../domain/html'
import { unitLabel } from '../domain/unit-label'


function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font: 15px/1.55 'Segoe UI', Arial, sans-serif; background: #EFF3F1; color: #16211C; padding: 28px 16px; }
  .sheet { max-width: 560px; margin: 0 auto; background: #FFFFFF; border: 1px solid #D8E0DB; border-radius: 14px; padding: 26px 28px; }
  h1 { font-size: 18px; margin-bottom: 4px; }
  .sub { color: #5B6A63; font-size: 13px; margin-bottom: 18px; }
  dl { display: grid; grid-template-columns: 130px 1fr; gap: 6px 14px; font-size: 14px; margin: 14px 0 20px; }
  dt { color: #5B6A63; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; padding-top: 2px; }
  dd { font-weight: 600; }
  .mono { font-family: Consolas, 'Courier New', monospace; }
  .note { font-size: 13px; color: #5B6A63; margin-top: 14px; line-height: 1.6; }
  .ok { color: #1E6B45; } .bad { color: #B22C2C; }
  button { min-height: 48px; padding: 0 26px; border: none; border-radius: 999px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; }
  .approve { background: #1E6B45; color: #fff; }
  .reject { background: #B22C2C; color: #fff; }
  textarea { width: 100%; min-height: 84px; border: 1px solid #C8D2CC; border-radius: 8px; padding: 10px 12px; font: inherit; margin: 8px 0 14px; }
  .banner { border-radius: 10px; padding: 14px 16px; font-weight: 600; margin-bottom: 16px; }
  .banner.ok { background: #E8F4ED; border: 1px solid #BFDECC; }
  .banner.bad { background: #FBEAEA; border: 1px solid #EFC7C7; }
</style>
</head>
<body><div class="sheet">${body}</div></body>
</html>`
}

/** What happened to a step that is no longer open, in words. */
function decidedWords(status: string): string {
  switch (status) {
    case 'APPROVED':
      return 'This request was approved.'
    case 'REJECTED':
      return 'This request was declined.'
    case 'SENT_BACK':
      return 'This request was sent back to be changed; it will come to you again as a new round.'
    case 'CANCELLED':
      return 'This request was withdrawn, or sent back, before anybody decided it.'
    default:
      return `This step is ${status.toLowerCase().replace(/_/g, ' ')}.`
  }
}

/**
 * A request that moved on while the email sat in somebody's inbox.
 *
 * This used to say "withdrawn by the requester" whatever had happened, which
 * was wrong the first time a request was sent back rather than withdrawn.
 */
function staleWords(requestStatus: string, requestor: string): [string, string] {
  switch (requestStatus) {
    case 'WITHDRAWN':
      return [
        'Withdrawn by the requester',
        `${requestor} withdrew this request while the email sat in your inbox. Nothing to decide; any unit it claimed is already free again.`,
      ]
    case 'RETURNED':
      return [
        'Sent back to be changed',
        'This request was sent back to be changed. It will come to you again, with a note of what changed, as a new round.',
      ]
    case 'REJECTED':
      return ['Declined', 'This request has already been declined. There is nothing left to decide.']
    case 'APPROVED':
    case 'FULFILLED':
      return ['Already approved', 'This request has already been approved. There is nothing left to decide.']
    default:
      return [
        'Nothing to decide',
        `This request is ${requestStatus.toLowerCase().replace(/_/g, ' ')} — there is nothing left to decide here.`,
      ]
  }
}

@Controller('approve')
export class ApprovePageController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
  ) {}

  private async loadByToken(token: string) {
    if (!token) return { state: 'missing' as const }
    const task = await this.prisma.approvalTask.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        tokenUser: true,
        candidates: CANDIDATE_PEOPLE,
        demoRequest: {
          include: {
            requestor: { select: { displayName: true } },
            category: { select: { name: true } },
            customer: { select: { name: true } },
            shipToAddress: { select: { name: true, city: true } },
            reservations: {
              where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
              include: { asset: { select: { description1: true, serialNumber: true, assetNumber: true, unitNumber: true } } },
            },
          },
        },
      },
    })
    if (!task) return { state: 'unknown' as const }
    if (task.tokenUsedAt) return { state: 'used' as const, task }
    if (task.tokenExpiresAt && task.tokenExpiresAt < new Date()) return { state: 'expired' as const, task }
    if (task.status !== 'PENDING') return { state: 'decided' as const, task }
    if (task.demoRequest.status !== 'PENDING_APPROVAL') return { state: 'stale' as const, task }
    if (!task.tokenUser || !isLiveCandidate(task.candidates, task.tokenUser.id)) {
      return { state: 'notYours' as const, task }
    }
    return { state: 'live' as const, task }
  }

  @Get()
  @Public()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async landing(@Query('token') token?: string, @Query('decision') decision?: string) {
    const loaded = await this.loadByToken(token ?? '')

    if (loaded.state === 'missing' || loaded.state === 'unknown') {
      return page('DIMS approval', `<h1>This link is not an approval</h1>
        <p class="note">The link is incomplete or was never issued. Open DIMS to see what is waiting on you.</p>`)
    }
    if (loaded.state === 'used') {
      return page('Already decided', `<h1>This link has already been used</h1>
        <p class="note">The decision it carried was recorded. Open DIMS to see where the request went.</p>`)
    }
    if (loaded.state === 'expired') {
      return page('Link expired', `<h1>This link has expired</h1>
        <p class="note">Open DIMS to decide — the request is still waiting if nobody else has taken it.</p>`)
    }
    if (loaded.state === 'decided') {
      return page('Already decided', `<h1>Already decided</h1>
        <p class="note">${esc(decidedWords(loaded.task.status))} There is nothing left to do here.</p>`)
    }
    if (loaded.state === 'stale') {
      const [heading, said] = staleWords(loaded.task.demoRequest.status, loaded.task.demoRequest.requestor.displayName)
      return page(heading, `<h1>${esc(heading)}</h1>
        <p class="note">${esc(said)}</p>`)
    }
    if (loaded.state === 'notYours') {
      return page('Not yours to decide', `<h1>This request is no longer yours to decide</h1>
        <p class="note">The link was sent to somebody who can no longer decide it. Open DIMS to see who can.</p>`)
    }

    const request = loaded.task.demoRequest
    const wantsReject = decision === 'REJECT'
    const units = request.reservations
      .map((r) => `${r.asset.description1} (${unitLabel(r.asset)})`)
      .join('<br>')

    return page(`Approve ${request.requestRef}`, `
      <h1>${wantsReject ? 'Decline' : 'Approve'} this demo movement?</h1>
      <div class="sub">For ${esc(loaded.task.tokenUser?.displayName ?? 'you')} — one decision, recorded under your name.</div>
      <dl>
        <dt>Request</dt><dd class="mono">${esc(request.requestRef)}</dd>
        <dt>Asked by</dt><dd>${esc(request.requestor.displayName)}</dd>
        <dt>Purpose</dt><dd>${esc(request.category.name)}</dd>
        <dt>Customer</dt><dd>${esc(request.customer?.name ?? request.shipToAddress?.name ?? '—')}${request.shipToAddress?.city ? `, ${esc(request.shipToAddress.city)}` : ''}</dd>
        <dt>Instrument</dt><dd>${units || '—'}</dd>
        ${request.remarks ? `<dt>They said</dt><dd>${esc(request.remarks)}</dd>` : ''}
      </dl>
      <form method="POST" action="/approve">
        <input type="hidden" name="token" value="${esc(token ?? '')}">
        <input type="hidden" name="decision" value="${wantsReject ? 'REJECT' : 'APPROVE'}">
        ${wantsReject ? `<label for="reason">Why — the requestor reads this</label>
        <textarea id="reason" name="reason" required></textarea>` : ''}
        <button type="submit" class="${wantsReject ? 'reject' : 'approve'}">
          ${wantsReject ? 'Decline it' : 'Approve — the challan is drawn now'}
        </button>
      </form>
      <p class="note">${wantsReject ? '' : 'Approving issues the delivery challan in the same act. '}Meant to ${wantsReject ? 'approve' : 'decline'} instead? Use the other button in the email.</p>`)
  }

  @Post()
  @Public()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async decide(@Req() req: Request) {
    const body = (req.body ?? {}) as Record<string, unknown>
    const token = typeof body.token === 'string' ? body.token : ''
    const decision = body.decision === 'REJECT' ? 'REJECT' : body.decision === 'APPROVE' ? 'APPROVE' : null
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : undefined

    const loaded = await this.loadByToken(token)
    if (loaded.state !== 'live' || !decision) {
      // Same sentences as the GET; re-derive them rather than duplicating.
      return this.landing(token, undefined)
    }

    const actor: CurrentUser = linkHolder(loaded.task)

    try {
      const result = await this.approvals.applyDecision(loaded.task.id, { decision, reason }, actor, 'EMAIL')
      if (decision === 'APPROVE') {
        const challan = 'challanNumber' in result ? String(result.challanNumber) : null
        return page('Approved', `
          <div class="banner ok">Approved, and recorded under your name.</div>
          <h1 class="ok">${esc(loaded.task.demoRequest.requestRef)} is approved</h1>
          ${challan ? `<dl><dt>Challan</dt><dd class="mono">${esc(challan)}</dd></dl>
          <p class="note">The challan was issued in the same act — Sales Admin books the pickup next. Nothing else is needed from you.</p>` : ''}`)
      }
      return page('Declined', `
        <div class="banner ok">Recorded under your name.</div>
        <h1>${esc(loaded.task.demoRequest.requestRef)} is declined</h1>
        <p class="note">${esc(loaded.task.demoRequest.requestor.displayName)} will be told, with your reason. Every unit the booking claimed is free again.</p>`)
    } catch (error) {
      if (error instanceof DomainError && error.code === 'CHALLAN_BLOCKED') {
        return page('Not recorded', `
          <div class="banner bad">Your decision was not recorded.</div>
          <h1 class="bad">The challan could not be drawn</h1>
          <p class="note">${esc(error.message)}</p>`)
      }
      if (error instanceof DomainError) {
        return page('Not recorded', `
          <div class="banner bad">Your decision was not recorded.</div>
          <p class="note">${esc(error.message)}</p>`)
      }
      throw error
    }
  }
}
