/**
 * One ring, one meaning — held by a table over every status.
 *
 * The bug: the desk's rail rang the stop just *reached* and the requestor's
 * rang the *next* one. Same component, same yellow circle, opposite meaning.
 * Booking a pickup lit "Pick-up booked", which reads as a thing still to do
 * the moment after you did it.
 *
 * The properties below are what "one semantic" actually means, and they are
 * asserted for every leg status rather than for a handful of examples,
 * because the old two readings each looked right on the examples their author
 * had in mind.
 */

import { describe, expect, it } from 'vitest'
import { LEG_STATUSES } from './status'
import { buildRail, railFacts, type RailNode, type RailStop } from './rail'
import { railForLeg, railForRequest, releaseBehind } from './stations'
import { leg, returnLeg } from './fixtures'
import type { RequestSummary } from '../../api/client'

const keys = (nodes: readonly RailNode[]) => nodes.map((node) => node.key)
const ringOf = (nodes: readonly RailNode[]) => nodes.find((node) => node.state === 'next')?.key ?? null
const states = (nodes: readonly RailNode[]) => nodes.map((node) => node.state)

describe('the line itself', () => {
  const stops: RailStop[] = [
    { key: 'a', label: 'A', done: true },
    { key: 'b', label: 'B' },
    { key: 'c', label: 'C' },
    { key: 'd', label: 'D' },
  ]

  it('ticks what happened, rings what is waited for, leaves the rest ahead', () => {
    expect(states(buildRail(stops))).toEqual(['done', 'next', 'todo', 'todo'])
  })

  /**
   * A pickup nobody recorded does not un-dispatch the box. The rail reads the
   * last stamp rather than the first gap, or a desk that skipped a step draws
   * a hole in the middle of a journey that plainly happened.
   */
  it('counts a skipped stop as done when a later one has happened', () => {
    const skipped = [stops[0]!, stops[1]!, { ...stops[2]!, done: true }, stops[3]!]
    expect(states(buildRail(skipped))).toEqual(['done', 'done', 'done', 'next'])
  })

  /**
   * The other half of that rule. A delivery proves a pickup; nothing proves a
   * decision somebody may simply not have made, and a stop that says so is
   * marked `implied: false`.
   */
  it('will not let a later stop vouch for one that is a decision', () => {
    const line = [stops[0]!, { ...stops[1]!, implied: false }, { ...stops[2]!, done: true }, stops[3]!]
    expect(states(buildRail(line))).toEqual(['done', 'skipped', 'done', 'next'])
  })

  it('still ticks it when it has its own stamp', () => {
    const line = [stops[0]!, { ...stops[1]!, implied: false, done: true }, { ...stops[2]!, done: true }, stops[3]!]
    expect(states(buildRail(line))).toEqual(['done', 'done', 'done', 'next'])
  })

  /** A stop nobody is waiting for any more does not take the ring backwards. */
  it('leaves the ring where the journey actually is', () => {
    const line = [stops[0]!, { ...stops[1]!, implied: false }, { ...stops[2]!, done: true }, stops[3]!]
    expect(ringOf(buildRail(line))).toBe('d')
  })

  it('says a skipped stop did not happen, rather than when it did', () => {
    const facts = railFacts({ key: 'b', label: 'B', state: 'skipped', when: '19-Aug-2026' })
    expect(facts.state).toBe('This did not happen, and the movement carried on.')
  })

  it('has at most one ring, ever', () => {
    for (let done = 0; done <= stops.length; done += 1) {
      const line = stops.map((stop, index) => ({ ...stop, done: index < done }))
      const rings = buildRail(line).filter((node) => node.state === 'next')
      expect(`${done} done: ${rings.length} rings`).toBe(`${done} done: ${done === stops.length ? 0 : 1} rings`)
    }
  })

  it('never puts a todo before a done', () => {
    const line = buildRail(stops.map((stop, index) => ({ ...stop, done: index < 2 })))
    const lastDone = line.map((node) => node.state).lastIndexOf('done')
    expect(line.slice(0, lastDone).every((node) => node.state === 'done')).toBe(true)
  })

  it('takes a floor from the status for stops nothing stamps', () => {
    expect(states(buildRail(stops, { impliedDone: 2 }))).toEqual(['done', 'done', 'done', 'next'])
  })

  it('marks the stop a stopped journey stopped at, and says why there', () => {
    const line = buildRail(stops, { bad: 'cancelled' })
    expect(states(line)).toEqual(['done', 'bad', 'todo', 'todo'])
    expect(line[1]?.sub).toBe('cancelled')
  })

  /**
   * The ring is the one stop where "who are we waiting for" is the question,
   * so it is the one stop that answers it. Everywhere else the line is a date.
   */
  it('says who it is waiting for on the ring and nowhere else', () => {
    const waiting = [
      { key: 'a', label: 'A', sub: '12-Sep', waiting: 'with Blue Dart', done: true },
      { key: 'b', label: 'B', sub: 'a date that has not happened', waiting: 'with Blue Dart' },
      { key: 'c', label: 'C', sub: 'later', waiting: 'with Blue Dart' },
    ]
    const line = buildRail(waiting)
    expect(line.map((node) => node.sub)).toEqual(['12-Sep', 'with Blue Dart', 'later'])
  })
})

describe('what a stop says when it is opened', () => {
  const node = (over: Partial<RailNode> & { state: RailNode['state'] }): RailNode => ({
    key: 'k',
    label: 'Delivered',
    ...over,
  })

  it('leads with the date it happened', () => {
    expect(railFacts(node({ state: 'done', when: '19-Aug-2026' })).state).toBe('Done on 19-Aug-2026.')
  })

  it('says what the ring means rather than naming a time', () => {
    expect(railFacts(node({ state: 'next' })).state).toBe('This is what the journey is waiting for.')
  })

  it('does not pretend a stop a cancelled journey never reached was reached', () => {
    expect(railFacts(node({ state: 'bad' })).state).toBe('This stop was not reached.')
  })

  it('offers the date and the place, which is the half the row had no room for', () => {
    const facts = railFacts(node({ state: 'done', when: '19-Aug-2026', note: 'AIIMS Delhi' }))
    expect(facts.rows).toEqual([
      { k: 'When', v: '19-Aug-2026' },
      { k: 'Where', v: 'AIIMS Delhi' },
    ])
  })
})

describe('a forward leg, at every status it can hold', () => {
  const FORWARD = ['available', 'requested', 'approved', 'pickup', 'picked', 'transit', 'delivered', 'released']

  it('draws the journey the business described, in their words', () => {
    expect(keys(railForLeg(leg()))).toEqual(FORWARD)
  })

  /**
   * The regression, stated three ways. Each of these rang the stop just
   * reached before this file existed.
   */
  it('rings the pickup itself while it is still to be booked', () => {
    expect(ringOf(railForLeg(leg({ status: 'CHALLAN_GENERATED' })))).toBe('pickup')
  })

  it('rings the collection once the pickup is booked, not the booking', () => {
    expect(ringOf(railForLeg(leg({ status: 'PICKUP_BOOKED', pickupRequestedAt: '2026-09-18T09:00:00Z' })))).toBe(
      'picked',
    )
  })

  it('rings the release once it has been delivered, not the delivery', () => {
    expect(ringOf(railForLeg(leg({ status: 'DELIVERED', deliveredAt: '2026-09-20T09:00:00Z' })))).toBe('released')
  })

  /*
   * A stage a movement can be rolled back to without losing its arrival, so it
   * is a stop of its own where an engineer installs the unit — never implied
   * by the status, only by the stamp.
   */
  it('draws the installation as a stop of its own where an engineer installs it', () => {
    const arrived = railForLeg(leg({ status: 'DELIVERED', deliveredAt: '2026-09-20T09:00:00Z' }), { installs: true })
    expect(keys(arrived)).toEqual([...FORWARD.slice(0, 7), 'installed', 'released'])
    expect(ringOf(arrived)).toBe('installed')

    const running = railForLeg(
      leg({ status: 'IN_USE', deliveredAt: '2026-09-20T09:00:00Z', installedAt: '2026-09-21T09:00:00Z' }),
      { installs: true },
    )
    expect(running.find((node) => node.key === 'installed')?.state).toBe('done')
    expect(ringOf(running)).toBe('released')
  })

  it('rings the road while it is on the road', () => {
    expect(ringOf(railForLeg(leg({ status: 'DISPATCHED', dispatchedAt: '2026-09-18T09:00:00Z' })))).toBe('transit')
  })

  it('has nothing left to wait for once the demo is over', () => {
    expect(ringOf(railForLeg(leg({ status: 'RELEASED', releasedAt: '2026-09-25T09:00:00Z' })))).toBe(null)
  })

  /**
   * Whatever the status, the line reads as a line: ticks, then at most one
   * ring, then what is ahead. This is the property the two old readings could
   * not both satisfy.
   */
  for (const status of LEG_STATUSES) {
    it(`reads as one line at ${status}`, () => {
      const nodes = railForLeg(leg({ status }))
      const order = states(nodes)
      const firstNotDone = order.findIndex((state) => state !== 'done')
      const tail = firstNotDone === -1 ? [] : order.slice(firstNotDone)
      expect(tail.filter((state) => state === 'done')).toEqual([])
      expect(tail.filter((state) => state === 'next' || state === 'bad').length).toBeLessThanOrEqual(1)
    })
  }

  /**
   * The bug Shashank found with Jorja: "a released step has not happened, but
   * what it produced is already showing".
   *
   * Raising the return moved the rail's implied position to the last stop, and
   * the last stop is the release — so a case where nobody had released the
   * instrument drew a tick against the release anyway.
   */
  it('does not tick the release because a return was raised', () => {
    const nodes = railForLeg(leg({ status: 'RETURN_LEG_RAISED', deliveredAt: '2026-09-20T09:00:00Z' }))
    expect(states(nodes).slice(-2)).toEqual(['done', 'skipped'])
    expect(nodes.at(-1)?.when).toBeUndefined()
  })

  it('ticks it the moment there is a stamp saying it happened', () => {
    const nodes = railForLeg(
      leg({ status: 'RETURN_LEG_RAISED', deliveredAt: '2026-09-20T09:00:00Z', releasedAt: '2026-09-25T09:00:00Z' }),
    )
    expect(states(nodes).slice(-1)).toEqual(['done'])
  })

  /** The inference that was right all along, and is untouched. */
  it('still ticks a pickup nobody recorded, because the box was delivered', () => {
    const nodes = railForLeg(leg({ status: 'DELIVERED', deliveredAt: '2026-09-20T09:00:00Z' }))
    expect(nodes.find((node) => node.key === 'pickup')?.state).toBe('done')
  })

  it('places a cancelled leg by what it did, not by the status that ended it', () => {
    const nodes = railForLeg(leg({ status: 'CANCELLED', pickupBookedAt: '2026-09-18T09:00:00Z' }))
    expect(states(nodes).slice(0, 5)).toEqual(['done', 'done', 'done', 'done', 'bad'])
    expect(nodes[4]?.sub).toBe('cancelled')
  })

  /**
   * The request is not the booking. "Pick-up booked" read the stamp written
   * when the request was drawn, so a pickup only asked for showed as booked,
   * and going back past a booking left it ticked.
   */
  it('ticks the pickup when it is booked, not when it is asked for', () => {
    const asked = railForLeg(leg({ pickupRequestedAt: '2026-09-18T09:00:00Z' }))
    expect(asked.find((node) => node.key === 'pickup')?.state).not.toBe('done')
    const booked = railForLeg(leg({ status: 'PICKUP_BOOKED', pickupBookedAt: '2026-09-19T09:00:00Z', carrierToken: 'BD-1' }))
    expect(booked.find((node) => node.key === 'pickup')?.state).toBe('done')
  })
})

describe('the trip home', () => {
  const RETURN = ['released', 'challan', 'pickup', 'picked', 'transit', 'received']

  it('is the same shape with a GRN at the end', () => {
    expect(keys(railForLeg(returnLeg()))).toEqual(RETURN)
  })

  it('rings the challan while the return is only raised', () => {
    expect(ringOf(railForLeg(returnLeg({ status: 'RETURN_REQUESTED' })))).toBe('challan')
  })

  it('rings the pickup once the challan is drawn, not the challan', () => {
    expect(ringOf(railForLeg(returnLeg({ status: 'CHALLAN_GENERATED', challanDate: '2026-09-22' })))).toBe('pickup')
  })

  it('gives a move to the next customer its own installation and its own end', () => {
    const onward = leg({
      id: 'leg-2',
      legSequence: 2,
      isOnward: true,
      status: 'IN_USE',
      dispatchedAt: '2026-10-05T09:00:00Z',
      deliveredAt: '2026-10-07T09:00:00Z',
      installedAt: '2026-10-08T09:00:00Z',
    })
    const nodes = railForLeg(onward, { installs: true })
    expect(keys(nodes)).toEqual(['released', 'challan', 'pickup', 'picked', 'transit', 'delivered', 'installed', 'finished'])
    expect(ringOf(nodes)).toBe('finished')
    // A return has neither: it ends at Chennai.
    expect(keys(railForLeg(returnLeg(), { installs: true }))).toEqual(RETURN)
  })

  it('ends at Chennai rather than at a delivery', () => {
    expect(keys(railForLeg(returnLeg({ status: 'GRN_RECORDED' }))).slice(-1)).toEqual(['received'])
  })

  /**
   * This journey opens on the release, and the release is stamped on the leg
   * before it — never on the return leg. It used to be asserted outright, so
   * every return began with a tick whether or not anything had been released.
   */
  it('opens on the release it was actually given', () => {
    const nodes = railForLeg(returnLeg({ status: 'CHALLAN_GENERATED' }), { releasedAt: '2026-09-25T09:00:00Z' })
    expect(nodes[0]?.state).toBe('done')
  })

  it('says so when there was no release behind it', () => {
    const nodes = railForLeg(returnLeg({ status: 'CHALLAN_GENERATED', challanDate: '2026-09-26' }))
    expect(nodes[0]?.state).toBe('skipped')
    // The rest of the journey still reads as a journey.
    expect(nodes[1]?.state).toBe('done')
    expect(ringOf(nodes)).toBe('pickup')
  })

  it('finds the release on the leg the return followed, not on the return', () => {
    const forward = leg({ id: 'leg-1', legSequence: 1, releasedAt: '2026-09-25T09:00:00Z' })
    const home = returnLeg({ id: 'leg-2', legSequence: 2 })
    expect(releaseBehind([forward, home], home)).toBe('2026-09-25T09:00:00Z')
    expect(releaseBehind([forward, home], forward)).toBeNull()
    expect(releaseBehind([leg({ id: 'leg-1', legSequence: 1 }), home], home)).toBeNull()
  })
})

describe('a request that has no movement yet', () => {
  const request = (over: Partial<RequestSummary> = {}): RequestSummary =>
    ({
      id: 'req-1',
      status: 'SUBMITTED',
      submittedAt: '2026-09-10T09:00:00Z',
      city: 'Mumbai',
      ...over,
    }) as RequestSummary

  it('waits at the approval while somebody is deciding', () => {
    expect(ringOf(railForRequest(request(), 'Feargal Butala'))).toBe('approved')
  })

  it('names the person it is waiting on', () => {
    const approval = railForRequest(request(), 'Feargal Butala').find((node) => node.key === 'approved')
    expect(approval?.sub).toBe('with Feargal Butala')
  })

  it('has not been sent while it is a draft', () => {
    const nodes = railForRequest(request({ status: 'DRAFT', submittedAt: null }))
    expect(ringOf(nodes)).toBe('requested')
    expect(nodes.find((node) => node.key === 'requested')?.sub).toBe('not sent yet')
  })

  it('stops the line where a refusal stopped it', () => {
    const nodes = railForRequest(request({ status: 'REJECTED' }))
    expect(nodes.find((node) => node.state === 'bad')?.key).toBe('approved')
    expect(nodes.find((node) => node.state === 'bad')?.sub).toBe('declined')
  })
})
