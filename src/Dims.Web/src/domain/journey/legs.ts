/**
 * Which leg of a case is the one that answers.
 *
 * A case is a chain of movements and most questions are about exactly one of
 * them — but not always the last. A leg that another leg has taken over, or
 * one that was cancelled, still sits at the end of the list and still has a
 * status, and reading it is how a case with a cancelled leg vanished off the
 * desk: Today looked at the newest leg, found CANCELLED, and filed the case
 * under nothing at all.
 */

import type { CaseLegRow } from '../../api/client'
import { isShut, isSuperseded } from './status'

/**
 * A leg that is over and whose story another leg carries: superseded by an
 * onward move or a return, cancelled, or refused.
 *
 * Defined from the phase map rather than as its own list. It *was* its own
 * list — the fourteenth of them — and being the fourteenth is how it came to
 * be the only one that remembered REJECTED.
 */
export const isFinishedWith = (status: string): boolean => isSuperseded(status) || isShut(status)

/** The leg that still says where the instrument is: the newest not over, else the newest. */
export function liveLeg<T extends CaseLegRow>(legs: readonly T[]): T | undefined {
  return [...legs].reverse().find((leg) => !isFinishedWith(leg.status)) ?? legs[legs.length - 1]
}

// ---- the legs a case's screens ask about ------------------------------------

/**
 * Generic over the leg, so a detail in gives a detail out.
 *
 * A case list carries `CaseLegRow` and a case page carries `CaseLegDetail`;
 * both answer "which leg" the same way, and a page that has the wide one
 * should not be handed back the narrow one.
 */
export interface CaseLegs<T extends CaseLegRow = CaseLegRow> {
  /** The leg that says where the instrument is now. */
  readonly live: T | undefined
  /** The trip out — kept even after a return has superseded it, for its dates. */
  readonly forward: T | undefined
  /** The trip home, once one exists. */
  readonly back: T | undefined
}

/**
 * The three legs a screen asks for by name.
 *
 * `forward` prefers a trip out that is still standing and falls back to the
 * newest one there is, because a return supersedes the forward leg and the
 * forward leg is still where the installation date lives.
 */
export function legsOf<T extends CaseLegRow>(
  one: { readonly legs: readonly T[] } | null | undefined,
): CaseLegs<T> {
  if (!one) return { live: undefined, forward: undefined, back: undefined }
  const newest = [...one.legs].reverse()
  const standing = (leg: T) => !isFinishedWith(leg.status)
  return {
    live: liveLeg(one.legs),
    forward:
      newest.find((leg) => leg.direction === 'FORWARD' && standing(leg)) ??
      newest.find((leg) => leg.direction === 'FORWARD'),
    back: newest.find((leg) => leg.direction === 'RETURN' && standing(leg)),
  }
}

