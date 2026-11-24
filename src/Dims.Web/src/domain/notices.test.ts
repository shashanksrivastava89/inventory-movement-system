/**
 * What the bell shows once the badge is honest.
 *
 * The numbers here are the ones the walk found: 743 unread for the desk, 273
 * for a requestor, 179 for an approver. The badge counts work only, which was
 * the first fix; this is the second, and it is about the panel.
 */

import { describe, expect, it } from 'vitest'
import type { Notification } from '../api/client'
import { noticeSections } from './notices'

let at = 0
const notice = (over: Partial<Notification> = {}): Notification => ({
  id: `n-${(at += 1)}`,
  kind: 'CASE_RED_ALERT',
  title: 'Something happened',
  body: 'A sentence about it.',
  entityType: 'DemoCase',
  entityId: 'case-1',
  createdAt: new Date(Date.UTC(2026, 8, 20, at)).toISOString(),
  readAt: null,
  needsYou: false,
  ...over,
})

describe('the bell panel', () => {
  it('puts what somebody has to do above what merely happened', () => {
    const found = noticeSections([
      notice({ entityId: 'case-1', createdAt: '2026-09-20T12:00:00Z' }),
      notice({ entityId: 'case-2', needsYou: true, createdAt: '2026-09-20T09:00:00Z' }),
    ])
    expect(found.needsYou.map((one) => one.row.entityId)).toEqual(['case-2'])
    expect(found.rest.map((one) => one.row.entityId)).toEqual(['case-1'])
  })

  /**
   * A booking that is approved, drawn and sent says so three times, about one
   * thing. The newest leads and the rest are counted, which is five rows
   * becoming one on a busy afternoon.
   */
  it('shows one row per thing, with the older ones counted behind it', () => {
    const found = noticeSections([
      notice({ entityId: 'req-1', title: 'Approved', createdAt: '2026-09-20T12:00:00Z' }),
      notice({ entityId: 'req-1', title: 'Challan drawn', createdAt: '2026-09-20T11:00:00Z' }),
      notice({ entityId: 'req-1', title: 'Needs a review', createdAt: '2026-09-20T10:00:00Z' }),
    ])
    expect(found.rest).toHaveLength(1)
    expect(found.rest[0]?.row.title).toBe('Approved')
    expect(found.rest[0]?.also).toBe(2)
  })

  /**
   * Work does not fall out of sight because something newer and duller
   * arrived about the same thing. The sentence shown is still the newest.
   */
  it('keeps a thing in the top section when any unread notice about it is work', () => {
    const found = noticeSections([
      notice({ entityId: 'case-9', title: 'Docket sent', createdAt: '2026-09-20T12:00:00Z' }),
      notice({ entityId: 'case-9', title: 'Two papers are missing', needsYou: true, createdAt: '2026-09-20T09:00:00Z' }),
    ])
    expect(found.needsYou).toHaveLength(1)
    expect(found.needsYou[0]?.row.title).toBe('Docket sent')
    expect(found.rest).toEqual([])
  })

  /** Once it has been read it is no longer anybody's next move. */
  it('does not promote a thing whose only work has been read', () => {
    const found = noticeSections([
      notice({ entityId: 'case-3', title: 'Docket sent', createdAt: '2026-09-20T12:00:00Z' }),
      notice({
        entityId: 'case-3',
        needsYou: true,
        readAt: '2026-09-20T10:00:00Z',
        createdAt: '2026-09-20T09:00:00Z',
      }),
    ])
    expect(found.needsYou).toEqual([])
    expect(found.rest).toHaveLength(1)
  })

  it('counts what neither section had room for', () => {
    const many = Array.from({ length: 9 }, (_, i) => notice({ entityId: `case-${i}`, needsYou: true }))
    const found = noticeSections(many, 6)
    expect(found.needsYou).toHaveLength(6)
    expect(found.more).toBe(3)
  })

  /** A notice about nothing in particular is still its own row. */
  it('does not fold two unrelated notices together because neither names a thing', () => {
    const found = noticeSections([
      notice({ entityType: null, entityId: null }),
      notice({ entityType: null, entityId: null }),
    ])
    expect(found.rest).toHaveLength(2)
  })
})
