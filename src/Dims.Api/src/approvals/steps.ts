/**
 * A step's people, read the same way everywhere.
 *
 * Who may act on an approval step is a table of candidates, not a column —
 * a pool of reviewers is as ordinary as a single approver. So every service
 * and every projection that used to read `task.approver` reads the candidates
 * through the select below and the three functions after it, and "who is this
 * waiting on" has one answer.
 */

import type { Prisma } from '@prisma/client'
import { DomainError } from '../common/domain-error'
import { actsFor, throughGroup, type CurrentUser } from '../common/identity'

/** The select that yields a step's candidates, primaries first. */
export const CANDIDATE_PEOPLE = {
  select: {
    kind: true,
    userId: true,
    user: { select: { id: true, displayName: true, email: true, isActive: true, division: true } },
  },
  orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
} satisfies Prisma.ApprovalTask$candidatesArgs

export interface CandidateLike {
  readonly kind: string
  readonly userId: string
  readonly user: { readonly id: string; readonly displayName: string; readonly email: string; readonly isActive: boolean }
}

export interface StepLike {
  readonly round: number
  readonly sequence: number
  readonly status: string
  readonly activatedAt: Date | null
  readonly candidates: readonly CandidateLike[]
}

const latestFirst = (a: StepLike, b: StepLike): number => b.round - a.round || b.sequence - a.sequence

/**
 * The step a request is waiting on — or, once nothing is, the last one that
 * was anybody's. The newest *row* is the wrong answer: a request routed by the
 * matrix writes its later steps when it is sent, so the newest row of a
 * request that is with FAS is the manager's step, still waiting.
 */
export function currentStepOf<T extends StepLike>(steps: readonly T[]): T | null {
  const pending = [...steps].filter((step) => step.status === 'PENDING').sort(latestFirst)[0]
  if (pending) return pending
  return [...steps].filter((step) => step.activatedAt !== null).sort(latestFirst)[0] ?? null
}

/** The people a step names, primaries first: "Feargal Butala", or "A or B" for a pool. */
export function namesOnStep(step: Pick<StepLike, 'candidates'> | null | undefined): string | null {
  if (!step) return null
  const primary = step.candidates.filter((c) => c.kind === 'PRIMARY').map((c) => c.user.displayName)
  const names = primary.length ? primary : step.candidates.map((c) => c.user.displayName)
  return names.length ? names.join(' or ') : null
}

/** The named person on a step: who the emailed link goes to. */
export function primaryOf<C extends CandidateLike>(candidates: readonly C[]): C['user'] | null {
  return (candidates.find((c) => c.kind === 'PRIMARY') ?? candidates[0])?.user ?? null
}

/**
 * Whether this person is one of the people a step may be decided by, and still has access.
 *
 * Given somebody signed in rather than an id, a step naming a group mailbox
 * they are in is theirs too: the mailbox cannot sign in, so its members act.
 */
export function isLiveCandidate(
  candidates: readonly CandidateLike[],
  who: string | Pick<CurrentUser, 'id' | 'groups'>,
): boolean {
  if (typeof who === 'string') return candidates.some((c) => c.userId === who && c.user.isActive)
  return candidates.some((c) => actsFor(who, c.userId) && c.user.isActive)
}

/** The group a decision was taken for, when the step named the group and not the person. */
export function decidedFor(
  candidates: readonly { readonly userId: string }[],
  actor: Pick<CurrentUser, 'id' | 'groups'>,
): string | null {
  return throughGroup(actor, candidates.map((c) => c.userId))?.id ?? null
}

/**
 * Who an emailed link acts as: the person it was mailed to, and nobody else.
 *
 * It used to act as the task's approver, whoever held the link; now the
 * person is written on the step when the link is minted, and the link is dead
 * the moment they lose access or stop being one of the step's candidates —
 * the same check the app makes of somebody signed in.
 */
export function linkHolder(task: {
  tokenUser: { id: string; email: string; displayName: string; division: CurrentUser['division'] } | null
  candidates: readonly CandidateLike[]
}): CurrentUser {
  const holder = task.tokenUser
  if (!holder || !isLiveCandidate(task.candidates, holder.id)) {
    throw new DomainError(
      'LINK_NOT_LIVE',
      'This link was sent to somebody who can no longer decide this request. Open DIMS to see who can.',
    )
  }
  return {
    id: holder.id,
    email: holder.email,
    displayName: holder.displayName,
    division: holder.division,
    roles: ['APPROVER'],
  }
}
