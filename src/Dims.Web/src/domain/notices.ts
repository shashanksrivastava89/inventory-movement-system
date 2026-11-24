/**
 * The bell's panel, made readable.
 *
 * The badge was fixed first: it counted every unread notice and showed 743
 * over Jorja's bell when eleven of them were somebody's next move. `needsYou`
 * on each row is the registry's answer to "is this work or is this news", and
 * the badge counts only the first kind.
 *
 * The panel behind it was still a wall — twelve rows, newest first, work and
 * news alike, and three of them about the same request because a booking that
 * is approved, drawn and sent says so three times. Two rules fix that, and
 * neither throws anything away:
 *
 *   **Work before news.** The thing somebody has to do is not the same kind of
 *   thing as the thing that happened, and a panel that sorts them only by time
 *   makes the reader do that sorting.
 *
 *   **One row per thing.** Notices are about a request, a case, a movement.
 *   The newest one about a thing leads and the rest are counted behind it, so
 *   a busy afternoon on one booking is one row rather than five.
 */

import type { Notification } from '../api/client'

export interface NoticeGroup {
  /** The newest notice about this thing. */
  readonly row: Notification
  /** How many older ones about the same thing are folded behind it. */
  readonly also: number
}

export interface NoticeSections {
  /** Somebody's next move, newest first. */
  readonly needsYou: readonly NoticeGroup[]
  /** What happened, newest first. */
  readonly rest: readonly NoticeGroup[]
  /** Things neither section had room for. */
  readonly more: number
}

/** What a notice is about, or the notice itself where it is about nothing. */
function subject(row: Notification): string {
  return row.entityType && row.entityId ? `${row.entityType}:${row.entityId}` : `one:${row.id}`
}

const newestFirst = (a: Notification, b: Notification) => (a.createdAt < b.createdAt ? 1 : -1)

/**
 * @param cap how many things each section shows before the rest are counted.
 */
export function noticeSections(rows: readonly Notification[], cap = 6): NoticeSections {
  const byThing = new Map<string, Notification[]>()
  for (const row of [...rows].sort(newestFirst)) {
    const key = subject(row)
    byThing.set(key, [...(byThing.get(key) ?? []), row])
  }

  const groups: NoticeGroup[] = []
  for (const about of byThing.values()) {
    const lead = about[0]
    if (!lead) continue
    /*
     * A thing whose newest notice is news but which also carries work still
     * belongs in the top section: the reason to look is the work, whatever
     * arrived last. The lead row is still the newest, so the panel does not
     * show a stale sentence.
     */
    const anyWork = about.some((row) => row.needsYou && !row.readAt)
    groups.push({ row: anyWork && !lead.needsYou ? { ...lead, needsYou: true } : lead, also: about.length - 1 })
  }

  const work = groups.filter((group) => group.row.needsYou)
  const news = groups.filter((group) => !group.row.needsYou)
  return {
    needsYou: work.slice(0, cap),
    rest: news.slice(0, cap),
    more: Math.max(0, work.length - cap) + Math.max(0, news.length - cap),
  }
}
