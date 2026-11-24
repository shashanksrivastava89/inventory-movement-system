/**
 * Who may see a case, and who may act on one.
 *
 * Until now the answer to the first question was "anybody signed in". That was
 * a deliberate default, recorded as an open question, and the owner has since
 * closed it: sixty people will have accounts, and a demo booking names a
 * customer, a contact, a price and an instrument's whereabouts.
 *
 * The answer to the second question existed, but in four different shapes
 * across eleven places — each one written out by hand as
 * `requestorUserId !== actor.id && !roles.includes('SALES_ADMIN')`, and none of
 * them honouring `raisedByUserId`. So a booking Sales Admin raised on somebody
 * else's behalf could be submitted by the person it was for and not by the
 * person who wrote it, which is backwards.
 *
 * This file is the single answer to both, and it is pure: it takes an actor
 * and a subject and returns a verdict. Nothing here reads the database —
 * `AccessService` does that, and the split is what makes the matrix testable
 * as a table rather than as an integration test per endpoint.
 *
 * ## Not found, or forbidden?
 *
 * A **read** of something that is not yours answers *not found*. "Forbidden"
 * confirms the thing exists, which is half of what somebody probing for it
 * wanted to learn; a case reference is short enough to guess at.
 *
 * An **action** on something that is not yours answers *forbidden*. By then
 * the person is holding a screen that told them it was theirs — usually a
 * stale tab, or a link somebody pasted — and "not found" would send them
 * hunting for a bug instead of telling them the truth.
 */

import type { RoleKey } from '@prisma/client'
import { DomainError, NotFoundError } from './domain-error'

/**
 * Roles that read everything.
 *
 * The desk works every case by definition. Finance proves that every movement
 * went out and came back inside 180 days, which is not a question that can be
 * asked case by case. A system administrator sets the rules.
 *
 * APPROVER is deliberately absent: an approver reads the cases they decided
 * on, which `isApproverOf` answers, and not the ones their colleague in the
 * other division decided on.
 */
export const READ_ALL_ROLES: readonly RoleKey[] = ['SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS']

/**
 * Roles that act on somebody else's booking.
 *
 * Only the desk. Sales Admin confirms a delivery for a salesperson who is with
 * a customer and cannot stop — that is the recorded reason the concession
 * exists, and it does not extend to Finance or to a system administrator, who
 * have no business ending somebody's demo.
 */
export const ACT_FOR_OTHERS_ROLES: readonly RoleKey[] = ['SALES_ADMIN']

/** Just enough of an actor to decide. Matches `CurrentUser`. */
export interface Actor {
  readonly id: string
  readonly roles: readonly RoleKey[]
  /** The group mailboxes they act for. See `common/identity.ts`. */
  readonly groups?: readonly { readonly id: string }[] | undefined
}

/**
 * Just enough of a case or a request to decide.
 *
 * Both owners are named because both are real. `requestorUserId` is the person
 * it is *for* — who holds the instrument, who the reminders chase, whose
 * statutory alert it is. `raisedByUserId` is whoever typed it, which is the
 * same person most of the time and is Sales Admin when it is not.
 */
export interface Subject {
  readonly requestorUserId: string
  readonly raisedByUserId?: string | null
  /** Approvers with a task on this request, or on the request behind this case. */
  readonly approverUserIds?: readonly string[]
  /**
   * Everybody else with a booking on this case.
   *
   * A case is one instrument's journey and more than one person can have put
   * it somewhere: a unit released in the field is bookable from where it
   * stands, and that booking joins the case it is already on rather than
   * opening a second one, because the statutory clock does not restart.
   *
   * The case's requestor stays whoever it was. So the person who raised the
   * new movement - whose customer is expecting it, who confirms its delivery
   * and records its installation - was neither of the two names on the case,
   * and was told "this instrument is out on another requestor's case" about
   * their own leg. Whoever has a booking on it is a party to it.
   */
  readonly alsoOwnerUserIds?: readonly string[]
}

/** The refusal for acting on somebody else's case. 403, with a code that says which. */
export class OwnershipError extends DomainError {
  constructor(code: 'NOT_YOUR_CASE' | 'NOT_YOUR_REQUEST', message: string) {
    super(code, message, {})
    this.name = 'OwnershipError'
  }
}

const holdsAny = (actor: Actor, roles: readonly RoleKey[]): boolean => roles.some((role) => actor.roles.includes(role))

/** The person it is for, the person who raised it, or anyone else with a booking on it. */
export function isOwner(actor: Actor, subject: Subject): boolean {
  return (
    actor.id === subject.requestorUserId ||
    actor.id === subject.raisedByUserId ||
    (subject.alsoOwnerUserIds ?? []).includes(actor.id)
  )
}

/** Holds, or held, an approval task on it. */
export function isApproverOf(actor: Actor, subject: Subject): boolean {
  return (subject.approverUserIds ?? []).includes(actor.id)
}

export function mayRead(actor: Actor, subject: Subject): boolean {
  return isOwner(actor, subject) || isApproverOf(actor, subject) || holdsAny(actor, READ_ALL_ROLES)
}

export function mayAct(actor: Actor, subject: Subject): boolean {
  return isOwner(actor, subject) || holdsAny(actor, ACT_FOR_OTHERS_ROLES)
}

/**
 * @throws NotFoundError — a thing that is not yours is not there.
 */
export function assertMayRead(actor: Actor, subject: Subject, what: string): void {
  if (!mayRead(actor, subject)) throw new NotFoundError(what)
}

/**
 * @throws OwnershipError — 403, naming what was being attempted.
 *
 * The sentence is written for the person who pressed the button, like every
 * other refusal in the system: it says who *can* do it, so the next move is
 * obvious rather than a support ticket.
 */
/**
 * Whether this actor is the desk.
 *
 * The line a requestor may not cross. Recording what happened to an instrument
 * in their care is theirs — it arrived, it is installed, the carrier has taken
 * it away. **Starting a movement is not.** Sales Admin is the central
 * controller: every movement is initiated and managed there, so that one desk
 * knows where every instrument is and what is on the road.
 *
 * SYS_ADMIN is included because an administrator unpicking something at two in
 * the morning is not a person the rule is aimed at, and the clock's own actor
 * carries SALES_ADMIN for the returns it raises against the statutory wall.
 */
export function isTheDesk(actor: Actor): boolean {
  return holdsAny(actor, ['SALES_ADMIN', 'SYS_ADMIN'])
}

/**
 * Refuses anyone but the desk.
 *
 * Separate from `assertMayAct`, which lets an owner act on their own case.
 * Owning the instrument is exactly the wrong qualification here: the holder is
 * the one person who cannot see what else is moving.
 */
export function assertIsTheDesk(actor: Actor, doing: string): void {
  if (isTheDesk(actor)) return
  throw new OwnershipError('NOT_YOUR_CASE', `Only Sales Admin can ${doing}. Tell them the instrument is ready and they will.`)
}

export function assertMayAct(actor: Actor, subject: Subject, kind: 'case' | 'request', doing: string): void {
  if (mayAct(actor, subject)) return

  throw new OwnershipError(
    kind === 'case' ? 'NOT_YOUR_CASE' : 'NOT_YOUR_REQUEST',
    kind === 'case'
      ? `This instrument is out on another requestor’s case, so only they or Sales Admin can ${doing}.`
      : `Only the requestor or Sales Admin can ${doing}.`,
  )
}

/** A step that has reached this person: they are one of the people it asks. */
function askedOf(actor: Actor): object {
  const ids = [actor.id, ...(actor.groups ?? []).map((group) => group.id)]
  return { activatedAt: { not: null }, candidates: { some: { userId: { in: ids } } } }
}

/**
 * The `where` clause that scopes a list to what this actor may read.
 *
 * `undefined` means no filter is needed, which keeps the common case — the
 * desk, reading everything — from paying for an `OR` the database would have
 * to evaluate per row.
 */
export function readableCasesWhere(actor: Actor): { OR: object[] } | undefined {
  if (holdsAny(actor, READ_ALL_ROLES)) return undefined
  return {
    OR: [
      { requestorUserId: actor.id },
      { requests: { some: { raisedByUserId: actor.id } } },
      { requests: { some: { approvalTasks: { some: askedOf(actor) } } } },
    ],
  }
}

/** The same, for the request list. */
export function readableRequestsWhere(actor: Actor): { OR: object[] } | undefined {
  if (holdsAny(actor, READ_ALL_ROLES)) return undefined
  return {
    OR: [{ requestorUserId: actor.id }, { raisedByUserId: actor.id }, { approvalTasks: { some: askedOf(actor) } }],
  }
}
