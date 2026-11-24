/**
 * Turning an id into the handful of facts `access.ts` needs to decide.
 *
 * Every lookup here selects exactly four things — who it is for, who raised
 * it, and the approvers who hold or held a task — and nothing else. That is
 * deliberate: this runs before the handler on every guarded read, so it is the
 * one query in the system that must never grow. The moment it starts selecting
 * a case's legs "because they are useful", the guard has become a second,
 * slower copy of the endpoint.
 */

import { Injectable } from '@nestjs/common'
import { PrismaService } from '../infrastructure/prisma.service'
import { NotFoundError } from './domain-error'
import type { Subject } from './access'

/**
 * Everybody who may act on a step of a request that has reached them.
 *
 * A step not yet reached — the manager's, while FAS still has it — gives its
 * candidates nothing to read yet: they have not been asked. Once asked, they
 * keep reading what they were asked about, whatever they decided.
 */
const TASK_PEOPLE = {
  where: { activatedAt: { not: null } },
  select: { candidates: { select: { userId: true } } },
}

function approversOf(tasks: readonly { candidates: readonly { userId: string }[] }[]): string[] {
  return tasks.flatMap((task) => task.candidates.map((candidate) => candidate.userId))
}

@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A case's owners.
   *
   * The approvers come from the requests behind it rather than from the case,
   * because a case has no approver of its own — an onward move is approved
   * separately, and both approvers can read what they decided on.
   */
  async forCase(caseId: string): Promise<Subject> {
    const row = await this.prisma.demoCase.findUnique({
      where: { id: caseId },
      select: {
        requestorUserId: true,
        requests: { select: { requestorUserId: true, raisedByUserId: true, approvalTasks: TASK_PEOPLE } },
      },
    })
    if (!row) throw new NotFoundError('That case')

    return {
      requestorUserId: row.requestorUserId,
      // A case can carry more than one request, so "who raised it" is a set.
      // The first is the booking that opened it; the rest are onward moves and
      // bookings of a unit released in the field, and the people behind those
      // own the movements they raised.
      raisedByUserId: row.requests[0]?.raisedByUserId ?? null,
      alsoOwnerUserIds: row.requests.flatMap((request) => [request.requestorUserId, request.raisedByUserId]),
      approverUserIds: row.requests.flatMap((request) => approversOf(request.approvalTasks)),
    }
  }

  /** A movement's owners are its case's. */
  async forLeg(legId: string): Promise<Subject> {
    const leg = await this.prisma.movementLeg.findUnique({ where: { id: legId }, select: { demoCaseId: true } })
    if (!leg) throw new NotFoundError('That leg')
    return this.forCase(leg.demoCaseId)
  }

  async forRequest(requestId: string): Promise<Subject> {
    const row = await this.prisma.demoRequest.findUnique({
      where: { id: requestId },
      select: { requestorUserId: true, raisedByUserId: true, approvalTasks: TASK_PEOPLE },
    })
    if (!row) throw new NotFoundError('That request')

    return {
      requestorUserId: row.requestorUserId,
      raisedByUserId: row.raisedByUserId,
      approverUserIds: approversOf(row.approvalTasks),
    }
  }

  /**
   * An attachment belongs to whatever it hangs on.
   *
   * It hangs on exactly one of a request or a movement, so this is not a
   * choice between two answers — it is one answer reached two ways. An
   * attachment on neither is a row that should not exist, and is treated as
   * absent rather than as public.
   */
  async forAttachment(attachmentId: string): Promise<Subject> {
    const row = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: { demoRequestId: true, movementLegId: true, isDeleted: true },
    })
    if (!row || row.isDeleted) throw new NotFoundError('That document')

    if (row.demoRequestId) return this.forRequest(row.demoRequestId)
    if (row.movementLegId) return this.forLeg(row.movementLegId)
    throw new NotFoundError('That document')
  }

  /** An approval task's owners are its request's. */
  async forTask(taskId: string): Promise<Subject> {
    const task = await this.prisma.approvalTask.findUnique({
      where: { id: taskId },
      select: { demoRequestId: true },
    })
    if (!task) throw new NotFoundError('That approval')
    return this.forRequest(task.demoRequestId)
  }
}

/**
 * The `select` that yields a case's owners, for a service already loading it.
 *
 * A service acting on a leg has the row in front of it, so asking
 * `AccessService` again would be a second query for facts it could have
 * selected in the first. This is that select, in one place, so the eleven
 * sites that check ownership cannot each choose a slightly different subset —
 * which is how `raisedByUserId` came to be honoured in two of six.
 *
 * Approvers are deliberately absent: they may *read* a case and may not act on
 * one, so an action check never needs them and should not pay for the join.
 *
 * Every request, not just the first. A case carries one booking most of the
 * time and two or three when an instrument goes on somewhere or is taken from
 * where it stands, and the people behind those own the movements they raised.
 * Taking one meant a requestor could not confirm delivery of their own leg.
 */
export const CASE_OWNERS_SELECT = {
  requestorUserId: true,
  requests: { select: { requestorUserId: true, raisedByUserId: true }, orderBy: { createdAt: 'asc' } },
} as const

/** Reads a Subject out of whatever `CASE_OWNERS_SELECT` returned. */
export function ownersOfCase(row: {
  requestorUserId: string
  requests?: readonly { requestorUserId: string; raisedByUserId: string }[]
}): Subject {
  return {
    requestorUserId: row.requestorUserId,
    raisedByUserId: row.requests?.[0]?.raisedByUserId ?? null,
    alsoOwnerUserIds: (row.requests ?? []).flatMap((one) => [one.requestorUserId, one.raisedByUserId]),
  }
}
