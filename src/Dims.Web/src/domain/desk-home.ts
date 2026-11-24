/**
 * The desk's Active requests, by where each thing is in the journey (28-Sep-2026).
 *
 * The four piles it replaces -- To check, To ship, Coming back, Running late --
 * sorted by whose move it was, and a salesperson's "Going out -- so what?" was
 * the verdict on them: a pile named after a direction says nothing about what
 * to do. These are tabs named after the journey, each with the count of the
 * desk's own next steps in it, and a Delayed tab for everything waiting on
 * somebody else too long -- the old Chase board, where it belongs. One tab is
 * always open; All is a tab.
 *
 * Above them, one line: what today holds. Each clause is a link to the tab it
 * counts.
 *
 * Pure (C-1). Reads the rows `todayItems` builds and the facts `stage.ts`
 * gives each.
 */

import { calendarDaysBetween, THRESHOLDS } from './journey/time'
import { phaseOfStage, STAGE_ORDER, STAGE_WORDS, waitLine, type DeskJob, type StageFacts, type StageKey, type Tone } from './stage'
import type { TodayItem } from './today'

export type DeskTab = 'new' | 'ship' | 'transit' | 'demo' | 'ret' | 'delayed' | 'all'

export interface DeskTabSpec {
  readonly key: DeskTab
  readonly label: string
  /** What the count on the tile counts: "3 to review". */
  readonly unit: string
  readonly tone: Tone
}

/** The tabs, in the order a booking meets them, then the two that cut across. */
export const DESK_TABS: readonly DeskTabSpec[] = [
  { key: 'new', label: 'New requests', unit: 'to review', tone: 'y' },
  { key: 'ship', label: 'Ready to dispatch', unit: 'to do', tone: 'y' },
  { key: 'transit', label: 'In transit', unit: 'to chase', tone: 'y' },
  { key: 'demo', label: 'On demo', unit: 'returns to arrange', tone: 'y' },
  { key: 'ret', label: 'Returns', unit: 'to do', tone: 'y' },
  { key: 'delayed', label: 'Delayed', unit: 'past their allowance', tone: 'r' },
  { key: 'all', label: 'All', unit: 'in flight', tone: 'g' },
]

export const DESK_TAB_KEYS: readonly DeskTab[] = DESK_TABS.map((tab) => tab.key)

/**
 * The tab a case or a movement sits in, and its name, for the way back from
 * its page: "Ready to dispatch · CASE-2026-0021" says where it came from, where
 * "Cases · Active requests" read as a path that does not exist. A finished one
 * sits in no tab of its own, so it goes back to All.
 */
export function tabOfJob(job: DeskJob): { key: DeskTab; label: string } {
  const key: DeskTab = job === 'done' ? 'all' : job
  return { key, label: DESK_TABS.find((tab) => tab.key === key)?.label ?? 'Active requests' }
}

/**
 * The tab an address asks for. `?tab=` is the tab; the four piles' old
 * `?open=` still lands where what it held now lives, so a notice or a
 * bookmark from before keeps working.
 */
export function tabFromAddress(tab: string | null, open: string | null): DeskTab {
  if (tab && DESK_TAB_KEYS.includes(tab as DeskTab)) return tab as DeskTab
  switch (open) {
    case 'toShip':
      return 'ship'
    case 'comingBack':
      return 'ret'
    case 'late':
      return 'delayed'
    case 'withOthers':
      return 'all'
    default:
      return 'new'
  }
}

/** Near the 180-day limit, whatever else it is doing: a date nobody may move. */
function nearTheLimit(item: TodayItem): boolean {
  return item.statutory !== undefined && item.statutory <= THRESHOLDS.statutoryUrgent
}

/** Waiting on somebody too long, a date gone by, or the 180 days closing in. */
export function isDelayed(item: TodayItem): boolean {
  return item.facts.job !== 'done' && (item.facts.late || nearTheLimit(item))
}

export function inTab(item: TodayItem, tab: DeskTab): boolean {
  if (item.facts.job === 'done') return false
  if (tab === 'all') return true
  if (tab === 'delayed') return isDelayed(item)
  return item.facts.job === tab
}

/**
 * The sidebar's badge: the desk's own next steps across the five journey tabs.
 * Each item sits in one of them, so the sum counts each once -- and it is the
 * tiles' own count, so the badge and the page say the same number (28-Sep-2026:
 * it was still counting the four piles the tabs replaced).
 */
export function deskBadge(items: readonly TodayItem[]): number {
  return (['new', 'ship', 'transit', 'demo', 'ret'] as const).reduce((sum, tab) => sum + tabCount(tab, items), 0)
}

/** The count on a tile: the desk's own next steps in it, or everything in the two that cut across. */
export function tabCount(tab: DeskTab, items: readonly TodayItem[]): number {
  const rows = items.filter((item) => inTab(item, tab))
  switch (tab) {
    case 'new':
      return rows.filter((item) => item.facts.key === 'A4' || item.facts.key === 'A5').length
    case 'transit':
      return rows.filter((item) => item.facts.key === 'C2').length
    case 'demo':
      return rows.filter((item) => item.facts.key === 'D3' || item.facts.key === 'D4').length
    case 'ship':
    case 'ret':
      return rows.filter((item) => item.facts.deskAct).length
    default:
      return rows.length
  }
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`
const keyed = (rows: readonly TodayItem[], ...keys: StageKey[]) => rows.filter((item) => keys.includes(item.facts.key)).length

/** Collections the carriers promised for a day: "Blue Dart collects 3 tomorrow". */
function collections(rows: readonly TodayItem[], now: Date, dayAhead: number): string | null {
  const due = rows.filter((item) => item.pickupDate !== null && calendarDaysBetween(now, item.pickupDate) === dayAhead)
  if (!due.length) return null
  const when = dayAhead === 0 ? 'today' : 'tomorrow'
  const carriers = [...new Set(due.map((item) => item.courier).filter(Boolean))]
  return carriers.length === 1 ? `${carriers[0]} collects ${due.length} ${when}` : `${n(due.length, 'collection')} ${when}`
}

/** The sentence on each tile: what is under it, before it is opened, and said when it is empty. */
export function tabSentence(tab: DeskTab, items: readonly TodayItem[], now: Date = new Date()): string {
  const rows = items.filter((item) => inTab(item, tab))
  const parts: string[] = []
  const say = (count: number, words: string) => {
    if (count) parts.push(`${count} ${words}`)
  }
  switch (tab) {
    case 'new':
      say(keyed(rows, 'A4'), 'to review')
      say(keyed(rows, 'A5'), 'waiting for stock')
      say(keyed(rows, 'A2', 'A6'), keyed(rows, 'A2', 'A6') === 1 ? 'with an approver' : 'with approvers')
      say(keyed(rows, 'A3'), 'sent back')
      return parts.length ? parts.join(' · ') : 'Nothing new to review.'
    case 'ship': {
      say(rows.filter((item) => item.facts.deskAct).length, 'to get out')
      const tomorrow = collections(rows, now, 1)
      if (tomorrow) parts.push(tomorrow)
      const tokens = keyed(rows, 'B2')
      if (tokens) parts.push(`${tokens} waiting on ${tokens === 1 ? 'a token' : 'tokens'}`)
      return parts.length ? parts.join(' · ') : 'Nothing to get out.'
    }
    case 'transit':
      say(rows.length, 'on the road')
      say(keyed(rows, 'C2'), keyed(rows, 'C2') === 1 ? 'delivery not confirmed' : 'deliveries not confirmed')
      return parts.length ? parts.join(' · ') : 'Nothing on the road.'
    case 'demo':
      say(rows.length, 'with customers')
      say(keyed(rows, 'D3'), 'due back within 15 days')
      say(keyed(rows, 'D4'), 'overdue')
      say(keyed(rows, 'D1'), 'to install')
      return parts.length ? parts.join(' · ') : 'Nothing is out on demo.'
    case 'ret':
      say(keyed(rows, 'E1'), 'to arrange')
      say(rows.filter((item) => item.facts.homeward && ['B2', 'B3', 'B4', 'B5', 'E5'].includes(item.facts.key)).length, 'dockets or pickups')
      say(keyed(rows, 'E3'), 'on hold for papers')
      say(keyed(rows, 'E4'), 'with the engineer')
      say(keyed(rows, 'C3'), 'returning')
      say(keyed(rows, 'F1'), 'to close')
      return parts.length ? parts.join(' · ') : 'Nothing is coming back.'
    case 'delayed': {
      if (!rows.length) return 'Nothing is waiting too long.'
      const oldest = Math.max(...rows.map((item) => item.facts.waitDays ?? 0))
      return `waiting on somebody else too long${oldest ? ` · oldest ${n(oldest, 'day')}` : ''}`
    }
    default:
      return rows.length ? 'the mixed list, whatever moved last first' : 'Nothing is in flight.'
  }
}

export interface StripClause {
  readonly text: string
  readonly tab: DeskTab
  readonly red?: boolean | undefined
}

/**
 * The line above the tabs: what today holds, each clause a link to the tab it
 * counts. Only what is there is said; an empty day says so.
 */
export function todayStrip(items: readonly TodayItem[], now: Date = new Date()): StripClause[] {
  const live = items.filter((item) => item.facts.job !== 'done')
  const clauses: StripClause[] = []
  const today = collections(live, now, 0)
  if (today) clauses.push({ text: today, tab: 'ship' })
  const tomorrow = collections(live, now, 1)
  if (tomorrow) clauses.push({ text: tomorrow, tab: 'ship' })
  const dockets = keyed(live, 'B4')
  if (dockets) clauses.push({ text: `${n(dockets, 'docket')} to send before the pickup`, tab: 'ship' })
  const due = keyed(live, 'D3')
  if (due) clauses.push({ text: `${n(due, 'return')} due within 15 days`, tab: 'demo' })
  const late = live.filter(isDelayed)
  if (late.length) {
    const oldest = Math.max(...late.map((item) => item.facts.waitDays ?? 0))
    clauses.push({ text: `${late.length} delayed${oldest ? `, oldest ${n(oldest, 'day')}` : ''}`, tab: 'delayed', red: true })
  }
  return clauses
}

/**
 * The status filter over the desk's two request tables -- the same filter on
 * Active requests and All requests (28-Sep-2026), because they are one table:
 * the stages in front of it, each with how many, in the order a booking meets
 * them. Four "Preparing for dispatch" rows are four different steps, so the
 * choices name the step, not the word.
 */
const STEP_WORDS: Readonly<Partial<Record<StageKey, string>>> = {
  B1: 'Pickup request to send',
  B2: 'Token awaited',
  B3: 'E-way bill needed',
  B4: 'Docket to send',
  B5: 'Pickup scheduled',
  D1: 'Installation pending',
  D3: 'Due back soon',
  E5: 'Return challan drawn',
}

/** A step as the filter and the export name it. */
export function stepWord(key: StageKey): string {
  return STEP_WORDS[key] ?? STAGE_WORDS[key]
}

export function stepChoices(
  rows: readonly { readonly facts: { readonly key: StageKey } | null }[],
): { value: string; label: string; group: string }[] {
  const counted = new Map<StageKey, number>()
  for (const row of rows) if (row.facts) counted.set(row.facts.key, (counted.get(row.facts.key) ?? 0) + 1)
  return STAGE_ORDER.filter((key) => counted.has(key)).map((key) => ({
    value: key,
    label: `${stepWord(key)} (${counted.get(key) ?? 0})`,
    group: phaseOfStage(key),
  }))
}

/** The desk's next step in words: its verb, else who it waits on and how long, else the quiet line. */
export function deskNext(facts: StageFacts): string {
  return facts.deskAct ?? waitLine(facts, 'desk') ?? facts.note ?? ''
}

/** What is the desk's to do first, then whatever moved last. */
export function deskOrder(a: TodayItem, b: TodayItem): number {
  const mine = (item: TodayItem) => (item.facts.deskAct || item.facts.late ? 0 : 1)
  return mine(a) - mine(b) || b.lastActivityAt.localeCompare(a.lastActivityAt)
}

/** The longest wait first. */
export function delayedOrder(a: TodayItem, b: TodayItem): number {
  return (b.facts.overBy - a.facts.overBy) || ((b.facts.waitDays ?? 0) - (a.facts.waitDays ?? 0))
}

/** A note for a row the 180 days put in Delayed, when nothing else would have. */
export function limitNote(item: TodayItem): string | null {
  if (!nearTheLimit(item) || item.facts.late) return null
  const left = item.statutory ?? 0
  return left < 0 ? `${-left} days past the 180-day limit` : `180-day limit in ${n(left, 'day')}`
}
