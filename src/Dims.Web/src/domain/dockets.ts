/**
 * One row per shipment, keyed by its challan number.
 *
 * A movement's papers are its own: the challan number is what every other
 * system and every officer quotes, so it leads the row and it leads the bundle.
 * Whether a *journey* is closed is a property of the case, not the leg — out of
 * Chennai and back again — because half a round trip answers nothing.
 */

import type { DocketRow } from '../api/client'
import { shortPlaceName } from './journey/names'
import { unitLabel } from './unit-label'

export type Direction = 'forward' | 'return'
export type Journey = 'all' | 'closed' | 'out'

export function docketsHeading(rows: readonly DocketRow[], loading = false): string {
  if (loading) return 'Gathering the papers.'

  return rows.length === 1 ? '1 shipment papered.' : `${rows.length} shipments papered.`
}

export function docketsSub(rows: readonly DocketRow[]): string {
  const out = rows.filter((row) => row.direction === 'FORWARD').length
  const back = rows.length - out
  const closed = new Set(rows.filter((row) => row.journeyComplete).map((row) => row.caseId)).size
  return `${out} out · ${back} back · ${closed} journeys closed`
}

/** Everything a person might have written on a piece of paper in front of them. */
export function matches(row: DocketRow, query: string): boolean {
  if (!query.trim()) return true
  const needle = query.trim().toLowerCase()
  return [
    row.challanNumber,
    row.caseRef,
    row.instrument,
    row.serialNumber,
    row.assetNumber,
    row.requestor,
    row.customer,
    row.to,
    row.toCity,
    row.ewayBillNumber,
    row.awbNumber,
    row.carrierCode,
  ].some((field) => (field ?? '').toLowerCase().includes(needle))
}

export function inDirection(row: DocketRow, direction: Direction): boolean {
  return direction === 'forward' ? row.direction === 'FORWARD' : row.direction === 'RETURN'
}

export function inJourney(row: DocketRow, journey: Journey): boolean {
  if (journey === 'all') return true
  return journey === 'closed' ? row.journeyComplete : !row.journeyComplete
}

/** The month a shipment left, as the filter names it: "2026-09". Undispatched ones by their challan. */
export function monthOf(row: DocketRow): string | null {
  const at = row.dispatchedAt ?? row.challanDate
  return at ? at.slice(0, 7) : null
}

/** "Sep 2026", for the month filter's options. */
export function monthWord(month: string): string {
  const [year, m] = month.split('-')
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${names[Number(m) - 1] ?? m} ${year}`
}

export function paperWord(row: DocketRow): string {
  return row.paperCount === 1 ? '1 paper' : `${row.paperCount} papers`
}

export function journeyChip(row: DocketRow): { text: string; tone: 'green' | 'yellow'; icon: 'tick' | 'clock' } {
  return row.journeyComplete
    ? { text: 'closed', tone: 'green', icon: 'tick' }
    : { text: 'still out', tone: 'yellow', icon: 'clock' }
}

/** The two ends. The destination city is drawn with a pin, so it is not here. */
export function routeLine(row: DocketRow): string {
  return `${shortPlaceName(row.from)} to ${shortPlaceName(row.to)}`
}

export function carrierLine(row: DocketRow): string | null {
  if (!row.carrierCode) return null
  return row.awbNumber ? `${row.carrierCode} ${row.awbNumber}` : row.carrierCode
}

export function downloadLabel(n: number): string {
  return n === 1 ? 'Download 1 shipment' : `Download ${n} shipments`
}

export function downloadBlocker(n: number): string | null {
  return n ? null : 'Tick a shipment first.'
}

/** Every movement one unit made, newest first, for the by-instrument view. */
export function byInstrument(rows: readonly DocketRow[]): { assetId: string; label: string; rows: DocketRow[] }[] {
  const groups = new Map<string, DocketRow[]>()
  for (const row of rows) {
    const list = groups.get(row.assetId) ?? []
    list.push(row)
    groups.set(row.assetId, list)
  }
  return [...groups.entries()]
    .map(([assetId, list]) => ({
      assetId,
      label: `${list[0]?.instrument ?? ''} · ${list[0] ? unitLabel(list[0]) : ''}`,
      rows: list,
    }))
    .sort((a, b) => b.rows.length - a.rows.length)
}

