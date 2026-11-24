/**
 * Where the days go.
 *
 * The system records eighteen timestamps across a case and could not answer the
 * one question the business actually has: what is slow? "Booking to install" is
 * the number worth optimising — it is the stretch where an instrument earns
 * nothing and a customer waits — and it is made of five or six handovers, each
 * of which somebody owns.
 *
 * So this cuts a case into stages, measures each one, and says who was holding
 * it. Two deliberate choices:
 *
 *  - **Who, not what.** A stage nobody owns cannot be fixed. Every interval is
 *    attributed to Sales Admin, the approver, the requestor or the 3PL, and the
 *    attribution follows responsibility rather than convenience: an instrument
 *    delivered and not installed is Sales Admin's to chase, because the
 *    requestor has by then moved on and somebody has to.
 *  - **Nothing is invented.** Where a stamp is missing the interval is absent,
 *    not zero. A median over "cases that actually reached this stage" is a
 *    number somebody can act on; a median that quietly counts unreached stages
 *    as instant is a number that hides the problem.
 *
 * Pure (C-1): facts in, durations out. No clock of its own beyond the `now` it
 * is handed, so the same case always measures the same.
 */

const DAY_MS = 86_400_000

/** Who was holding the instrument, or the paperwork, during a stage. */
export type Owner = 'REQUESTOR' | 'REVIEWER' | 'SALES_ADMIN' | 'APPROVER' | 'THIRD_PARTY'

/**
 * The stages, in the order they happen.
 *
 * Named for what somebody was waiting for, not for the status the row was in:
 * "waiting on review" is a thing a person recognises, PENDING_APPROVAL is not.
 */
export type StageKey =
  | 'TO_CROSS_CHECK'
  | 'TO_REVIEW'
  | 'TO_DECISION'
  | 'TO_DOCKET'
  | 'TO_PICKUP'
  | 'IN_TRANSIT'
  | 'TO_INSTALL'
  | 'IN_DEMO'
  | 'TO_RETURN_RAISED'
  | 'TO_RETURN_PICKUP'
  | 'RETURN_TRANSIT'
  | 'TO_CLOSE'

export const STAGES: readonly { key: StageKey; label: string; owner: Owner }[] = [
  // Only a request routed by the approval matrix has one; the others go
  // straight from booked to the desk, and a stage they never had is left out
  // rather than counted as instant.
  { key: 'TO_CROSS_CHECK', label: 'Booked → cross-checked', owner: 'REVIEWER' },
  { key: 'TO_REVIEW', label: 'Booked → reviewed', owner: 'SALES_ADMIN' },
  { key: 'TO_DECISION', label: 'Reviewed → decided', owner: 'APPROVER' },
  { key: 'TO_DOCKET', label: 'Approved → docket sent', owner: 'SALES_ADMIN' },
  { key: 'TO_PICKUP', label: 'Docket sent → dispatched', owner: 'THIRD_PARTY' },
  { key: 'IN_TRANSIT', label: 'Dispatched → delivered', owner: 'THIRD_PARTY' },
  // Owned by Sales Admin on purpose: before the instrument works, the urgency
  // is theirs. The requestor has a customer in front of them.
  { key: 'TO_INSTALL', label: 'Delivered → installed', owner: 'SALES_ADMIN' },
  { key: 'IN_DEMO', label: 'Installed → demo finished', owner: 'REQUESTOR' },
  { key: 'TO_RETURN_RAISED', label: 'Demo finished → return raised', owner: 'REQUESTOR' },
  { key: 'TO_RETURN_PICKUP', label: 'Return raised → collected', owner: 'SALES_ADMIN' },
  { key: 'RETURN_TRANSIT', label: 'Collected → received at Chennai', owner: 'THIRD_PARTY' },
  { key: 'TO_CLOSE', label: 'Received → case closed', owner: 'SALES_ADMIN' },
]

/**
 * One case's timestamps, whichever of them exist.
 *
 * Flat and all-optional because that is what the database holds: a case in the
 * middle of its life has most of these empty, and the shape must not pretend
 * otherwise.
 */
export interface CaseTimeline {
  readonly caseId: string
  readonly caseRef: string
  readonly instrument: string
  readonly requestor: string
  readonly currentStatus: string
  readonly submittedAt?: Date | null
  /**
   * When the FAS reviewer passed it on. Absent for a request routed by the
   * category table, which has no cross-check — and so no such stage.
   */
  readonly crossCheckedAt?: Date | null
  /** When it reached the desk: after the cross-check where there was one, when it was sent where not. */
  readonly deskReachedAt?: Date | null
  /** When the review passed — the approval task's own creation. */
  readonly routedAt?: Date | null
  readonly decidedAt?: Date | null
  readonly docketSentAt?: Date | null
  readonly dispatchedAt?: Date | null
  readonly deliveredAt?: Date | null
  readonly installedAt?: Date | null
  readonly releasedAt?: Date | null
  readonly returnRaisedAt?: Date | null
  readonly returnDispatchedAt?: Date | null
  readonly grnAt?: Date | null
  readonly closedAt?: Date | null
}

export interface StageSpan {
  readonly key: StageKey
  readonly label: string
  readonly owner: Owner
  readonly days: number
  /**
   * True when the two stamps are the wrong way round.
   *
   * Recorded dates are editable and backdated on purpose — a dispatch entered
   * on Monday for a truck that left on Friday — so a delivery can genuinely
   * predate the dispatch somebody typed. The span is clamped to zero and
   * flagged, because a negative duration is a data question, not a fast stage.
   */
  readonly outOfOrder: boolean
}

/** The pairs each stage measures between. */
const BOUNDS: Record<StageKey, readonly [keyof CaseTimeline, keyof CaseTimeline]> = {
  TO_CROSS_CHECK: ['submittedAt', 'crossCheckedAt'],
  TO_REVIEW: ['deskReachedAt', 'routedAt'],
  TO_DECISION: ['routedAt', 'decidedAt'],
  TO_DOCKET: ['decidedAt', 'docketSentAt'],
  TO_PICKUP: ['docketSentAt', 'dispatchedAt'],
  IN_TRANSIT: ['dispatchedAt', 'deliveredAt'],
  TO_INSTALL: ['deliveredAt', 'installedAt'],
  IN_DEMO: ['installedAt', 'releasedAt'],
  TO_RETURN_RAISED: ['releasedAt', 'returnRaisedAt'],
  TO_RETURN_PICKUP: ['returnRaisedAt', 'returnDispatchedAt'],
  RETURN_TRANSIT: ['returnDispatchedAt', 'grnAt'],
  TO_CLOSE: ['grnAt', 'closedAt'],
}

function at(timeline: CaseTimeline, key: keyof CaseTimeline): Date | null {
  // A case with no cross-check reached the desk the moment it was booked.
  const value = key === 'deskReachedAt' ? (timeline.deskReachedAt ?? timeline.submittedAt) : timeline[key]
  return value instanceof Date ? value : null
}

/** Every stage this case actually completed, in order. */
/** Whether this case had the stage at all: only a cross-checked one has a cross-check. */
function had(stage: StageKey, timeline: CaseTimeline): boolean {
  return stage !== 'TO_CROSS_CHECK' || timeline.crossCheckedAt !== undefined
}

export function stageSpans(timeline: CaseTimeline): readonly StageSpan[] {
  const out: StageSpan[] = []
  for (const stage of STAGES) {
    if (!had(stage.key, timeline)) continue
    const [fromKey, toKey] = BOUNDS[stage.key]
    const from = at(timeline, fromKey)
    const to = at(timeline, toKey)
    if (!from || !to) continue
    const raw = to.getTime() - from.getTime()
    out.push({
      key: stage.key,
      label: stage.label,
      owner: stage.owner,
      days: Math.max(0, raw) / DAY_MS,
      outOfOrder: raw < 0,
    })
  }
  return out
}

/**
 * What a case is waiting on right now, and for how long.
 *
 * The first stage whose start has happened and whose end has not. Null when the
 * case has finished or has not started — neither is stuck.
 */
export function stuckAt(timeline: CaseTimeline, now: Date): { key: StageKey; label: string; owner: Owner; days: number } | null {
  if (timeline.closedAt) return null
  for (const stage of STAGES) {
    if (!had(stage.key, timeline)) continue
    const [fromKey, toKey] = BOUNDS[stage.key]
    const from = at(timeline, fromKey)
    const to = at(timeline, toKey)
    if (from && !to) {
      return {
        key: stage.key,
        label: stage.label,
        owner: stage.owner,
        days: Math.max(0, now.getTime() - from.getTime()) / DAY_MS,
      }
    }
  }
  return null
}

/**
 * The headline intervals, measured end to end rather than by summing stages.
 *
 * Summing would drop any case that skipped a stage — a plug-and-play unit with
 * no installation, a demo that ended without a release — and those are exactly
 * the cases worth counting.
 */
export const HEADLINES = [
  { key: 'BOOKING_TO_INSTALL', label: 'Booked → working at the customer', from: 'submittedAt', to: 'installedAt' },
  { key: 'BOOKING_TO_DEMO_DONE', label: 'Booked → demo finished', from: 'submittedAt', to: 'releasedAt' },
  { key: 'INSTALL_TO_DEMO_DONE', label: 'Working → demo finished', from: 'installedAt', to: 'releasedAt' },
  { key: 'REVIEW_DECISION', label: 'Waiting on the review', from: 'submittedAt', to: 'routedAt' },
  { key: 'APPROVE_DECISION', label: 'Waiting on the approver', from: 'routedAt', to: 'decidedAt' },
  { key: 'APPROVED_TO_DOCKET', label: 'Approved → docket sent', from: 'decidedAt', to: 'docketSentAt' },
] as const satisfies readonly { key: string; label: string; from: keyof CaseTimeline; to: keyof CaseTimeline }[]

export type HeadlineKey = (typeof HEADLINES)[number]['key']

export interface Spread {
  /** How many cases this is measured over. Small n is worth showing. */
  readonly n: number
  readonly p50: number | null
  readonly p90: number | null
  readonly worst: number | null
}

/**
 * The middle and the tail.
 *
 * A median alone flatters: half the cases are worse than it by definition, and
 * the ones that hurt are in the tail. p90 is what somebody promises a customer
 * against.
 */
export function spread(values: readonly number[]): Spread {
  if (!values.length) return { n: 0, p50: null, p90: null, worst: null }
  const sorted = [...values].sort((a, b) => a - b)
  return {
    n: sorted.length,
    p50: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    worst: sorted[sorted.length - 1]!,
  }
}

/** Nearest-rank on a pre-sorted list. No interpolation: these are days. */
function percentile(sorted: readonly number[], fraction: number): number {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]!
}

/** One headline interval across every case that completed it. */
export function headline(
  timelines: readonly CaseTimeline[],
  from: keyof CaseTimeline,
  to: keyof CaseTimeline,
): Spread {
  const days: number[] = []
  for (const timeline of timelines) {
    const start = at(timeline, from)
    const end = at(timeline, to)
    if (!start || !end) continue
    days.push(Math.max(0, end.getTime() - start.getTime()) / DAY_MS)
  }
  return spread(days)
}

// ---------------------------------------------------------------------------
// Item utilization: what an instrument did with its year.
// ---------------------------------------------------------------------------

/** One leg of one instrument's life, as utilization needs it. */
export interface UtilizationLeg {
  readonly direction: 'FORWARD' | 'RETURN'
  readonly dispatchedAt: Date | null
  readonly deliveredAt: Date | null
  readonly installedAt: Date | null
  readonly deInstalledAt: Date | null
  readonly releasedAt: Date | null
  readonly grnRecordedAt: Date | null
}

export interface Utilization {
  /** The window measured: first movement to now, in days. */
  readonly observedDays: number
  /** Days installed and working at a customer. The only days that earn. */
  readonly inUseDays: number
  /** Days with a courier, either direction. Cost with no demo attached. */
  readonly onRoadDays: number
  /**
   * Everything else: on the shelf, or standing at a customer either waiting to
   * be installed or waiting to be collected. The number worth attacking.
   */
  readonly idleDays: number
  /** inUse ÷ observed, as a fraction. Null when it has never moved. */
  readonly utilisation: number | null
}

/** A half-open span of time, in epoch milliseconds. */
interface Span {
  from: number
  to: number
}

/** Overlapping spans collapsed into one each. */
function union(spans: readonly Span[]): Span[] {
  const sorted = spans.filter((s) => s.to > s.from).sort((a, b) => a.from - b.from)
  const out: Span[] = []
  for (const span of sorted) {
    const last = out[out.length - 1]
    if (last && span.from <= last.to) {
      last.to = Math.max(last.to, span.to)
    } else {
      out.push({ ...span })
    }
  }
  return out
}

/** What is left of `spans` once `minus` is taken out of it. */
function subtract(spans: readonly Span[], minus: readonly Span[]): Span[] {
  let out = spans.map((s) => ({ ...s }))
  for (const cut of minus) {
    const next: Span[] = []
    for (const span of out) {
      if (cut.to <= span.from || cut.from >= span.to) {
        next.push(span)
        continue
      }
      if (cut.from > span.from) next.push({ from: span.from, to: cut.from })
      if (cut.to < span.to) next.push({ from: cut.to, to: span.to })
    }
    out = next
  }
  return out
}

function total(spans: readonly Span[]): number {
  return spans.reduce((sum, s) => sum + Math.max(0, s.to - s.from), 0)
}

function clip(spans: readonly Span[], window: Span): Span[] {
  return spans
    .map((s) => ({ from: Math.max(s.from, window.from), to: Math.min(s.to, window.to) }))
    .filter((s) => s.to > s.from)
}

/**
 * What one instrument did with the time it has been in the fleet.
 *
 * Deliberately three buckets rather than a status history: "in use", "on the
 * road" and "idle" are the three things a fleet owner can act on — buy more,
 * ship smarter, or chase harder — and a finer breakdown would not change which
 * of those three anybody does.
 *
 * Computed as intervals rather than as sums, because the sums lie. A leg
 * dispatched and never marked delivered would otherwise count as a courier
 * journey lasting until today, at the same time as the same instrument counted
 * as installed and working — and both buckets would report two hundred days
 * inside a two-hundred-day window. Where the two genuinely overlap, being
 * installed at a customer wins: it is the more specific claim, and it is the one
 * a person would make.
 *
 * A unit that has never moved is fully idle and says so: those are the ones
 * worth finding, and leaving them out of the measurement is how they stay
 * invisible.
 */
export function itemUtilization(legs: readonly UtilizationLeg[], now: Date): Utilization {
  const firstMove = legs
    .map((l) => l.dispatchedAt)
    .filter((d): d is Date => !!d)
    .sort((a, b) => a.getTime() - b.getTime())[0]

  if (!firstMove) {
    return { observedDays: 0, inUseDays: 0, onRoadDays: 0, idleDays: 0, utilisation: null }
  }

  const window: Span = { from: firstMove.getTime(), to: now.getTime() }

  const inUseSpans: Span[] = []
  const onRoadSpans: Span[] = []

  for (const leg of legs) {
    /**
     * Installed until the demo ended.
     *
     * Whichever end was recorded first: an instrument unplugged on the 20th was
     * not in use until somebody got round to declaring the demo over on the 4th
     * of the following month.
     */
    if (leg.installedAt) {
      const ends = [leg.deInstalledAt, leg.releasedAt, leg.grnRecordedAt].filter((d): d is Date => !!d)
      const end = ends.length ? ends.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b)) : now
      inUseSpans.push({ from: leg.installedAt.getTime(), to: end.getTime() })
    }

    /**
     * With a courier, until it arrived.
     *
     * The fallbacks matter: a forward leg with no delivery recorded is capped by
     * its own installation where there is one, because an instrument that got
     * installed had plainly arrived. Only a leg with neither runs to now, which
     * is the honest reading of "dispatched, and nobody has said it landed".
     */
    if (leg.dispatchedAt) {
      const landed =
        leg.direction === 'RETURN'
          ? (leg.grnRecordedAt ?? now)
          : (leg.deliveredAt ?? leg.installedAt ?? now)
      onRoadSpans.push({ from: leg.dispatchedAt.getTime(), to: landed.getTime() })
    }
  }

  const inUse = clip(union(inUseSpans), window)
  // In use wins the overlap: a unit at a customer is not also in a van.
  const onRoad = clip(subtract(union(onRoadSpans), inUse), window)

  const observedDays = (window.to - window.from) / DAY_MS
  const inUseDays = total(inUse) / DAY_MS
  const onRoadDays = total(onRoad) / DAY_MS

  return {
    observedDays,
    inUseDays,
    onRoadDays,
    idleDays: Math.max(0, observedDays - inUseDays - onRoadDays),
    utilisation: observedDays > 0 ? inUseDays / observedDays : null,
  }
}
