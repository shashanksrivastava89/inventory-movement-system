/**
 * The three clocks (blueprint C-12, R-LEG-3, R-LEG-5).
 *
 *   Leg clock      — the category TAT, per hop. Basis is dispatch for most
 *                    categories and installation for those whose SOP counts
 *                    from installation.
 *   Case clock     — 180 days, GST. Spans every leg, never resets between
 *                    them, and is computed only from the case's first dispatch
 *                    and its GRN. No leg operation may write to it.
 *   Compliance clock — days since installation, where the category requires it.
 *
 * Raising an onward leg starts a new leg clock and leaves the case clock
 * untouched. That is the single easiest thing in this system to get wrong and
 * it has statutory consequence, which is why it lives here behind tests rather
 * than being computed in a query.
 */

export const STATUTORY_LIMIT_DAYS = 180
export const CASE_AMBER_DAYS = 150
export const CASE_RED_DAYS = 160

export const DAY_MS = 86_400_000
const MS_PER_DAY = DAY_MS

/**
 * Midnight UTC of the day a moment falls in.
 *
 * The key that makes a daily thing daily. `alertOnStatutoryLimit` built the
 * same value from `toISOString().slice(0, 10)` and `new Date(...)`, which is
 * the same answer by a different road — and two roads to one fact is how a
 * reminder comes to fire twice on the day the two disagree.
 */
export function utcDayStart(at: Date): number {
  return Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
}

/** Whole days between two instants, floored, never negative. */
export function daysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / MS_PER_DAY))
}

export function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * MS_PER_DAY)
}

export interface CaseClockInput {
  readonly firstDispatchedAt: Date | null
  readonly grnAt: Date | null
  readonly statutoryLimitDays?: number
}

export interface CaseClock {
  /** Days elapsed. Zero before the first dispatch — the clock has not started. */
  readonly elapsedDays: number
  readonly limitDays: number
  readonly remainingDays: number
  readonly started: boolean
  readonly stopped: boolean
  readonly breached: boolean
  readonly dueDate: Date | null
}

/**
 * The statutory clock. Reads only firstDispatchedAt and grnAt: legs in between
 * are irrelevant to it, and a case that has come back has stopped counting.
 */
export function caseClock(input: CaseClockInput, now: Date): CaseClock {
  const limitDays = input.statutoryLimitDays ?? STATUTORY_LIMIT_DAYS

  if (!input.firstDispatchedAt) {
    return {
      elapsedDays: 0,
      limitDays,
      remainingDays: limitDays,
      started: false,
      stopped: false,
      breached: false,
      dueDate: null,
    }
  }

  const end = input.grnAt ?? now
  const elapsedDays = daysBetween(input.firstDispatchedAt, end)
  return {
    elapsedDays,
    limitDays,
    remainingDays: limitDays - elapsedDays,
    started: true,
    stopped: input.grnAt !== null,
    breached: elapsedDays > limitDays,
    dueDate: addDays(input.firstDispatchedAt, limitDays),
  }
}

export type ClockTone = 'OK' | 'AMBER' | 'RED'

export function caseTone(elapsedDays: number): ClockTone {
  if (elapsedDays >= CASE_RED_DAYS) return 'RED'
  if (elapsedDays >= CASE_AMBER_DAYS) return 'AMBER'
  return 'OK'
}

export type LegAgeingBasis = 'DISPATCH' | 'INSTALLATION'

export interface LegClockInput {
  readonly dispatchedAt: Date | null
  readonly installedAt: Date | null
  readonly grnRecordedAt: Date | null
  readonly deliveredAt: Date | null
  /**
   * When the holder said the demo was over. This stops the demo clock even
   * though the instrument has not moved: the days between "we are finished
   * with it" and the courier arriving are somebody else's problem to fix, and
   * counting them as demo days both flatters the holder and hides the delay.
   */
  readonly releasedAt: Date | null
  readonly maxDurationDays: number | null
  readonly ageingBasis: LegAgeingBasis
}

export interface LegClock {
  readonly elapsedDays: number
  /** Null where the category sets no leg deadline, such as Regulatory. */
  readonly maxDurationDays: number | null
  readonly remainingDays: number | null
  readonly started: boolean
  readonly overdue: boolean
  readonly dueDate: Date | null
  /**
   * Which date it is actually counting from.
   *
   * Usually the category's own basis. 'DELIVERY' means the category counts from
   * installation and nothing was installed, so delivery is standing in — which
   * a screen has to be able to say out loud.
   */
  readonly basisUsed: 'DISPATCH' | 'INSTALLATION' | 'DELIVERY' | null
}

/**
 * The category clock for one hop. A category whose basis is installation does
 * not start counting on dispatch — the SOP counts from the day the instrument
 * was installed, and the difference between the two is exactly what the old
 * spreadsheet could not show.
 */
export function legClock(input: LegClockInput, now: Date): LegClock {
  /**
   * Installation where there is one, delivery where there is not.
   *
   * A category counting from installation had a clock that never started for
   * any instrument nobody installed — and plug-and-play instruments are never
   * installed. That is precisely the unit that sits at a customer for four
   * months against no number at all. "In some instruments there is plug and
   * play… in that case we have to consider from the delivered date" (54:37).
   *
   * The substitution is reported rather than hidden, so a screen can say which
   * date the number in front of somebody is counting from.
   */
  const [start, basisUsed]: [Date | null, LegClock['basisUsed']] =
    input.ageingBasis === 'INSTALLATION'
      ? input.installedAt
        ? [input.installedAt, 'INSTALLATION']
        : [input.deliveredAt, input.deliveredAt ? 'DELIVERY' : 'INSTALLATION']
      : [input.dispatchedAt, 'DISPATCH']

  if (!start) {
    return {
      elapsedDays: 0,
      maxDurationDays: input.maxDurationDays,
      remainingDays: input.maxDurationDays,
      started: false,
      overdue: false,
      dueDate: null,
      basisUsed: null,
    }
  }

  /**
   * The demo ends when the holder says it ends, not when the instrument gets
   * home. GRN still stops it for anything released without being declared
   * finished — a unit superseded by an onward move, say.
   */
  const end = input.grnRecordedAt ?? input.releasedAt ?? now
  const elapsedDays = daysBetween(start, end)
  const dueDate = input.maxDurationDays === null ? null : addDays(start, input.maxDurationDays)

  return {
    elapsedDays,
    maxDurationDays: input.maxDurationDays,
    remainingDays: input.maxDurationDays === null ? null : input.maxDurationDays - elapsedDays,
    started: true,
    overdue: input.maxDurationDays !== null && elapsedDays > input.maxDurationDays,
    dueDate,
    basisUsed,
  }
}

export function legTone(elapsedDays: number, maxDurationDays: number | null): ClockTone {
  if (maxDurationDays === null || maxDurationDays === 0) return 'OK'
  if (elapsedDays > maxDurationDays) return 'RED'
  if (elapsedDays > maxDurationDays * 0.85) return 'AMBER'
  return 'OK'
}

/**
 * Days since installation, for categories whose SOP counts compliance from
 * installation rather than from dispatch. Shown alongside the leg clock, never
 * instead of it.
 */
export function complianceClock(installedAt: Date | null, endedAt: Date | null, now: Date): number | null {
  if (!installedAt) return null
  return daysBetween(installedAt, endedAt ?? now)
}
