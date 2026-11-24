/**
 * The API still speaks in screen ids.
 *
 * A search hit carries `screen` ('a2' | 'a3' | 'a5' | 'a4' | 'x3' | 'a6') and a
 * `focusId`; a notification carries an entity type and an id. Neither is going
 * to change for a front end, so the front end translates. Pure and tested,
 * because the translation is not obvious in two places:
 *
 *  - an approved request's hit carries screen 'a3' and a **case** id, not a
 *    request id (search.module.ts:159);
 *  - a customer hit carries a customer id, and nothing in the case list is
 *    keyed by customer, so it becomes a text filter.
 *
 * Where a persona cannot open the thing at all, they go to their own home
 * rather than to a page that would refuse them.
 */

import type { Persona } from './routes'
import { HOME, paths } from './routes'

export type LegacyScreenKey =
  | 'r1' | 'r2' | 'r4'
  | 'a1' | 'a2' | 'a3' | 'a4' | 'a5' | 'a6' | 'a7'
  | 'p1' | 'p2'
  | 'x1' | 'x2' | 'x3' | 'x4'
  | 's1' | 's2' | 's3' | 's4'

export interface HitLike {
  readonly kind: 'request' | 'case' | 'challan' | 'unit' | 'customer'
  readonly label: string
  readonly screen: string
  readonly focusId: string
}

export interface NotificationLike {
  readonly entityType: string | null
  readonly entityId: string | null
  /** What happened. Only a cross-check reads it: its entity is a request, but its page is the review. */
  readonly kind?: string | null | undefined
}

/** Where a search result opens, for the person who searched. */
export function landingForHit(hit: HitLike, persona: Persona): string {
  const admin = persona === 'admin' || persona === 'sysadmin'
  switch (hit.kind) {
    case 'request':
      // screen 'a3' means the request is approved and focusId is its case.
      if (hit.screen === 'a3') {
        if (admin) return paths.case(hit.focusId)
        if (persona === 'requestor') return paths.requests({ focus: hit.focusId, kind: 'case' })
        return HOME[persona]
      }
      if (persona === 'admin') return paths.review(hit.focusId)
      if (persona === 'requestor') return paths.request(hit.focusId)
      if (persona === 'approver') return paths.approvals({ request: hit.focusId })
      return HOME[persona]
    case 'case':
      if (admin) return paths.case(hit.focusId)
      if (persona === 'requestor') return paths.requests({ focus: hit.focusId, kind: 'case' })
      return HOME[persona]
    case 'challan':
      if (admin) return paths.move(hit.focusId)
      if (persona === 'requestor') return paths.requests({ focus: hit.focusId, kind: 'leg' })
      return HOME[persona]
    case 'unit':
      if (admin || persona === 'finance') return paths.instruments({ focus: hit.focusId })
      return HOME[persona]
    case 'customer':
      // Nothing is keyed by customer id, so the name becomes the filter.
      if (admin) return paths.cases({ q: hit.label })
      if (persona === 'requestor') return paths.requests({ q: hit.label })
      return HOME[persona]
    default:
      return HOME[persona]
  }
}

/** Where the bell's row opens. */
export function landingForNotification(notification: NotificationLike, persona: Persona): string {
  const id = notification.entityId
  if (!id) return HOME[persona]
  const admin = persona === 'admin' || persona === 'sysadmin'
  // A cross-check is asked of a requester who reviews: it opens the review.
  if (notification.kind === 'REVIEW_REQUESTED') return paths.approvals({ request: id })
  switch (notification.entityType) {
    // More time asked for: the decision, for whoever may open it.
    case 'DemoExtension':
      return persona === 'approver' || admin ? paths.extension(id) : HOME[persona]
    case 'DemoRequest':
      if (persona === 'admin') return paths.review(id)
      if (persona === 'requestor') return paths.request(id)
      if (persona === 'approver') return paths.approvals({ request: id })
      return HOME[persona]
    case 'MovementLeg':
      if (admin) return paths.move(id)
      if (persona === 'requestor') return paths.requests({ focus: id, kind: 'leg' })
      return HOME[persona]
    case 'DemoCase':
      if (admin) return paths.case(id)
      if (persona === 'requestor') return paths.requests({ focus: id, kind: 'case' })
      return HOME[persona]
    default:
      return HOME[persona]
  }
}

/**
 * Where an old screen id now lives. Kept while screens that still call
 * `go('a3', id)` are waiting their turn to be rebuilt.
 */
export function legacyPath(screen: LegacyScreenKey, focusId: string | null, persona: Persona): string {
  const id = focusId ?? ''
  switch (screen) {
    case 'r1':
      return paths.newRequest(1)
    case 'r2':
      return id ? paths.requests({ focus: id }) : paths.requests()
    case 'r4':
      return id ? paths.onward(id) : paths.cases()
    case 'a1':
      return paths.today()
    case 'a2':
      return id ? paths.review(id) : paths.today()
    case 'a3':
      return id ? paths.move(id) : paths.today()
    case 'a4':
      return id ? paths.instruments({ focus: id }) : paths.instruments()
    case 'a5':
      return id ? paths.case(id) : paths.cases()
    case 'a6':
      return id ? paths.move(id) : paths.today()
    case 'a7':
      return paths.masterData()
    case 'p1':
      return id ? paths.approval(id) : paths.approvals()
    case 'p2':
      return paths.decided()
    // Ageing: the Chase board took it in.
    case 'x1':
      return paths.chase()
    case 'x2':
      return paths.map()
    case 'x3':
      return id ? paths.chase({ case: id }) : paths.chase()
    case 'x4':
      return paths.bottlenecks()
    case 's1':
      return paths.settings()
    case 's2':
      return paths.audit()
    case 's3':
      return paths.mailbox()
    case 's4':
      return paths.dockets()
    default:
      return HOME[persona]
  }
}
