/**
 * These numbers get quoted at people, so the arithmetic is pinned — including
 * the awkward cases, which are the ones a dashboard usually lies about.
 */

import { describe, expect, it } from 'vitest'
import {
  headline,
  itemUtilization,
  spread,
  stageSpans,
  stuckAt,
  type CaseTimeline,
  type UtilizationLeg,
} from './stage-times'

const D = (iso: string) => new Date(iso)

/** A case that went the whole way, with a day or two at each step. */
const walked: CaseTimeline = {
  caseId: 'c1',
  caseRef: 'CASE-2026-0001',
  instrument: 'D-100',
  requestor: 'Arjun Pike',
  currentStatus: 'CLOSED',
  submittedAt: D('2026-07-01T09:00:00Z'),
  routedAt: D('2026-07-02T09:00:00Z'),
  decidedAt: D('2026-07-03T09:00:00Z'),
  docketSentAt: D('2026-07-04T09:00:00Z'),
  dispatchedAt: D('2026-07-05T09:00:00Z'),
  deliveredAt: D('2026-07-08T09:00:00Z'),
  installedAt: D('2026-07-10T09:00:00Z'),
  releasedAt: D('2026-08-09T09:00:00Z'),
  returnRaisedAt: D('2026-08-11T09:00:00Z'),
  returnDispatchedAt: D('2026-08-14T09:00:00Z'),
  grnAt: D('2026-08-17T09:00:00Z'),
  closedAt: D('2026-08-18T09:00:00Z'),
}

describe('where the days go', () => {
  it('measures each stage between the two stamps that bound it', () => {
    const spans = stageSpans(walked)
    const byKey = new Map(spans.map((s) => [s.key, s.days]))
    expect(byKey.get('TO_REVIEW')).toBe(1)
    expect(byKey.get('IN_TRANSIT')).toBe(3)
    expect(byKey.get('TO_INSTALL')).toBe(2)
    expect(byKey.get('IN_DEMO')).toBe(30)
    expect(spans.every((s) => !s.outOfOrder)).toBe(true)
  })

  /**
   * The distinction the whole file exists for: a stage a case never reached is
   * absent, not zero. Averaging unreached stages as instant is how a dashboard
   * reports that everything is fine.
   */
  it('leaves out stages a case never reached, rather than calling them instant', () => {
    const midway: CaseTimeline = {
      ...walked,
      currentStatus: 'DISPATCHED',
      deliveredAt: null,
      installedAt: null,
      releasedAt: null,
      returnRaisedAt: null,
      returnDispatchedAt: null,
      grnAt: null,
      closedAt: null,
    }
    const keys = stageSpans(midway).map((s) => s.key)
    expect(keys).toContain('TO_PICKUP')
    expect(keys).not.toContain('IN_TRANSIT')
    expect(keys).not.toContain('TO_INSTALL')
  })

  /**
   * Recorded dates are editable and backdated on purpose, so two stamps can
   * genuinely arrive in the wrong order. That is a data question, not a stage
   * that took negative time.
   */
  it('clamps a backwards interval to zero and says it is backwards', () => {
    const backwards: CaseTimeline = { ...walked, deliveredAt: D('2026-07-04T09:00:00Z') }
    const transit = stageSpans(backwards).find((s) => s.key === 'IN_TRANSIT')
    expect(transit?.days).toBe(0)
    expect(transit?.outOfOrder).toBe(true)
  })

  describe('what a case is waiting on now', () => {
    it('names the first stage that started and has not finished, and who owns it', () => {
      const waiting: CaseTimeline = {
        ...walked,
        currentStatus: 'DELIVERED',
        installedAt: null,
        releasedAt: null,
        returnRaisedAt: null,
        returnDispatchedAt: null,
        grnAt: null,
        closedAt: null,
      }
      const stuck = stuckAt(waiting, D('2026-07-15T09:00:00Z'))
      expect(stuck?.key).toBe('TO_INSTALL')
      // Before the instrument works, the urgency is Sales Admin's — the
      // requestor has a customer in front of them.
      expect(stuck?.owner).toBe('SALES_ADMIN')
      expect(stuck?.days).toBe(7)
    })

    it('says nothing about a case that is finished or has not started', () => {
      expect(stuckAt(walked, D('2026-09-01T00:00:00Z'))).toBeNull()
      const unstarted: CaseTimeline = { ...walked, submittedAt: null, routedAt: null, decidedAt: null, docketSentAt: null, dispatchedAt: null, deliveredAt: null, installedAt: null, releasedAt: null, returnRaisedAt: null, returnDispatchedAt: null, grnAt: null, closedAt: null }
      expect(stuckAt(unstarted, D('2026-09-01T00:00:00Z'))).toBeNull()
    })
  })

  describe('the middle and the tail', () => {
    it('reports both, because the tail is what hurts', () => {
      const s = spread([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])
      expect(s.n).toBe(10)
      expect(s.p50).toBe(5)
      expect(s.p90).toBe(9)
      expect(s.worst).toBe(100)
    })

    it('says nothing rather than zero when it has nothing to measure', () => {
      expect(spread([])).toEqual({ n: 0, p50: null, p90: null, worst: null })
    })

    /**
     * Headlines are measured end to end rather than by summing stages, so a
     * case that skipped one still counts — and those are the interesting cases.
     */
    it('measures a headline end to end, skipped stages and all', () => {
      const plugAndPlay: CaseTimeline = { ...walked, deliveredAt: null }
      const booked = headline([walked, plugAndPlay], 'submittedAt', 'installedAt')
      expect(booked.n).toBe(2)
      expect(booked.p50).toBe(9)
    })
  })
})

describe('what an instrument did with its year', () => {
  const forward = (over: Partial<UtilizationLeg> = {}): UtilizationLeg => ({
    direction: 'FORWARD',
    dispatchedAt: D('2026-01-01T00:00:00Z'),
    deliveredAt: D('2026-01-04T00:00:00Z'),
    installedAt: D('2026-01-05T00:00:00Z'),
    deInstalledAt: null,
    releasedAt: D('2026-02-04T00:00:00Z'),
    grnRecordedAt: null,
    ...over,
  })

  it('splits the time into working, travelling and idle', () => {
    const now = D('2026-03-02T00:00:00Z') // 60 days after the first dispatch
    const u = itemUtilization(
      [forward(), { direction: 'RETURN', dispatchedAt: D('2026-02-06T00:00:00Z'), deliveredAt: null, installedAt: null, deInstalledAt: null, releasedAt: null, grnRecordedAt: D('2026-02-09T00:00:00Z') }],
      now,
    )
    expect(Math.round(u.observedDays)).toBe(60)
    expect(Math.round(u.inUseDays)).toBe(30) // 5 Jan → 4 Feb
    expect(Math.round(u.onRoadDays)).toBe(6) // 3 out, 3 back
    expect(Math.round(u.idleDays)).toBe(24)
    expect(u.utilisation).toBeCloseTo(0.5, 2)
  })

  /**
   * The units worth finding. Counting them as "no data" is how an instrument
   * sits in a cupboard for a year without anybody noticing.
   */
  it('reports a unit that has never moved as never moved, not as busy', () => {
    const u = itemUtilization([], D('2026-03-01T00:00:00Z'))
    expect(u.utilisation).toBeNull()
    expect(u.observedDays).toBe(0)
    expect(u.inUseDays).toBe(0)
  })

  it('stops the clock at whichever end of the demo was recorded first', () => {
    // Unplugged on 20 Jan, declared finished on 4 Feb: it was not in use for
    // the fortnight in between, whatever the release date says.
    const u = itemUtilization([forward({ deInstalledAt: D('2026-01-20T00:00:00Z') })], D('2026-02-14T00:00:00Z'))
    expect(Math.round(u.inUseDays)).toBe(15)
  })

  it('never claims an instrument was busier than the time it has existed', () => {
    // Two overlapping legs on one unit — a data problem, but a utilisation
    // over 100% would be a bug wearing a number.
    const u = itemUtilization([forward(), forward()], D('2026-02-05T00:00:00Z'))
    expect(u.utilisation).toBeLessThanOrEqual(1)
    expect(u.idleDays).toBeGreaterThanOrEqual(0)
  })

  /**
   * The bug the live data caught: a leg dispatched and never marked delivered
   * counted as a two-hundred-day courier journey, while the same instrument
   * counted as installed and working for the same two hundred days. Both buckets
   * filled the whole window and the fleet reported 97% utilisation.
   *
   * Being installed at a customer is the more specific claim, so it wins the
   * overlap; and a forward leg with no delivery recorded is capped by its own
   * installation, because an instrument that got installed had plainly arrived.
   */
  it('does not have an instrument in a van and at a customer at the same time', () => {
    const noDeliveryRecorded = forward({ deliveredAt: null, releasedAt: null })
    const u = itemUtilization([noDeliveryRecorded], D('2026-07-01T00:00:00Z'))

    expect(u.inUseDays + u.onRoadDays).toBeLessThanOrEqual(u.observedDays + 0.001)
    // Four days in the van (1 Jan → 5 Jan, capped by the installation), and the
    // rest of the window installed and working.
    expect(Math.round(u.onRoadDays)).toBe(4)
    expect(u.utilisation).toBeLessThanOrEqual(1)
  })

  it('adds up: working plus travelling plus idle is the whole window', () => {
    const u = itemUtilization(
      [
        forward(),
        {
          direction: 'RETURN',
          dispatchedAt: D('2026-02-06T00:00:00Z'),
          deliveredAt: null,
          installedAt: null,
          deInstalledAt: null,
          releasedAt: null,
          grnRecordedAt: D('2026-02-09T00:00:00Z'),
        },
      ],
      D('2026-03-02T00:00:00Z'),
    )
    expect(u.inUseDays + u.onRoadDays + u.idleDays).toBeCloseTo(u.observedDays, 5)
  })

  it('counts an instrument still at a customer as in use up to now', () => {
    const u = itemUtilization([forward({ releasedAt: null })], D('2026-02-04T00:00:00Z'))
    expect(Math.round(u.inUseDays)).toBe(30)
  })
})

describe('the FAS cross-check', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 8, n))
  const base = { caseId: 'c', caseRef: 'CASE-1', instrument: 'D-100', requestor: 'Jairaj Ware', currentStatus: 'OPEN' }

  it('is a stage of its own, owned by the reviewer, and the desk counts from when it passed', () => {
    const spans = stageSpans({ ...base, submittedAt: day(1), crossCheckedAt: day(3), deskReachedAt: day(3), routedAt: day(4) })
    const cross = spans.find((span) => span.key === 'TO_CROSS_CHECK')
    const desk = spans.find((span) => span.key === 'TO_REVIEW')
    expect({ owner: cross?.owner, days: cross?.days }).toEqual({ owner: 'REVIEWER', days: 2 })
    expect(desk?.days).toBe(1)
  })

  it('is not a stage at all for a request routed without one', () => {
    const spans = stageSpans({ ...base, submittedAt: day(1), routedAt: day(4) })
    expect(spans.some((span) => span.key === 'TO_CROSS_CHECK')).toBe(false)
    expect(spans.find((span) => span.key === 'TO_REVIEW')?.days).toBe(3)
    expect(stuckAt({ ...base, submittedAt: day(1) }, day(2))?.key).toBe('TO_REVIEW')
  })

  it('is where a request waiting on its reviewer is stuck', () => {
    expect(stuckAt({ ...base, submittedAt: day(1), crossCheckedAt: null }, day(5))).toMatchObject({
      key: 'TO_CROSS_CHECK',
      owner: 'REVIEWER',
      days: 4,
    })
  })
})
