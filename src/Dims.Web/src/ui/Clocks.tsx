/**
 * Three clocks, always together, always labelled.
 *
 * The promise -- the date the requester gave the customer -- the purpose's
 * allowance, and the 180-day GST limit start at different moments and mean
 * different things, and a single bar showing one of them was read as another.
 * So nothing in this app shows one clock: the set is the component (27-Sep-2026,
 * Jorja: "show three time bars -- Promise, Purpose and GST limit -- on the
 * Chase board, and the same in Cases").
 *
 * The promise and the allowance both count from the demo's start -- the
 * installation, or the delivery of a plug-and-play unit -- because that is
 * what both measure; days in a truck are not demo days. The GST clock starts
 * when the instrument leaves Chennai and never resets, so it is always the
 * oldest of the three. Where a screen has no promise to draw (a unit on the
 * Instruments list), it draws the two it has.
 */

import type { CaseClock, CaseSummary, CaseLegRow } from '../api/client'
import { elapsedDays } from '../domain/journey/time'

export interface ClockValue {
  readonly used: number | null
  readonly limit: number | null
  /** What to say when it has not started. */
  readonly label?: string | undefined
}

export function Clocks({
  promise,
  demo,
  statutory,
  compact = false,
}: {
  promise?: ClockValue | undefined
  demo: ClockValue
  statutory: ClockValue
  compact?: boolean | undefined
}) {
  return (
    <span className={compact ? 'clocks sm' : 'clocks'}>
      {promise ? <Clock name="promise" value={promise} empty="no date given" /> : null}
      <Clock name="purpose" value={demo} empty="not installed" />
      <Clock name="GST limit" value={statutory} empty="not dispatched" />
    </span>
  )
}

function Clock({ name, value, empty }: { name: string; value: ClockValue; empty: string }) {
  const { used, limit } = value
  if (used === null || limit === null || limit <= 0) {
    return (
      <span className="clock">
        <span className="k">{name}</span>
        <span className="c">{value.label ?? empty}</span>
      </span>
    )
  }
  const share = Math.min(1, used / limit)
  const tone = used > limit ? 'over' : share > 0.85 ? 'warn' : share > 0.6 ? 'amber' : ''
  return (
    <span className="clock">
      <span className="k">{name}</span>
      <span className="b">
        <i className={tone} style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      <span className="c">
        {used > limit ? `${used - limit} days over` : `day ${used} of ${limit}`}
      </span>
    </span>
  )
}

/** Whole days from one moment to another; null when either is missing. */
export const daysBetween = elapsedDays

/**
 * The promise as a bar: from the day the demo started to the day the
 * requester said it would be back, and how far along that is.
 *
 * The date is the booking's own (`plannedReturnDate`), which goes null once
 * more time is granted -- the allowance binds then. Before the demo has
 * started the bar counts from the dispatch, so a box that left Chennai against
 * a date is already measured against it.
 */
export function promiseClock(
  planned: string | null | undefined,
  start: string | null | undefined,
  end: string | null | undefined,
  finished: boolean,
): ClockValue {
  if (finished) return { used: null, limit: null, label: 'finished' }
  if (!planned) return { used: null, limit: null, label: 'no date given' }
  if (!start) return { used: null, limit: null, label: 'not started' }
  const limit = daysBetween(start, planned)
  if (limit === null || limit <= 0) return { used: null, limit: null, label: 'date passed' }
  return { used: daysBetween(start, end), limit }
}

/**
 * The one place API clocks become the three bars.
 *
 * `CaseSummary` carries the statutory clock but no leg clock, so the demo side
 * is derived: from the installation where there is one, and from delivery for a
 * plug-and-play instrument, which is never installed and would otherwise show a
 * clock that never starts.
 */
export function clocksOf(
  one: Pick<CaseSummary, 'caseClock' | 'requiresInstallation' | 'plannedReturnDate'>,
  leg: CaseLegRow | undefined,
  allowanceDays: number | null,
  now: Date = new Date(),
): { promise: ClockValue; demo: ClockValue; statutory: ClockValue } {
  const from = leg?.installedAt ?? (one.requiresInstallation === false ? leg?.deliveredAt : null) ?? null
  const stopped = leg?.grnRecordedAt ?? leg?.releasedAt ?? null
  const clock: CaseClock = one.caseClock
  /*
   * A return leg was never installed, so the demo clock had nothing to count
   * from and the desk read "DEMO / not installed" over a box on its way home
   * from a demo that had plainly happened. The demo is not un-started on that
   * leg -- it is over, which is why the leg exists.
   */
  const done = leg?.direction === 'RETURN'
  const end = stopped ?? now.toISOString()
  return {
    promise: promiseClock(one.plannedReturnDate, from ?? leg?.dispatchedAt ?? null, end, done),
    demo: done
      ? { used: null, limit: null, label: 'finished' }
      : { used: daysBetween(from, end), limit: allowanceDays },
    statutory: {
      used: clock.started ? clock.elapsedDays : null,
      limit: clock.started ? clock.limitDays : null,
      ...(clock.stopped ? { label: 'back at Chennai' } : {}),
    },
  }
}
