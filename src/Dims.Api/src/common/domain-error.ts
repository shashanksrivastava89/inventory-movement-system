import { HttpException, HttpStatus } from '@nestjs/common'
import { statusFor, type DomainCode } from '../domain/codes'

/**
 * A rule the business would recognise, refused.
 *
 * Blueprint section 7 is explicit that the loser of a reservation race must
 * get a domain error naming the holder, never a 500. The same applies to every
 * other guard: a refusal is information the user can act on, so it carries a
 * stable code, a sentence written for a person, and whatever detail makes the
 * next action obvious.
 */
export class DomainError extends HttpException {
  constructor(
    /**
     * One of the names in `domain/codes.ts`, which is a closed list.
     *
     * A typo used to compile and produce a code no client could match on.
     * Seventy-nine of these were typed out by hand at ninety-nine sites.
     */
    readonly code: DomainCode,
    message: string,
    readonly detail: Record<string, unknown> = {},
    /** Defaulted from the registry, where each exception to Conflict is named. */
    status: HttpStatus = statusFor(code),
  ) {
    super({ code, message, detail }, status)
    this.name = 'DomainError'
  }
}

/** A guard on a state transition said no. */
export class TransitionRefusedError extends DomainError {
  constructor(message: string, detail: Record<string, unknown> = {}) {
    super('TRANSITION_REFUSED', message, detail)
  }
}

/** The caller is authenticated but not entitled to this action. */
export class NotEntitledError extends DomainError {
  constructor(message: string, detail: Record<string, unknown> = {}) {
    super('NOT_ENTITLED', message, detail)
  }
}

export class NotFoundError extends DomainError {
  constructor(what: string, detail: Record<string, unknown> = {}) {
    super('NOT_FOUND', `${what} could not be found.`, detail)
  }
}
