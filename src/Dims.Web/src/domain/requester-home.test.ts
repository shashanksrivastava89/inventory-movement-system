/**
 * A requester's home (28-Sep-2026): six tiles, and a card per booking that
 * reads like an order -- the headline in the status word, one line of facts,
 * the buttons that are theirs. No leg status, case or challan reaches a card.
 */

import { describe, expect, it } from 'vitest'
import { booking, demoCase, leg, NOW } from './journey/fixtures'
import { cardOf, hasStatus, homeLine, homeOrder, inTile, requesterNext, requesterStatusChoices, tileSentence } from './requester-home'
import { requestorItems } from './requestor'

const now = new Date(NOW)
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()

function items() {
  const road = leg({ id: 'l1', status: 'DISPATCHED', dispatchedAt: days(-6), dispatchMode: 'AIR', carrierCode: 'BLUEDART', awbNumber: '7799 0012' })
  const soon = leg({ id: 'l2', status: 'INSTALLED', dispatchedAt: days(-60), deliveredAt: days(-58), installedAt: days(-57), legDueDate: days(9) })
  const cases = [demoCase({ id: 'c1' }, [road]), demoCase({ id: 'c2' }, [soon])]
  const requests = [
    booking({ id: 'r1', status: 'FULFILLED', demoCaseId: 'c1', createdAt: '2026-09-10T09:00:00Z' }),
    booking({ id: 'r2', status: 'FULFILLED', demoCaseId: 'c2', createdAt: '2026-07-10T09:00:00Z' }),
    booking({ id: 'r3', status: 'PENDING_APPROVAL', submittedAt: days(-3), createdAt: '2026-09-15T09:00:00Z' }),
    booking({ id: 'r4', status: 'DRAFT', submittedAt: null, createdAt: '2026-09-01T09:00:00Z' }),
  ]
  return requestorItems({ requests, cases, allowances: [{ name: 'Sales — Evaluation', legMaxDurationDays: 90 }], now })
}

describe('the tiles', () => {
  it('puts each booking under the tiles it belongs to, drafts under none', () => {
    const all = items()
    expect(all.filter((item) => inTile(item, 'action')).map((item) => item.requestId).sort()).toEqual(['r1', 'r2'])
    expect(all.filter((item) => inTile(item, 'approval')).map((item) => item.requestId)).toEqual(['r3'])
    expect(all.filter((item) => inTile(item, null)).map((item) => item.requestId)).not.toContain('r4')
  })

  it('says what is under each', () => {
    const all = items()
    expect(tileSentence('action', all, now)).toBe('confirm a delivery · finish a demo')
    expect(tileSentence('approval', all, now)).toBe('with Feargal Butala · 3 days')
    expect(tileSentence('demo', all, now)).toBe('nearest due back 29-Sep')
  })
})

describe('a card', () => {
  it('asks whether it arrived, with the answer a tap away', () => {
    const card = cardOf(items().find((item) => item.requestId === 'r1')!, now)
    expect(card.headline).toBe('Expected 16-Sep — did it arrive?')
    expect(card.sub).toContain('Blue Dart · AWB 7799 0012')
    expect(card.primary).toEqual({ label: 'Yes, it arrived', act: 'deliver' })
    expect(card.secondary).toEqual({ label: 'Not yet', act: 'notyet' })
    expect(card.tone).toBe('y')
  })

  it('says when a demo is due back and offers the two ways through', () => {
    const card = cardOf(items().find((item) => item.requestId === 'r2')!, now)
    expect(card.headline).toBe('Due back 29-Sep · 9 days')
    expect(card.primary?.act).toBe('finish')
    expect(card.secondary?.act).toBe('time')
  })

  it('names who an approval waits on and for how long, with nothing to press', () => {
    const card = cardOf(items().find((item) => item.requestId === 'r3')!, now)
    expect(card.headline).toBe('Awaiting approval · with Feargal Butala · 3 days')
    expect(card.primary).toBeNull()
    expect(card.tone).toBe('b')
  })

  it('never says a leg status, a case or a challan', () => {
    for (const item of items().filter((one) => inTile(one, null))) {
      const card = cardOf(item, now)
      expect(`${card.headline} ${card.sub}`).not.toMatch(/CASE-|DEMO\/|DISPATCHED|INSTALLED|challan/i)
    }
  })
})

describe('the order and the greeting', () => {
  it('puts their steps first, then the newest', () => {
    const ordered = items().filter((item) => inTile(item, null)).sort(homeOrder).map((item) => item.requestId)
    expect(ordered).toEqual(['r1', 'r2', 'r3'])
  })

  it('greets them by name and says how many need them', () => {
    expect(homeLine('Arjun Pike', items())).toBe('Arjun, here is where each of your demo instruments is. 2 need something from you.')
  })
})

/*
 * 29-Sep-2026: their home and All your requests are one table, as the desk's
 * two are -- the same columns, the same Status filter, the same card.
 */
describe('their two tables', () => {
  it('filters by the status words, in the order a booking meets them, under the phases', () => {
    expect(requesterStatusChoices(items())).toEqual([
      { value: 'Draft', label: 'Draft (1)', group: 'Being booked' },
      { value: 'Awaiting approval', label: 'Awaiting approval (1)', group: 'Being booked' },
      { value: 'Delivery not confirmed', label: 'Delivery not confirmed (1)', group: 'On the road' },
      { value: 'Due back', label: 'Due back (1)', group: 'On demo' },
    ])
  })

  it('offers four steps that say one word as one choice, and matches a dated status by its word', () => {
    const out = (id: string) =>
      demoCase({ id }, [leg({ id: `l-${id}`, status: 'APPROVED', challanNumber: null })])
    const found = requestorItems({
      requests: ['a', 'b'].map((id) => booking({ id: `r-${id}`, status: 'FULFILLED', demoCaseId: id })),
      cases: [out('a'), out('b')],
      allowances: [],
      now,
    })
    const choices = requesterStatusChoices(found)
    expect(choices.map((choice) => choice.value)).toEqual(['Preparing for dispatch'])
    expect(choices[0]?.label).toBe('Preparing for dispatch (2)')
    const due = items().find((item) => item.requestId === 'r2')!
    expect(due.facts.status).not.toBe('Due back')
    expect(hasStatus(due, 'Due back')).toBe(true)
  })

  it('says their next step as their button says it, else who it waits on', () => {
    const all = items()
    const next = (id: string) => {
      const item = all.find((one) => one.requestId === id)!
      return requesterNext(item, cardOf(item, now))
    }
    expect(next('r1')).toBe('Yes, it arrived')
    expect(next('r3')).toBe('Waiting on Feargal Butala · 3 days')
    expect(next('r4')).toBe('Finish and submit')
  })

  it('gives a draft its one step, opened where it stopped', () => {
    const card = cardOf(items().find((item) => item.requestId === 'r4')!, now)
    expect(card.primary).toEqual({ label: 'Finish and submit', act: 'edit' })
  })

  it('says a unit is home in their words, never the desk’s GRN', () => {
    const home = demoCase({ id: 'c9' }, [
      leg({ id: 'l9', status: 'RECEIVED', dispatchedAt: days(-90), deliveredAt: days(-88) }),
      leg({ id: 'l10', direction: 'RETURN', legSequence: 2, status: 'GRN_RECORDED', grnRecordedAt: days(-1) }),
    ])
    const [item] = requestorItems({
      requests: [booking({ id: 'r9', status: 'FULFILLED', demoCaseId: 'c9' })],
      cases: [home],
      allowances: [],
      now,
    })
    const card = cardOf(item!, now)
    expect(`${card.headline} ${card.sub} ${requesterNext(item!, card)}`).not.toMatch(/GRN|case to close|challan/i)
  })
})
