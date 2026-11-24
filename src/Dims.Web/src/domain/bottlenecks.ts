/**
 * Where the days go between a booking and an instrument working at a customer,
 * and who is waited on at each stage.
 *
 * An unreached stage is blank rather than zero: only cases that actually got
 * that far are counted in it, and a nought would read as "instant" when it
 * means "never happened".
 */

export type Owner = 'REQUESTOR' | 'REVIEWER' | 'SALES_ADMIN' | 'APPROVER' | 'THIRD_PARTY'

export interface Stage {
  readonly key: string
  readonly label: string
  readonly owner: Owner
  readonly n: number
  readonly p50: number | null
  readonly p90: number | null
  readonly worst: { caseRef: string; caseId: string; days: number } | null
  readonly outOfOrder: number
}

/** Who is actually waited on, in the words somebody would use out loud. */
export const OWNER_WORD: Readonly<Record<Owner, string>> = {
  SALES_ADMIN: 'Sales Admin',
  REVIEWER: 'The FAS reviewer',
  APPROVER: 'The approver',
  REQUESTOR: 'The requestor',
  THIRD_PARTY: 'The carrier',
}

/** One colour per owner, so the bar and the tiles agree. */
export const OWNER_HUE: Readonly<Record<Owner, string>> = {
  SALES_ADMIN: 'green',
  REVIEWER: 'orange',
  APPROVER: 'purple',
  REQUESTOR: 'blue',
  THIRD_PARTY: 'grey',
}

export const OWNERS: readonly Owner[] = ['SALES_ADMIN', 'REVIEWER', 'APPROVER', 'REQUESTOR', 'THIRD_PARTY']

/**
 * Days, rounded the way a person says them.
 *
 * Rounded before the plural is chosen, not after: picking "1 day" for
 * everything below two made 1.9 days read as one while 2.6 read as three.
 */
export function days(value: number | null): string {
  if (value === null) return '—'
  if (value < 1) return 'same day'
  const whole = Math.round(value)
  return whole === 1 ? '1 day' : `${whole} days`
}

/**
 * The same duration with an article on it.
 *
 * "same day" is a noun phrase everywhere it appears as a value on its own, but
 * it cannot follow "in" — a seed whose stages all complete within a day read
 * "booked to working in same day, typically", which is not English.
 */
function spelt(value: number): string {
  return value < 1 ? 'the same day' : days(value)
}

export function bottlenecksHeading(
  headline: { p50: number | null } | undefined,
  loading = false,
): string {
  if (loading) return 'Measuring where the time goes.'

  if (!headline || headline.p50 === null) return 'Nothing has completed the trip yet.'
  const lead = 'Booked to working at the customer'
  if (headline.p50 < 1) return `${lead} on the same day, typically.`
  return `${lead} in ${days(headline.p50)}, typically.`
}

export function bottlenecksSub(headline: { p90: number | null } | undefined, measuredCases: number): string {
  if (!headline || headline.p90 === null) return ''
  return `The ninth in ten takes ${spelt(headline.p90)} · over ${measuredCases} cases`
}

/** How much of the typical trip each stage accounts for. */
export function shareOf(stages: readonly Stage[]): { stage: Stage; pct: number }[] {
  const measured = stages.filter((stage) => stage.p50 !== null)
  const total = measured.reduce((sum, stage) => sum + (stage.p50 ?? 0), 0)
  if (!total) return []
  return measured.map((stage) => ({ stage, pct: Math.round(((stage.p50 ?? 0) / total) * 100) }))
}

export function daysOwnedBy(stages: readonly Stage[], owner: Owner): number {
  return stages.filter((stage) => stage.owner === owner).reduce((sum, stage) => sum + (stage.p50 ?? 0), 0)
}

export function stagesOwnedBy(stages: readonly Stage[], owner: Owner): number {
  return stages.filter((stage) => stage.owner === owner).length
}

/** What one owner's tile says under the figure. */
export function ownerNote(stages: readonly Stage[], owner: Owner, waitingNow: number): string {
  const n = stagesOwnedBy(stages, owner)
  return `${n === 1 ? '1 stage' : `${n} stages`} · ${waitingNow} waiting now`
}

/** The slowest stage, so every other bar can be drawn against it. */
export function slowest(stages: readonly Stage[]): number {
  return Math.max(1, ...stages.map((stage) => stage.p50 ?? 0))
}

export function stageNote(stage: Stage): string {
  return `waits on ${OWNER_WORD[stage.owner].toLowerCase().replace('the ', '')}`
}

export function stageCount(stage: Stage): string {
  return stage.n ? `${stage.n} cases` : 'not reached yet'
}

/**
 * The slow tail, as its own fact.
 *
 * It used to share the row's figure slot with the typical, as "same day / 200
 * days" -- one bold number in a slot built for one number, which a reader has
 * to decode before it says anything.
 */
export function ninthInTen(stage: Stage): string | null {
  return stage.p90 === null ? null : `9 in 10 · ${days(stage.p90)}`
}

// ---- what each instrument did ----------------------------------------------

export interface Unit {
  readonly assetId: string
  readonly assetNumber: string | null
  readonly unitNumber: number
  readonly serialNumber: string | null
  readonly instrument: string
  readonly city: string | null
  readonly trips: number
  readonly observedDays: number
  readonly inUseDays: number
  readonly onRoadDays: number
  readonly idleDays: number
  readonly utilisation: number | null
}

/**
 * Which instruments the list shows: all of them, the ones that never left, the ones that did,
 * or the ones that have worked -- a day or more installed at a customer, the days the Working
 * figure counts. The Working tile was a figure drawn as a button beside two that filtered, and
 * pressing it did nothing (24-Sep-2026).
 */
export type UnitLens = 'all' | 'never' | 'moved' | 'working'

export function inUnitLens(unit: Unit, lens: UnitLens): boolean {
  if (lens === 'all') return true
  if (lens === 'working') return unit.inUseDays > 0
  return lens === 'never' ? unit.trips === 0 : unit.trips > 0
}

/** Least used first: the list to work down. */
export function byLeastUsed(units: readonly Unit[]): Unit[] {
  return [...units].sort((a, b) => (a.utilisation ?? -1) - (b.utilisation ?? -1))
}

/** How many times it went out: "1 trip", never "1 trips". */
export function tripsWord(trips: number): string {
  return trips === 0 ? 'no trips' : trips === 1 ? '1 trip' : `${trips} trips`
}

export function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value * 100)}%`
}

/** The three parts of a unit's life, as widths that add to a hundred. */
export function lifeOf(unit: Unit): { working: number; travelling: number; idle: number } {
  const total = unit.observedDays || 1
  const working = Math.round((unit.inUseDays / total) * 100)
  const travelling = Math.round((unit.onRoadDays / total) * 100)
  return { working, travelling, idle: Math.max(0, 100 - working - travelling) }
}
