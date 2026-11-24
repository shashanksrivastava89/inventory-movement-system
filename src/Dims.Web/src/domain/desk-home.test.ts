/**
 * The desk's Active requests (28-Sep-2026): tabs named after the journey, each
 * counting the desk's own next steps, Delayed for waits gone too long, and a
 * line saying what today holds.
 */

import { describe, expect, it } from 'vitest'
import { booking, demoCase, leg, NOW } from './journey/fixtures'
import { DESK_TABS, deskBadge, inTab, stepChoices, tabCount, tabFromAddress, tabOfJob, tabSentence, todayStrip, deskOrder } from './desk-home'
import { todayItems } from './today'
import type { StageKey } from './stage'

const now = new Date(NOW)
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()

function world() {
  const requests = [
    booking({ id: 'r1', status: 'SUBMITTED' }),
    booking({ id: 'r2', status: 'PENDING_APPROVAL', submittedAt: days(-4) }),
    booking({ id: 'r3', status: 'AWAITING_STOCK' }),
  ]
  const ship = leg({ id: 'l-ship', challanDate: days(-1) })
  const token = leg({ id: 'l-token', pickupRequestedAt: days(-1), carrierCode: 'BLUEDART' })
  const docket = leg({ id: 'l-docket', status: 'PICKUP_BOOKED', carrierCode: 'BLUEDART', carrierToken: 'BD-1', pickupDate: days(1) })
  const road = leg({ id: 'l-road', status: 'DISPATCHED', dispatchedAt: days(-6), dispatchMode: 'AIR' })
  const soon = leg({ id: 'l-soon', status: 'INSTALLED', dispatchedAt: days(-40), deliveredAt: days(-38), installedAt: days(-37), legDueDate: days(9) })
  const calm = leg({ id: 'l-calm', status: 'INSTALLED', dispatchedAt: days(-20), deliveredAt: days(-18), installedAt: days(-17), legDueDate: days(60) })
  const done = leg({ id: 'l-done', status: 'RELEASED', dispatchedAt: days(-30), deliveredAt: days(-28), releasedAt: days(-1) })
  const cases = [ship, token, docket, road, soon, calm, done].map((one, i) => demoCase({ id: `c${i}`, caseRef: `CASE-${i}` }, [one]))
  return todayItems({ requests, cases, chase: [], now, allowances: [{ name: 'Sales — Evaluation', legMaxDurationDays: 90 }] })
}

describe('the tabs', () => {
  it('names the tab a page goes back to, and sends a finished one to All', () => {
    expect(tabOfJob('ship')).toEqual({ key: 'ship', label: 'Ready to dispatch' })
    expect(tabOfJob('done')).toEqual({ key: 'all', label: 'All' })
  })

  it('lands an old pile link on the tab that holds what it held', () => {
    expect(tabFromAddress(null, null)).toBe('new')
    expect(tabFromAddress(null, 'toShip')).toBe('ship')
    expect(tabFromAddress(null, 'comingBack')).toBe('ret')
    expect(tabFromAddress(null, 'late')).toBe('delayed')
    expect(tabFromAddress('demo', 'toShip')).toBe('demo')
  })

  it('counts the desk’s own next steps in each', () => {
    const items = world()
    expect(tabCount('new', items)).toBe(2)
    expect(tabCount('ship', items)).toBe(2)
    expect(tabCount('transit', items)).toBe(1)
    expect(tabCount('demo', items)).toBe(1)
    expect(tabCount('ret', items)).toBe(1)
    expect(items.filter((item) => inTab(item, 'all'))).toHaveLength(10)
  })

  it('puts a wait gone too long in Delayed, whoever it waits on', () => {
    const items = world()
    const delayed = items.filter((item) => inTab(item, 'delayed')).map((item) => item.facts.key).sort()
    expect(delayed).toEqual(['A6', 'C2'])
    expect(tabSentence('delayed', items, now)).toContain('waiting on somebody else too long')
  })

  it('says what is under each tile', () => {
    const items = world()
    expect(tabSentence('new', items, now)).toBe('1 to review · 1 waiting for stock · 1 with an approver')
    expect(tabSentence('ship', items, now)).toBe('2 to get out · Blue Dart collects 1 tomorrow · 1 waiting on a token')
    expect(tabSentence('transit', items, now)).toBe('1 on the road · 1 delivery not confirmed')
  })

  /* 29-Sep-2026: On demo lists every unit out with a customer, and its tile still counts the returns to arrange. */
  it('counts On demo’s returns to arrange on its tile and in the badge, over every unit on demo', () => {
    const items = world()
    expect(DESK_TABS.find((spec) => spec.key === 'demo')?.unit).toBe('returns to arrange')
    expect(deskBadge(items)).toBe(
      (['new', 'ship', 'transit', 'demo', 'ret'] as const).reduce((sum, tab) => sum + tabCount(tab, items), 0),
    )
    // A demo with nothing due is in the tab like any other: nothing folds it away.
    expect(items.filter((item) => inTab(item, 'demo')).some((item) => item.facts.key === 'D2')).toBe(true)
  })

  it('offers the steps in front of it, each named for the step', () => {
    const labels = stepChoices(world().filter((item) => inTab(item, 'ship'))).map((choice) => choice.label)
    expect(labels).toEqual(['Pickup request to send (1)', 'Token awaited (1)', 'Docket to send (1)'])
  })

  /* All requests uses the same filter since 28-Sep, so every stage there is has a place in it. */
  it('groups every step there is by the journey, a booking’s own endings with the rest', () => {
    const at = (key: StageKey) => ({ facts: { key } })
    const keys: StageKey[] = ['A8', 'F2', 'A4', 'E1', 'B4', 'A7', 'D3', 'C1', 'F1']
    const choices = stepChoices(keys.map(at))
    expect(choices.map((choice) => choice.value)).toEqual(['A4', 'B4', 'C1', 'D3', 'E1', 'F1', 'F2', 'A7', 'A8'])
    expect(choices.map((choice) => choice.group)).toEqual([
      'Being booked',
      'Preparing',
      'On the road',
      'On demo',
      'Coming back',
      'Coming back',
      'Finished',
      'Finished',
      'Finished',
    ])
    expect(choices.find((choice) => choice.value === 'A7')?.label).toBe('Declined (1)')
  })

  it('puts the desk’s next steps first', () => {
    const ordered = world().filter((item) => inTab(item, 'ship')).sort(deskOrder)
    expect(ordered[ordered.length - 1]?.facts.key).toBe('B2')
  })
})

describe('today, in one line', () => {
  it('says the collections, the dockets, the returns due and the delays, each a link', () => {
    const strip = todayStrip(world(), now)
    expect(strip.map((clause) => clause.text)).toEqual([
      'Blue Dart collects 1 tomorrow',
      '1 docket to send before the pickup',
      '1 return due within 15 days',
      '2 delayed, oldest 4 days',
    ])
    expect(strip.map((clause) => clause.tab)).toEqual(['ship', 'ship', 'demo', 'delayed'])
    expect(strip[3]?.red).toBe(true)
  })
})
