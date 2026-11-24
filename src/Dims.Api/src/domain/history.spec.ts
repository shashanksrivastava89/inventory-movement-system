/**
 * A case's history in words: past tense, newest first, a change saying what a
 * field said before and after.
 */

import { describe, expect, it } from 'vitest'
import { eventWords, historyLines } from './history'

describe('an event, read back', () => {
  it('uses the words the screens use', () => {
    expect(eventWords('CONFIRM_DISPATCH')).toBe('Dispatched')
    expect(eventWords('RECORD_GRN')).toBe('Received at Chennai')
    expect(eventWords('BOOKING_CHANGED')).toBe('Booking changed')
  })

  it('makes a name nobody has worded yet readable rather than dropping it', () => {
    expect(eventWords('SOMETHING_NEW_HAPPENED')).toBe('Something new happened')
    expect(eventWords('')).toBe('Something happened')
  })
})

describe('the lines', () => {
  it('are newest first, events and changes together', () => {
    const lines = historyLines({
      events: [
        { eventType: 'GENERATE_CHALLAN', occurredAt: new Date('2026-09-01T10:00:00Z'), who: 'Jorja Dornan', about: 'DEMO/001/26' },
        { eventType: 'CONFIRM_DISPATCH', occurredAt: new Date('2026-09-03T10:00:00Z'), who: 'Jorja Dornan', about: 'DEMO/001/26' },
      ],
      changes: [
        {
          action: 'BOOKING_CHANGED',
          fieldName: 'carrierCode',
          oldValue: 'BLUEDART',
          newValue: 'EXPEDITORS',
          occurredAt: new Date('2026-09-02T10:00:00Z'),
          who: 'Jorja Dornan',
          about: 'DEMO/001/26',
        },
      ],
    })
    expect(lines.map((line) => line.what)).toEqual(['Dispatched', 'Carrier: BLUEDART to EXPEDITORS', 'Challan drawn'])
  })

  it('says a blank is nothing, and names a field nobody has worded from its own name', () => {
    const [line] = historyLines({
      events: [],
      changes: [
        {
          action: 'MASTER_EDITED',
          fieldName: 'legDueDate',
          oldValue: null,
          newValue: '2026-10-01',
          occurredAt: new Date('2026-09-02T10:00:00Z'),
          who: null,
          about: null,
        },
        ,
      ].filter(Boolean) as never,
    })
    expect(line?.what).toBe('Return-by date: nothing to 2026-10-01')
  })
})

describe('what an event already said', () => {
  it('is not said again as a status or a stamp changing', () => {
    const lines = historyLines({
      events: [{ eventType: 'CONFIRM_DISPATCH', occurredAt: new Date('2026-09-03T10:00:00Z'), who: null, about: null }],
      changes: [
        { action: 'LEG_TRANSITION', fieldName: 'status', oldValue: 'PICKUP_BOOKED', newValue: 'DISPATCHED', occurredAt: new Date('2026-09-03T10:00:00Z'), who: null, about: null },
        { action: 'LEG_TRANSITION', fieldName: 'dispatchedAt', oldValue: null, newValue: '2026-09-03', occurredAt: new Date('2026-09-03T10:00:00Z'), who: null, about: null },
      ],
    })
    expect(lines.map((line) => line.what)).toEqual(['Dispatched'])
  })
})
