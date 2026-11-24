/**
 * An onward move before it is a movement.
 *
 * On UAT "Send it to another customer" was raised, sat with its FAS reviewer,
 * and nothing on the case said so: the page went on offering it again, and a
 * return was raised on top. An onward booking makes its movement only when it
 * is approved, so until then the request is all there is — and this says, in
 * the case's words, where it is going and who has it.
 *
 * Pure (C-1): requests in, words out.
 */

import type { RequestSummary } from '../api/client'
import { REQUEST_NOT_YET_MOVING } from './journey/status'

/** The statuses an onward booking waits in before it becomes a movement. */
const WAITING = new Set<string>(REQUEST_NOT_YET_MOVING)

/** The onward booking still waiting on this case, if there is one. */
export function pendingOnwardOf(requests: readonly RequestSummary[]): RequestSummary | null {
  return (
    [...requests]
      .filter((request) => request.isOnwardLeg && WAITING.has(request.status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null
  )
}

/** Who has it now, in a few words: "with Kalpit Keary for a cross-check". */
export function whoHasIt(request: Pick<RequestSummary, 'status' | 'currentStep' | 'approver'>): string {
  if (request.status === 'DRAFT') return 'not sent yet'
  if (request.status === 'RETURNED') return 'sent back to be changed'
  if (request.status === 'AWAITING_STOCK') return 'waiting for stock'
  const step = request.currentStep
  if (step) {
    const who = step.names || 'somebody'
    if (step.level === 'REVIEW') return `with ${who} for a cross-check`
    if (step.level === 'DESK') return `with ${who} at the desk`
    return `with ${who} to approve`
  }
  if (request.status === 'PENDING_APPROVAL' && request.approver) return `with ${request.approver} to approve`
  return 'with Sales Admin to review'
}

/** The line the case shows: "Going on to Patna · REQ-2026-00018 · with Kalpit Keary for a cross-check". */
export function pendingOnwardLine(
  request: Pick<RequestSummary, 'requestRef' | 'status' | 'currentStep' | 'approver' | 'shipTo' | 'city'>,
): string {
  const city = request.shipTo?.city ?? request.city
  return [`Going on to ${city ?? 'another customer'}`, request.requestRef, whoHasIt(request)].join(' · ')
}

/** What the onward screen says once it has raised one. */
export function raisedSentence(request: Pick<RequestSummary, 'requestRef' | 'status' | 'currentStep' | 'approver'>): string {
  return `Raised — ${request.requestRef}, ${whoHasIt(request)}.`
}
