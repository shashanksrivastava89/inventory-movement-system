/**
 * Two return dates, one of which nobody was watching.
 *
 * Every case below is a shape that exists in the development database today.
 */

import { describe, expect, it } from 'vitest'
import { effectivePlan, returnPromise, promiseWords, type PromiseFacts } from './promise'

const on = (iso: string) => new Date(`${iso}T00:00:00Z`)
const NOW = on('2026-09-21')

function facts(over: Partial<PromiseFacts> = {}): PromiseFacts {
  return {
    plannedReturnDate: null,
    legDueDate: null,
    dispatchedAt: on('2026-09-01'),
    releasedAt: null,
    grnRecordedAt: null,
    direction: 'FORWARD',
    ...over,
  }
}

describe('which date binds', () => {
  /**
   * The gap the owner spotted. A unit out since September against a plan of
   * "back by 20 November", never installed: `legDueDate` is null, every
   * overdue rule read null, and nothing said a word.
   */
  it('watches the requestor’s own date when no allowance exists yet', () => {
    const promise = returnPromise(facts({ plannedReturnDate: on('2026-11-20') }), NOW)
    expect(promise?.kind).toBe('planned')
    expect(promise?.daysLeft).toBe(60)
  })

  it('watches the allowance when there is no plan', () => {
    const promise = returnPromise(facts({ legDueDate: on('2026-12-19') }), NOW)
    expect(promise?.kind).toBe('allowance')
  })

  /**
   * The other half. The plan said November, the allowance computed December,
   * and the app tracked December — so the customer who was told November
   * heard nothing until the later date went by.
   */
  it('takes the earlier of the two, because that is the first day to explain', () => {
    const promise = returnPromise(
      facts({ plannedReturnDate: on('2026-11-20'), legDueDate: on('2026-12-19') }),
      NOW,
    )
    expect(promise?.kind).toBe('planned')
    expect(promise?.dueDate).toEqual(on('2026-11-20'))
  })

  it('keeps the other one, because they are different conversations', () => {
    const promise = returnPromise(
      facts({ plannedReturnDate: on('2026-11-20'), legDueDate: on('2026-12-19') }),
      NOW,
    )
    expect(promise?.otherKind).toBe('allowance')
    expect(promise?.otherDate).toEqual(on('2026-12-19'))
  })

  it('says nothing about a second date when both say the same day', () => {
    const same = on('2026-12-19')
    const promise = returnPromise(facts({ plannedReturnDate: same, legDueDate: same }), NOW)
    expect(promise?.otherDate).toBeNull()
  })

  /** An allowance shorter than the plan binds instead, and says so. */
  it('takes the allowance when the allowance is the tighter one', () => {
    const promise = returnPromise(
      facts({ plannedReturnDate: on('2026-12-19'), legDueDate: on('2026-11-20') }),
      NOW,
    )
    expect(promise?.kind).toBe('allowance')
  })
})

describe('when a promise binds at all', () => {
  /** A plan for a booking that has not shipped is a plan slipping. */
  it('does not bind before the instrument has left', () => {
    expect(returnPromise(facts({ plannedReturnDate: on('2026-09-01'), dispatchedAt: null }), NOW)).toBeNull()
  })

  it('ends when the holder says they are finished', () => {
    expect(
      returnPromise(facts({ plannedReturnDate: on('2026-09-01'), releasedAt: on('2026-09-10') }), NOW),
    ).toBeNull()
  })

  it('ends when it is back at Chennai', () => {
    expect(
      returnPromise(facts({ plannedReturnDate: on('2026-09-01'), grnRecordedAt: on('2026-09-15') }), NOW),
    ).toBeNull()
  })

  it('has nothing to say about the trip home', () => {
    expect(returnPromise(facts({ plannedReturnDate: on('2026-09-01'), direction: 'RETURN' }), NOW)).toBeNull()
  })

  it('has nothing to say when neither date exists', () => {
    expect(returnPromise(facts(), NOW)).toBeNull()
  })
})

describe('whether the day has gone', () => {
  it('is not overdue on the day itself', () => {
    const promise = returnPromise(facts({ plannedReturnDate: on('2026-09-21') }), new Date('2026-09-21T09:00:00Z'))
    expect(`${promise?.daysLeft} ${promise?.overdue}`).toBe('0 false')
  })

  /** A date is a date: yesterday is a day late however late in the evening. */
  it('is a day over the morning after', () => {
    const promise = returnPromise(facts({ plannedReturnDate: on('2026-09-20') }), new Date('2026-09-21T23:30:00Z'))
    expect(`${promise?.daysLeft} ${promise?.overdue}`).toBe('-1 true')
  })

  it('counts a long overrun', () => {
    expect(returnPromise(facts({ plannedReturnDate: on('2026-08-01') }), NOW)?.daysLeft).toBe(-51)
  })
})

describe('what to call it', () => {
  it('names the customer’s expectation, not the rule', () => {
    const promise = returnPromise(facts({ plannedReturnDate: on('2026-08-01') }), NOW)
    expect(promiseWords(promise!).whose).toBe('what the customer was told')
  })

  it('names the rule when the rule is what bound', () => {
    const promise = returnPromise(facts({ legDueDate: on('2026-08-01') }), NOW)
    expect(promiseWords(promise!).what).toBe('the demo allowance')
  })
})

describe('once more time is granted', () => {
  it('keeps the booking’s date until something is granted', () => {
    expect(effectivePlan(on('2026-08-01'), null, on('2026-09-01'))).toEqual(on('2026-08-01'))
  })

  it('lets the lengthened allowance bind on its own, named as the allowance', () => {
    const plan = effectivePlan(on('2026-08-01'), on('2026-10-15'), on('2026-10-15'))
    expect(plan).toBeNull()
    const promise = returnPromise(facts({ plannedReturnDate: plan, legDueDate: on('2026-10-15') }), NOW)
    expect(promise).toMatchObject({ dueDate: on('2026-10-15'), kind: 'allowance' })
  })

  it('uses the date granted where no allowance was ever written', () => {
    expect(effectivePlan(on('2026-08-01'), on('2026-10-15'), null)).toEqual(on('2026-10-15'))
  })
})
