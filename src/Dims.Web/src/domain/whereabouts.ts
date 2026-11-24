/**
 * Where everything is, collapsed into the few facts the map and the list need.
 *
 * The screen this feeds asks one question — what is sitting where — and it has
 * to answer it twice over: once as a bubble on a schematic, once as a row. Both
 * are coloured by the same clock, so the colour is decided here rather than in
 * two places that can disagree about what "running out" means.
 *
 * The journey is the other half. A case can visit four customers before it
 * comes home, and the shape of that is a line of stops, not a table of legs —
 * so the hops become `RailNode`s and the one rail component draws them.
 *
 * Pure. No I/O, no React (blueprint C-1).
 */

import type { CaseClock, CaseJourney, Whereabouts, WhereaboutsItem } from '../api/client'
import { formatDate } from '../lib/format'
import { placeOfLeg, type Place } from './place'
import type { RailNode } from './journey/rail'
import { count } from './today'
import { unitLabel } from './unit-label'

/** Red at twenty days, yellow at a month. The statutory clock, nothing else. */
export type ClockTone = 'green' | 'yellow' | 'red' | 'grey'

export function statutoryTone(remainingDays: number, breached: boolean): ClockTone {
  if (breached || remainingDays <= 20) return 'red'
  if (remainingDays <= 30) return 'yellow'
  return 'green'
}

/** A clock that has not started has no colour to give. */
export function clockTone(clock: CaseClock): ClockTone {
  if (!clock.started) return 'grey'
  return statutoryTone(clock.remainingDays, clock.breached)
}

export function clockWords(clock: CaseClock): string {
  if (!clock.started) return 'Clock not started'
  if (clock.stopped) return 'Back at Chennai'
  if (clock.breached) return `${Math.abs(clock.remainingDays)} days over`
  return count(clock.remainingDays, 'day left', 'days left')
}

/**
 * Which clock, spelled out. A chip saying "43 days left" beside an instrument
 * on demo could be either clock, and the two start at different moments — so
 * the short form carries the long one behind it (blueprint C-12).
 */
export function clockTitle(clock: CaseClock): string {
  return `The ${clock.limitDays}-day GST limit · ${clockWords(clock)}`
}

// ---- the words above the map -----------------------------------------------

/*
 * Units, by custody, as Inventory counts them (29-Sep-2026): "9 at customers" here
 * is Inventory's "9 at customers". It counted open cases by their movement, so a
 * booking being packed at Chennai was on the road and two units on one movement one.
 */
export function whereaboutsHeading(report: Whereabouts | null): string {
  if (!report) return 'Where things are.'
  const road = report.inTransitCount > 0 ? ` ${report.inTransitCount} on the road.` : ''
  const lost = report.unplaced > 0 ? ` ${report.unplaced} out with no open case.` : ''
  if (report.outCount === 0) return `Nothing is out at a customer.${road}${lost}`
  return `${report.outCount} at ${report.outCount === 1 ? 'a customer' : 'customers'} across ${count(report.states.length, 'state', 'states')}.${road}${lost}`
}

// ---- the list --------------------------------------------------------------

/** Everything out, or everything out in one state — least time left first. */
export function itemsOut(report: Whereabouts | null, stateCode: string | null): WhereaboutsItem[] {
  const states = report?.states ?? []
  const wanted = stateCode ? states.filter((state) => state.stateCode === stateCode) : states
  return wanted
    .flatMap((state) => state.items)
    .slice()
    .sort((a, b) => a.caseClock.remainingDays - b.caseClock.remainingDays)
}

export function stateName(report: Whereabouts | null, stateCode: string | null): string | null {
  if (!stateCode) return null
  return report?.states.find((state) => state.stateCode === stateCode)?.stateName ?? null
}

/** "In Karnataka · 4", or "Everything out · 11". Capitalised by the stylesheet. */
export function listEyebrow(report: Whereabouts | null, stateCode: string | null, shown: number): string {
  const name = stateName(report, stateCode)
  return name ? `In ${name} · ${shown}` : `Everything out · ${shown}`
}

/** One row of the list: an instrument at a customer, or one on the road. */
export interface OutItem extends WhereaboutsItem {
  readonly kind: 'out' | 'road'
}

/** Everything out and everything on the road, as the one list the screen filters. */
export function everythingOut(report: Whereabouts | null): OutItem[] {
  return [
    ...(report?.states ?? []).flatMap((state) => state.items.map((item) => ({ ...item, kind: 'out' as const }))),
    ...(report?.inTransit ?? []).map((item) => ({ ...item, kind: 'road' as const })),
  ]
}

/** Least statutory life left first, the ones on the road after the ones at a customer. */
export function outOrder(a: OutItem, b: OutItem): number {
  return (a.kind === 'road' ? 1 : 0) - (b.kind === 'road' ? 1 : 0) || a.caseClock.remainingDays - b.caseClock.remainingDays
}

/** Everything the desk might type to find a unit: which one, whose, where. */
export function outSearchText(item: OutItem): string {
  return [
    item.instrument,
    unitLabel(item),
    item.serialNumber,
    item.assetNumber,
    item.caseRef,
    item.challanNumber,
    item.customer,
    item.requestor,
    item.place,
    item.city,
    item.stateName,
    item.categoryName,
  ]
    .filter(Boolean)
    .join(' ')
}

/** The token a row leads with: the place, never the leg status. */
export function placeOfItem(item: WhereaboutsItem): Place {
  return placeOfLeg(item.legStatus, { isOnward: item.legIsOnward })
}

/** "728BR77990 · CASE-2026-0004 · leg 2 of 3" — what makes this row that row. */
export function itemIdentity(item: WhereaboutsItem): string {
  // Hops that carried something: a cancelled leg is not a place it has been.
  return [unitLabel(item), item.caseRef, `leg ${item.legHop ?? item.legSequence} of ${item.legHops}`].join(' · ')
}

/** Where it is standing, and how long it has stood there. */
export function itemWhere(item: WhereaboutsItem): string {
  const days = item.daysAtThisPlace
  return [item.city ?? item.place, days === null ? null : count(days, 'day here', 'days here')]
    .filter(Boolean)
    .join(' · ')
}

// ---- the journey -----------------------------------------------------------

/** "GEL DOCUMENTATION UNIT E395 · 728BR77990 · Sales — Evaluation · day 34 of 180". */
export function journeyLine(journey: CaseJourney): string {
  const clock = journey.caseClock.started
    ? `day ${journey.caseClock.elapsedDays} of ${journey.caseClock.limitDays}`
    : 'not dispatched yet'
  return [journey.instrument, journey.serialNumber, journey.categoryName, clock].filter(Boolean).join(' · ')
}

type Hop = CaseJourney['hops'][number]

function hopSub(hop: Hop): string {
  const arrived = hop.grnRecordedAt
    ? `received ${formatDate(hop.grnRecordedAt)}`
    : hop.deliveredAt
      ? `arrived ${formatDate(hop.deliveredAt)}`
      : null
  return [
    hop.challanNumber ?? 'no challan',
    hop.dispatchedAt ? `left ${formatDate(hop.dispatchedAt)}` : null,
    arrived,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The stops, as a line. The origin leads because a journey with no starting
 * point reads as though the instrument appeared at the customer.
 */
export function journeyNodes(journey: CaseJourney): RailNode[] {
  const nodes: RailNode[] = [{ key: 'origin', label: journey.origin, state: 'done' }]

  for (const hop of journey.hops) {
    const label = hop.direction === 'RETURN' ? `back to ${hop.toCity ?? hop.to}` : hop.to
    const arrived = Boolean(hop.grnRecordedAt ?? hop.deliveredAt)
    nodes.push({
      key: `hop-${hop.legSequence}`,
      label,
      sub: hopSub(hop),
      // One ring semantic: a place it reached is a tick, the place it is on
      // its way to is the ring, the rest are ahead.
      state: arrived ? 'done' : hop.isLive ? 'next' : 'todo',
    })
  }

  return nodes
}
