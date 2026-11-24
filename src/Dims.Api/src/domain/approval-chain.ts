/**
 * Who has to see a request before it is approved, read off the business's
 * approval matrix.
 *
 * One function answers it, and everything that needs the answer calls this:
 * the wizard's "sending will route to…" line through a dry-run, and submit,
 * which writes down what it returns. Two copies of a routing rule is how the
 * Japan project came to show one chain in the browser and run another.
 *
 * The matrix is keyed by the person a request is *for* and names three
 * people for each of them:
 *
 *   1  REVIEW   their FAS cross-check — a colleague who reads what was raised
 *               in their name before anybody commits a unit to it
 *   2  DESK     Sales Admin, who does the desk's existing review
 *   3  APPROVE  their Sales Manager, the one signature the business asked for
 *
 * and a fourth, the extension approver, who is not part of this chain at all:
 * they decide an overrun demo, weeks later (`extensionApproversOf`).
 *
 * ## Skips are decided by who raised it, not who it is for
 *
 * A review is skipped when the only reviewer is the person who raised the
 * request — the twenty-three FAS and Marketing rows name the requester as
 * their own reviewer, and a colleague raising for someone they review has
 * done the cross-check by writing it. When Jorja raises on an engineer's
 * behalf, that engineer still reviews: it is their name on it.
 *
 * The desk is skipped when the desk raised it **and nothing changed before it
 * came back** — the user's rule. Whether anything changed is not known until
 * the review passes, so the desk step carries its skip as a condition rather
 * than as a verdict (`skipIfUnchanged`), and the verdict is taken on arrival.
 *
 * The approval is never skipped.
 *
 * ## Refuse rather than invent
 *
 * A requester who is not on the matrix, or whose row names nobody at a level,
 * or names only people who no longer have access, is refused with a sentence
 * saying what IT has to fix. No fallback account, no "everyone else" row:
 * inventing an approver is how work reaches somebody who was never told they
 * own it.
 *
 * Pure (C-1): ids and names in, steps out.
 */

import { createHash } from 'node:crypto'

export type ApprovalLevel = 'REVIEW' | 'DESK' | 'APPROVE'

/** One row of the matrix, as ids. Balendra Gillies has two; somebody off the matrix, none. */
export interface RouteRow {
  readonly id: string
  readonly reviewerUserId: string | null
  readonly deskUserId: string | null
  readonly managerUserId: string | null
  readonly extensionUserId: string | null
}

export interface ChainPerson {
  readonly id: string
  readonly name: string
  readonly isActive: boolean
}

export interface ChainInput {
  /** Who it is for. Their rows are the routes. */
  readonly requester: ChainPerson
  /** Who wrote it, and whether they hold the desk's role right now. */
  readonly raiser: ChainPerson & { readonly isDesk: boolean }
  readonly routes: readonly RouteRow[]
  /** Everybody the rows name, by id. A name the map lacks counts as nobody. */
  readonly people: ReadonlyMap<string, ChainPerson>
}

export type SkipCode = 'RAISED_BY_REVIEWER' | 'RAISED_BY_DESK'

export interface Skip {
  readonly code: SkipCode
  /** For the person reading the chain later. Stored on the step. */
  readonly words: string
}

export interface ChainStep {
  readonly sequence: 1 | 2 | 3
  readonly level: ApprovalLevel
  /**
   * Who may act. Empty for the desk, which is a role, read at the moment
   * somebody acts: a Sales Admin added next week can pick up a request sent
   * today.
   */
  readonly candidateUserIds: readonly string[]
  /** Who is told when the step becomes theirs. For the desk, whoever the matrix names. */
  readonly notifyUserIds: readonly string[]
  /** The row the step was read from, where one row decided it. */
  readonly routeId: string | null
  /** Skipped outright, at submit. */
  readonly skip: Skip | null
  /** The desk's conditional skip: taken if the request reaches the desk unchanged. */
  readonly skipIfUnchanged: Skip | null
}

export type ChainRefusalCode = 'NOT_ON_MATRIX' | 'MATRIX_INCOMPLETE'

export type ChainOutcome =
  | { readonly kind: 'chain'; readonly steps: readonly ChainStep[] }
  | { readonly kind: 'refused'; readonly code: ChainRefusalCode; readonly message: string }

const FIX = 'IT can put that right in User Management.'

function distinct(ids: readonly (string | null)[]): string[] {
  return [...new Set(ids.filter((id): id is string => id !== null && id !== ''))]
}

function namesOf(ids: readonly string[], people: ReadonlyMap<string, ChainPerson>): string {
  const names = ids.map((id) => people.get(id)?.name ?? 'somebody DIMS does not know')
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * The people a level names who can still act, or the sentence saying why
 * there are none. Shared by the three levels that name people, so "nobody
 * named" and "nobody left" read the same wherever they arise.
 */
function whoCanAct(
  named: readonly string[],
  role: string,
  input: ChainInput,
): { readonly ids: readonly string[] } | { readonly refusal: string } {
  const who = input.requester.name
  if (named.length === 0) return { refusal: `${who} has no ${role} on the approval matrix. ${FIX}` }
  const active = named.filter((id) => input.people.get(id)?.isActive === true)
  if (active.length === 0) {
    const gone = namesOf(named, input.people)
    return { refusal: `${who}'s ${role}, ${gone}, no longer has access to DIMS. ${FIX}` }
  }
  return { ids: active }
}

export function resolveChain(input: ChainInput): ChainOutcome {
  const { requester, raiser, routes, people } = input
  if (routes.length === 0) {
    return {
      kind: 'refused',
      code: 'NOT_ON_MATRIX',
      message: `${requester.name} is not on the approval matrix, so nobody is named to review or approve this. ${FIX}`,
    }
  }
  const oneRow = routes.length === 1 ? (routes[0]?.id ?? null) : null

  // 1 — the cross-check. Balendra's two rows make one pool of both reviewers.
  const reviewers = whoCanAct(distinct(routes.map((r) => r.reviewerUserId)), 'FAS reviewer', input)
  if ('refusal' in reviewers) return { kind: 'refused', code: 'MATRIX_INCOMPLETE', message: reviewers.refusal }
  const reviewPool = reviewers.ids.filter((id) => id !== raiser.id)
  const review: ChainStep = {
    sequence: 1,
    level: 'REVIEW',
    candidateUserIds: reviewPool,
    notifyUserIds: reviewPool,
    routeId: oneRow,
    skip:
      reviewPool.length > 0
        ? null
        : {
            code: 'RAISED_BY_REVIEWER',
            words:
              raiser.id === requester.id
                ? `Raised by ${raiser.name}, who is their own reviewer.`
                : `Raised by ${raiser.name}, who is ${requester.name}'s reviewer.`,
          },
    skipIfUnchanged: null,
  }

  // 2 — the desk. A role, not a list; the matrix only says who is told.
  const desk: ChainStep = {
    sequence: 2,
    level: 'DESK',
    candidateUserIds: [],
    notifyUserIds: distinct(routes.map((r) => r.deskUserId)).filter((id) => people.get(id)?.isActive === true),
    routeId: oneRow,
    skip: null,
    skipIfUnchanged: raiser.isDesk
      ? { code: 'RAISED_BY_DESK', words: `Raised by ${raiser.name} at the desk, and unchanged since.` }
      : null,
  }

  // 3 — the manager. Never skipped, not even for the manager's own raise.
  const managers = whoCanAct(distinct(routes.map((r) => r.managerUserId)), 'Sales Manager', input)
  if ('refusal' in managers) return { kind: 'refused', code: 'MATRIX_INCOMPLETE', message: managers.refusal }
  const approve: ChainStep = {
    sequence: 3,
    level: 'APPROVE',
    candidateUserIds: managers.ids,
    notifyUserIds: managers.ids,
    routeId: oneRow,
    skip: null,
    skipIfUnchanged: null,
  }

  return { kind: 'chain', steps: [review, desk, approve] }
}

/**
 * Who decides an extension for this requester.
 *
 * The matrix's last column, and only once the demo has overrun — the chain
 * above never reads it. The five Marketing rows leave it blank; for those,
 * and for any row that does, the requester's manager decides, which is what
 * the business asked for.
 */
export function extensionApproversOf(
  input: Pick<ChainInput, 'requester' | 'routes' | 'people'>,
):
  | { readonly kind: 'people'; readonly userIds: readonly string[]; readonly fellBackToManager: boolean }
  | { readonly kind: 'refused'; readonly code: ChainRefusalCode; readonly message: string } {
  const { requester, routes, people } = input
  if (routes.length === 0) {
    return {
      kind: 'refused',
      code: 'NOT_ON_MATRIX',
      message: `${requester.name} is not on the approval matrix, so nobody is named to decide an extension. ${FIX}`,
    }
  }
  const whole = { requester, routes, people, raiser: { ...requester, isDesk: false } }
  const named = distinct(routes.map((r) => r.extensionUserId))
  if (named.length > 0) {
    const approvers = whoCanAct(named, 'extension approver', whole)
    if ('refusal' in approvers) return { kind: 'refused', code: 'MATRIX_INCOMPLETE', message: approvers.refusal }
    return { kind: 'people', userIds: approvers.ids, fellBackToManager: false }
  }
  const managers = whoCanAct(distinct(routes.map((r) => r.managerUserId)), 'Sales Manager', whole)
  if ('refusal' in managers) return { kind: 'refused', code: 'MATRIX_INCOMPLETE', message: managers.refusal }
  return { kind: 'people', userIds: managers.ids, fellBackToManager: true }
}

// ---------------------------------------------------------------------------
// "Changed before his level"
// ---------------------------------------------------------------------------

/**
 * Everything about a request that a desk check would look at.
 *
 * The papers are in it by their hashes, not their names: a reviewer who swaps
 * a paper has changed the request even if the file is called the same thing,
 * and the raiser never read the new one.
 */
export interface RequestContent {
  readonly fields: Readonly<Record<string, string | number | boolean | null>>
  readonly lines: readonly {
    readonly productId: string
    readonly quantity: number
    readonly preferredAssetId: string | null
  }[]
  readonly paperHashes: readonly string[]
}

/**
 * One fingerprint of a request's content.
 *
 * Taken when a round begins and again when the review passes; the desk's
 * conditional skip is taken only if the two match. A fingerprint rather than a
 * count of corrections, so that a reviewer who changes something and then
 * puts it back has changed nothing — which is true.
 */
export function contentHash(content: RequestContent): string {
  const fields = Object.keys(content.fields)
    .sort()
    .map((key) => [key, content.fields[key] ?? null])
  const lines = [...content.lines]
    .map((line) => [line.productId, line.quantity, line.preferredAssetId ?? ''] as const)
    .sort((a, b) => `${a[0]}|${a[2]}`.localeCompare(`${b[0]}|${b[2]}`))
  const papers = [...content.paperHashes].sort()
  return createHash('sha256').update(JSON.stringify({ fields, lines, papers })).digest('hex')
}
