/**
 * The journey, everywhere (28-Sep-2026): the same stops on every page, six
 * dots on a row, and the three clocks as rows with the one that binds marked.
 */

import { describe, expect, it } from 'vitest'
import { clock, demoCase, leg, NOW } from './journey/fixtures'
import { clockRows, demoEndedAt, dotIndex, journeyStops } from './journey-stops'
import { stageOfLeg } from './stage'

const now = new Date(NOW)
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()

describe('the stepper', () => {
  it('shows the preparation before the box has gone, the way home as one stop', () => {
    const out = leg({ pickupRequestedAt: days(-1), carrierCode: 'BLUEDART', approvedBy: 'Feargal Butala' })
    const one = demoCase({}, [out])
    const stops = journeyStops({ one, facts: stageOfLeg(out, one, { now }), reader: 'desk', approvedBy: 'Feargal Butala', now })
    expect(stops.map((stop) => stop.label)).toEqual([
      'Requested', 'Approved', 'Preparing for dispatch', 'Dispatched', 'Delivered', 'Installed', 'On demo', 'Return', 'Received',
    ])
    expect(stops.map((stop) => stop.state).slice(0, 4)).toEqual(['done', 'done', 'current', 'todo'])
    expect(stops[2]?.note).toBe('waiting on Blue Dart')
  })

  it('after dispatch, drops the preparation and splits the way home', () => {
    const out = leg({ status: 'DISPATCHED', dispatchedAt: days(-6), dispatchMode: 'AIR' })
    const one = demoCase({}, [out])
    const stops = journeyStops({ one, facts: stageOfLeg(out, one, { now }), reader: 'requester', now })
    expect(stops.map((stop) => stop.label)).toContain('Returning')
    expect(stops.find((stop) => stop.label === 'Delivered')?.state).toBe('late')
  })

  it('skips the installation for a unit nobody installs', () => {
    const out = leg({ status: 'DELIVERED', dispatchedAt: days(-5), deliveredAt: days(-2) })
    const one = demoCase({ requiresInstallation: false }, [out])
    const stops = journeyStops({ one, facts: stageOfLeg(out, one, { now }), reader: 'desk', now })
    expect(stops.map((stop) => stop.label)).not.toContain('Installed')
  })
})

describe('six dots on a row', () => {
  it('places each stage on one of six', () => {
    const at = (over = {}) => {
      const out = leg(over)
      return dotIndex(stageOfLeg(out, demoCase({}, [out]), { now }))
    }
    expect(at()).toBe(1)
    expect(at({ status: 'DISPATCHED', dispatchedAt: days(-1), dispatchMode: 'AIR' })).toBe(2)
    expect(at({ status: 'INSTALLED', dispatchedAt: days(-9), deliveredAt: days(-8), installedAt: days(-7), legDueDate: days(80) })).toBe(3)
    expect(at({ status: 'RELEASED', releasedAt: days(-1), dispatchedAt: days(-9), deliveredAt: days(-8) })).toBe(4)
  })
})

describe('three clocks', () => {
  it('marks the earlier of the promise and the allowance as the one that binds', () => {
    const out = leg({ status: 'INSTALLED', dispatchedAt: days(-30), deliveredAt: days(-29), installedAt: days(-28), legDueDate: days(62) })
    const one = demoCase({ plannedReturnDate: days(20), caseClock: clock({ elapsedDays: 30, remainingDays: 150, dueDate: days(150) }) }, [out])
    const rows = clockRows({ one, allowanceDays: 90, reader: 'desk', now })
    expect(rows.map((row) => row.name)).toEqual(['Promise', 'Purpose', 'GST limit'])
    expect(rows[0]).toMatchObject({ binds: true, left: '20 days left' })
    expect(rows[1]).toMatchObject({ binds: false, note: 'the promise ends first' })
    expect(rows[2]).toMatchObject({ binds: false, left: '150 days left', note: 'never resets' })
  })

  /*
   * A closed case on UAT read "33 days left" on its promise: the desk brought
   * it home without the holder's release, and the release was all that
   * stopped the demo's two clocks (28-Sep-2026).
   */
  it('stops the demo clocks when the desk brought it home without a release, and says how they ended', () => {
    const out = leg({ status: 'RETURN_LEG_RAISED', dispatchedAt: days(-40), deliveredAt: days(-39), installedAt: days(-38), legDueDate: days(52) })
    const home = leg({ id: 'leg-2', legSequence: 2, direction: 'RETURN', status: 'GRN_RECORDED', raisedAt: days(-10), dispatchedAt: days(-8), grnRecordedAt: days(-5) })
    const one = demoCase(
      { plannedReturnDate: days(-20), caseClock: clock({ elapsedDays: 35, remainingDays: 145, stopped: true }) },
      [out, home],
    )
    expect(demoEndedAt(one)).toBe(days(-10))
    const rows = clockRows({ one, allowanceDays: 90, reader: 'desk', now })
    // The promise was 18 days after installation and it ended at 28: ten days late.
    expect(rows[0]).toMatchObject({ left: '10 days late', outcome: 'over', outcomeShort: '10d over', binds: false })
    expect(rows[1]).toMatchObject({ left: 'day 28 of 90', outcome: 'within', outcomeShort: 'within', binds: false })
    expect(rows[1]?.note).toContain('within the allowance')
    expect(rows[2]).toMatchObject({ left: 'day 35 of 180', note: 'back at Chennai · within the limit', outcome: 'within' })
  })

  it('ends the demo at the release, the earliest of what ended it', () => {
    const out = leg({ status: 'RELEASED', installedAt: days(-30), releasedAt: days(-3), deInstalledAt: days(-1) })
    expect(demoEndedAt(demoCase({}, [out]))).toBe(days(-3))
    expect(demoEndedAt(demoCase({}, [leg({ status: 'INSTALLED', installedAt: days(-3) })]))).toBeNull()
  })

  it('says a clock that has not started, and marks nothing that has not', () => {
    const out = leg()
    const one = demoCase({ caseClock: clock({ started: false, elapsedDays: 0 }) }, [out])
    const rows = clockRows({ one, allowanceDays: 90, reader: 'requester', now })
    expect(rows.every((row) => !row.binds)).toBe(true)
    expect(rows[1]?.left).toBe('not started')
    expect(rows[2]?.left).toBe('not started')
  })
})
