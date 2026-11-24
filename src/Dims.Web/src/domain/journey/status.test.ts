/**
 * The one status vocabulary, and the disagreement it settles.
 *
 * The table below is the whole point: every status appears exactly once, so a
 * status added to the API and not to the phase map fails here rather than
 * quietly becoming "ended" on four screens at once.
 */

import { describe, expect, it } from 'vitest'
import {
  isAtCustomer,
  isComingBackForDesk,
  isDoneForRequestor,
  isHomeward,
  isOnTheDesk,
  isOnTheRoad,
  isShut,
  isSuperseded,
  LEG_STATUSES,
  phaseOf,
  PHASES,
  type LegStatus,
  type Phase,
} from './status'

describe('every status has exactly one phase', () => {
  it('names a phase for every status the API can send', () => {
    const unplaced = LEG_STATUSES.filter((status) => !PHASES.includes(phaseOf(status)))
    expect(unplaced).toEqual([])
  })

  /**
   * A status the map has never heard of falls to `ended` rather than throwing.
   * A screen showing a movement as finished is wrong; a screen that crashes is
   * worse, and the guard test is what catches the map going stale.
   */
  it('does not crash on a status from a newer API', () => {
    expect(phaseOf('SOMETHING_NEW')).toBe('ended')
  })

  const expected: Readonly<Record<LegStatus, Phase>> = {
    DRAFT: 'booking',
    IN_REVIEW: 'booking',
    RETURNED: 'booking',
    SUBMITTED: 'booking',
    AWAITING_STOCK: 'booking',
    VALIDATED: 'booking',
    PENDING_APPROVAL: 'booking',
    APPROVED: 'desk',
    CHALLAN_GENERATED: 'desk',
    SIGNED: 'desk',
    PICKUP_BOOKED: 'desk',
    DISPATCHED: 'outbound',
    DELIVERED: 'atCustomer',
    INSTALLED: 'atCustomer',
    IN_USE: 'atCustomer',
    DUE_SOON: 'atCustomer',
    OVERDUE: 'atCustomer',
    RELEASED: 'released',
    RETURN_REQUESTED: 'returnDesk',
    RETURN_IN_TRANSIT: 'inbound',
    GRN_RECORDED: 'received',
    RETURN_LEG_RAISED: 'superseded',
    ONWARD_LEG_RAISED: 'superseded',
    REJECTED: 'ended',
    CANCELLED: 'ended',
  }

  for (const status of LEG_STATUSES) {
    it(`puts ${status} in ${expected[status]}`, () => {
      expect(phaseOf(status)).toBe(expected[status])
    })
  }
})

describe('the question each screen is actually asking', () => {
  /**
   * GRN_RECORDED is the status the three old sets disagreed about, and the
   * answer is that they were asking different questions. The instrument is
   * home and checked in; the case is not closed.
   */
  it('keeps a received case on the desk, because a closure is owed', () => {
    expect(isComingBackForDesk('GRN_RECORDED')).toBe(true)
  })

  it('counts a received case as over for the requestor, because their part ended weeks ago', () => {
    expect(isDoneForRequestor('GRN_RECORDED')).toBe(true)
  })

  it('does not call it homeward any more — it is home', () => {
    expect(isHomeward('GRN_RECORDED')).toBe(false)
    expect(isHomeward('RETURN_IN_TRANSIT')).toBe(true)
    expect(isHomeward('RELEASED')).toBe(true)
    expect(isHomeward('RETURN_REQUESTED')).toBe(true)
  })
})

describe('the groupings a screen reads', () => {
  const only = (predicate: (status: string) => boolean) => LEG_STATUSES.filter(predicate)

  it('puts the papered-but-not-gone movements on the desk', () => {
    expect(only(isOnTheDesk)).toEqual(['APPROVED', 'CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED'])
  })

  it('has a movement on the road in exactly two states, one each way', () => {
    expect(only(isOnTheRoad)).toEqual(['DISPATCHED', 'RETURN_IN_TRANSIT'])
  })

  it('has it with the customer from delivery until it is let go', () => {
    expect(only(isAtCustomer)).toEqual(['DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE'])
  })

  it('marks the two statuses another leg took over', () => {
    expect(only(isSuperseded)).toEqual(['RETURN_LEG_RAISED', 'ONWARD_LEG_RAISED'])
  })

  it('shuts only the two that end without arriving', () => {
    expect(only(isShut)).toEqual(['REJECTED', 'CANCELLED'])
  })

  /**
   * No status is both at the customer and on the desk, or both shut and
   * moving. The old sets could overlap because nothing checked; phases cannot,
   * because a status has one.
   */
  it('never puts one status in two places at once', () => {
    for (const status of LEG_STATUSES) {
      const claims = [isOnTheDesk, isOnTheRoad, isAtCustomer, isSuperseded, isShut].filter((is) => is(status))
      expect(`${status}: ${claims.length}`).toBe(`${status}: ${claims.length > 1 ? 'one' : claims.length}`)
    }
  })
})
