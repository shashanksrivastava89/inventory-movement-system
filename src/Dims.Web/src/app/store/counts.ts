/**
 * The numbers on the sidebar, derived rather than fetched.
 *
 * `CountsProvider` used to call `dims.requests()` and `dims.cases()` directly,
 * going round the cache, inside an effect keyed on the store's version
 * counter — which `bump()` increments at the *start* and at the *end* of every
 * load. So every screen fetch re-triggered the counts fetch, which bumped,
 * which re-triggered it. A cold load of Today asked for the two big lists
 * **six times each**: sixteen requests where six would do. The counts were
 * decoration and they cost more than the page.
 *
 * Nothing here fetches. These hooks read the same cached lists the screens
 * read, and count them with the same functions the screens count them with.
 * That second half matters as much as the first: the sidebar said "1 to check"
 * by its own rule and the page said something else by its rule, and the two
 * could disagree. Now a badge and its screen are the same sentence, counted
 * once.
 */

import { useEffect, useMemo, useState } from 'react'
import { useCases, useRequests, useApprovals } from '../cache'
import { useExtensions } from './hooks'
import { deskBadge } from '../../domain/desk-home'
import { inTile } from '../../domain/requester-home'
import { todayItems } from '../../domain/today'
import { requestorItems } from '../../domain/requestor'

export interface Counts {
  today: number | null
  requests: number | null
  approvals: number | null
}

export const NO_COUNTS: Counts = { today: null, requests: null, approvals: null }

/**
 * A badge shows nothing rather than a nought.
 *
 * A zero is a fact somebody has to read and discard; an absent badge is one
 * they never look at. The sidebar is the wrong place to tell anybody that
 * there is nothing to do — the page says that, in words.
 */
const badge = (n: number): number | null => n || null

/**
 * What needs the desk: its own next steps across the journey's tabs, counted by
 * `deskBadge` from the same items and the same tile counts the page draws, so
 * the badge and the tabs can never disagree.
 */
function deskCount(requests: Parameters<typeof todayItems>[0]['requests'], cases: Parameters<typeof todayItems>[0]['cases']): number {
  return deskBadge(todayItems({ requests, cases, chase: [] }))
}

/**
 * True once the page has drawn and the browser is idle.
 *
 * The two big lists serve two masters: the landings that draw them and the
 * badge on every other page. On a case page they were asked for in the same
 * breath as the case, and on UAT's one-core server the page's own calls
 * waited behind 116 KB of rows it did not draw (28-Sep-2026). So the badge
 * asks once the page is up; a landing that wants the lists has asked already,
 * and the badge reads its copy.
 */
function useAfterFirstPaint(delayMs = 1200): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const idle = (window as { requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    if (idle) {
      const id = idle(() => setReady(true), { timeout: delayMs })
      return () => (window as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id)
    }
    const id = window.setTimeout(() => setReady(true), delayMs)
    return () => window.clearTimeout(id)
  }, [delayMs])
  return ready
}

export function useCounts(persona: string, roles: readonly string[] = []): Counts {
  const scope = persona === 'requestor' ? ('mine' as const) : undefined
  // A requester who cross-checks has a queue as well as their own requests.
  const reviews = persona === 'requestor' && roles.includes('REVIEWER')

  /**
   * Asked for on every screen, because the sidebar is on every screen — but
   * asked for *through the store*, so a screen that also wants the list shares
   * this copy instead of fetching a second one. That sharing is the whole
   * point; the fetch itself was always happening.
   */
  const settled = useAfterFirstPaint()
  const wantsLists = (persona === 'admin' || persona === 'requestor') && settled
  const requests = useRequests(scope, wantsLists, persona === 'admin' ? 'live' : 'all')
  // The same slice Today asks for, or the two stop sharing the one fetch.
  const cases = useCases(scope, wantsLists, persona === 'admin' ? 'open' : 'all')
  const approvals = useApprovals(persona === 'approver' || reviews)
  // More time asked for is waiting on an approver too, and the badge says so.
  const moreTime = useExtensions(persona === 'approver')

  /**
   * The dependencies are the cached arrays themselves, not `?? []` versions of
   * them: an empty array literal is a new object on every render, so the memo
   * would never hold and the counting would run on every keystroke anywhere in
   * the application. The defaulting happens inside.
   */
  const requestRows = requests.data
  const caseRows = cases.data
  const approvalRows = approvals.data
  const moreTimeRows = moreTime.data

  return useMemo(() => {
    if (persona === 'admin') {
      return { ...NO_COUNTS, today: badge(deskCount(requestRows ?? [], caseRows ?? [])) }
    }

    if (persona === 'requestor') {
      const mine = requestorItems({ requests: requestRows ?? [], cases: caseRows ?? [] })
      return {
        ...NO_COUNTS,
        // The home's own Action needed tile, counted the way the tile counts it.
        requests: badge(mine.filter((item) => inTile(item, 'action')).length),
        ...(reviews ? { approvals: badge(approvalRows?.length ?? 0) } : {}),
      }
    }

    if (persona === 'approver') {
      return { ...NO_COUNTS, approvals: badge((approvalRows?.length ?? 0) + (moreTimeRows?.length ?? 0)) }
    }

    return NO_COUNTS
  }, [persona, reviews, requestRows, caseRows, approvalRows, moreTimeRows])
}
