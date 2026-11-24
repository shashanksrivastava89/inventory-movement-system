/**
 * The words (28-Sep-2026): one status per stage, the same for both readers,
 * with the next step for whoever takes it and the colour of whose move it is.
 */

import { describe, expect, it } from 'vitest'
import { booking, demoCase, leg, NOW, returnLeg } from './journey/fixtures'
import { shortDay, stageOfLeg, stageOfRequest, toneFor, waitLine } from './stage'

const now = new Date(NOW)
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()

describe('a booking that is not a movement yet', () => {
  it('is awaiting review, and the review is the desk’s', () => {
    const facts = stageOfRequest(booking({ status: 'SUBMITTED' }), now, { allowanceDays: 90 })
    expect(facts).toMatchObject({ key: 'A4', status: 'Awaiting review', deskAct: 'Review', job: 'new' })
    expect(facts.detail).toBe('Sales — Evaluation · 90 days · 1 unit')
    expect(toneFor(facts, 'desk')).toBe('y')
    expect(toneFor(facts, 'requester')).toBe('b')
  })

  it('waits on its approver, and turns red past two days for the desk only', () => {
    const fresh = stageOfRequest(booking({ status: 'PENDING_APPROVAL', submittedAt: days(-1) }), now)
    expect(fresh).toMatchObject({ key: 'A6', status: 'Awaiting approval', waitsOn: 'Feargal Butala', late: false })
    expect(waitLine(fresh, 'desk')).toBe('Waiting on Feargal Butala · 1 day')
    const today = stageOfRequest(booking({ status: 'PENDING_APPROVAL', submittedAt: now.toISOString() }), now)
    expect(waitLine(today, 'desk')).toBe('Waiting on Feargal Butala · since today')
    const slow = stageOfRequest(booking({ status: 'PENDING_APPROVAL', submittedAt: days(-3) }), now)
    expect(slow.late).toBe(true)
    expect(toneFor(slow, 'desk')).toBe('r')
    expect(toneFor(slow, 'requester')).toBe('b')
  })

  it('says a cross-check, a send-back, a refusal and a withdrawal in their own words', () => {
    expect(stageOfRequest(booking({ status: 'IN_REVIEW' }), now).status).toBe('Awaiting cross-check')
    expect(stageOfRequest(booking({ status: 'RETURNED' }), now)).toMatchObject({ key: 'A3', requesterAct: 'Edit and resubmit' })
    expect(toneFor(stageOfRequest(booking({ status: 'REJECTED' }), now), 'desk')).toBe('g')
    expect(stageOfRequest(booking({ status: 'WITHDRAWN' }), now)).toMatchObject({ key: 'A8', status: 'Cancelled', job: 'done' })
  })
})

describe('getting it out', () => {
  const one = (over = {}) => demoCase({}, [leg(over)])

  it('starts with the pickup request, the desk’s next step', () => {
    const facts = stageOfLeg(leg(), one(), { now })
    expect(facts).toMatchObject({ key: 'B1', status: 'Preparing for dispatch', deskAct: 'Send the pickup request', job: 'ship' })
  })

  it('waits on the carrier for a token, then asks for the request again', () => {
    const asked = { pickupRequestedAt: days(-1), carrierCode: 'BLUEDART' }
    const facts = stageOfLeg(leg(asked), one(asked), { now })
    expect(facts).toMatchObject({ key: 'B2', deskAct: null, late: false, detail: 'pickup requested · token awaited' })
    expect(waitLine(facts, 'desk')).toBe('Waiting on Blue Dart · 1 day')
    const late = { pickupRequestedAt: days(-4), carrierCode: 'BLUEDART' }
    expect(stageOfLeg(leg(late), one(late), { now })).toMatchObject({ late: true, deskAct: 'Send the pickup request again' })
  })

  it('asks for the e-way bill, then the docket, in the order the gates fire', () => {
    const booked = { pickupRequestedAt: days(-2), carrierCode: 'BLUEDART', carrierToken: 'BD-1', pickupBookedAt: days(-1), status: 'PICKUP_BOOKED' }
    expect(stageOfLeg(leg({ ...booked, ewayBillRequired: true }), one(), { now })).toMatchObject({ key: 'B3', deskAct: 'Record the e-way bill' })
    expect(stageOfLeg(leg(booked), one(), { now })).toMatchObject({ key: 'B4', deskAct: 'Send the docket' })
  })

  it('names the carrier and the day it collects once the docket has gone', () => {
    const ready = { carrierCode: 'BLUEDART', carrierToken: 'BD-1', status: 'PICKUP_BOOKED', docketSentAt: days(-1), pickupDate: '2026-09-22T12:00:00Z' }
    const facts = stageOfLeg(leg(ready), one(), { now })
    expect(facts).toMatchObject({ key: 'B5', status: 'Pickup scheduled · Blue Dart, 22-Sep', deskAct: 'Record the dispatch' })
    expect(facts.when).toBe('Blue Dart collects 22-Sep')
  })

  it('on the way home, waits on the holder to hand it over', () => {
    const home = returnLeg({ status: 'PICKUP_BOOKED', challanNumber: 'RET/001/26', carrierCode: 'BLUEDART', carrierToken: 'BD-2', docketSentAt: days(-1) })
    const facts = stageOfLeg(home, demoCase({}, [leg({ status: 'RETURN_LEG_RAISED' }), home]), { now })
    expect(facts).toMatchObject({ key: 'B5', homeward: true, requesterAct: 'Hand over to the courier', job: 'ret' })
    expect(toneFor(facts, 'requester')).toBe('y')
  })
})

describe('on the road and with the customer', () => {
  it('is in transit until it should have arrived, then asks whether it did', () => {
    const out = leg({ status: 'DISPATCHED', dispatchedAt: days(-1), dispatchMode: 'AIR', carrierCode: 'BLUEDART' })
    expect(stageOfLeg(out, demoCase({}, [out]), { now })).toMatchObject({ key: 'C1', status: 'In transit' })
    const late = leg({ status: 'DISPATCHED', dispatchedAt: days(-6), dispatchMode: 'AIR' })
    const facts = stageOfLeg(late, demoCase({}, [late]), { now })
    expect(facts).toMatchObject({ key: 'C2', status: 'Delivery not confirmed', deskAct: 'Ask if it arrived', requesterAct: 'Confirm the delivery' })
    expect(toneFor(facts, 'desk')).toBe('r')
    expect(toneFor(facts, 'requester')).toBe('y')
  })

  it('asks for the installation before the demo counts', () => {
    const there = leg({ status: 'DELIVERED', dispatchedAt: days(-5), deliveredAt: days(-2) })
    const facts = stageOfLeg(there, demoCase({}, [there]), { now })
    expect(facts).toMatchObject({ key: 'D1', status: 'Delivered', requesterAct: 'Record the installation', deskAct: null })
    expect(toneFor(facts, 'desk')).toBe('b')
  })

  it('is due back within fifteen days, overdue past it, and on demo before', () => {
    const installed = { status: 'INSTALLED', dispatchedAt: days(-40), deliveredAt: days(-38), installedAt: days(-37) }
    const soon = leg({ ...installed, legDueDate: days(10) })
    expect(stageOfLeg(soon, demoCase({}, [soon]), { now, allowanceDays: 45 })).toMatchObject({
      key: 'D3',
      deskAct: 'Arrange the return',
      requesterAct: 'Finish the demo',
      requesterMay: 'Request more time',
    })
    const over = leg({ ...installed, status: 'OVERDUE', legDueDate: days(-4) })
    const facts = stageOfLeg(over, demoCase({}, [over]), { now })
    expect(facts).toMatchObject({ key: 'D4', status: 'Overdue · 4 days', late: true })
    expect(toneFor(facts, 'requester')).toBe('r')
    const far = leg({ ...installed, legDueDate: days(40) })
    const calm = stageOfLeg(far, demoCase({}, [far]), { now, allowanceDays: 90 })
    expect(calm).toMatchObject({ key: 'D2', status: 'On demo', deskAct: null })
    expect(calm.detail).toBe('day 37 of 90 · nothing due')
    expect(toneFor(calm, 'desk')).toBe('g')
  })

  it('says more time is asked for while the approver decides', () => {
    const asked = leg({ status: 'OVERDUE', installedAt: days(-50), deliveredAt: days(-51), dispatchedAt: days(-53), legDueDate: days(-1), waitingExtension: { days: 14, askedAt: days(-1), waitingOn: 'Feargal Butala' } })
    expect(stageOfLeg(asked, demoCase({}, [asked]), { now })).toMatchObject({ key: 'D5', detail: '14 more days asked · with Feargal Butala' })
  })
})

describe('the demo over, and home', () => {
  it('is finished and the return is the desk’s to arrange', () => {
    const done = leg({ status: 'RELEASED', releasedAt: days(-1), deliveredAt: days(-20), dispatchedAt: days(-22), releaseNote: 'send it home' })
    const facts = stageOfLeg(done, demoCase({}, [done]), { now })
    expect(facts).toMatchObject({ key: 'E1', status: 'Demo finished', deskAct: 'Arrange the return', job: 'ret' })
    expect(facts.detail).toBe('return to arrange · "send it home"')
  })

  it('is on hold for a missing paper, from the engineer’s queue', () => {
    const back = returnLeg()
    const one = demoCase({ returnDocumentsMissing: [{ documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report for the de-installation' }] }, [leg({ status: 'RETURN_LEG_RAISED' }), back])
    expect(stageOfLeg(back, one, { now })).toMatchObject({ key: 'E3', status: 'Return on hold', waitsOn: 'Case Log India', requesterAct: 'Upload the paper' })
  })

  it('is returning once it has left for home, then received and closed', () => {
    const coming = returnLeg({ status: 'RETURN_IN_TRANSIT', dispatchedAt: days(-2), challanNumber: 'RET/001/26' })
    expect(stageOfLeg(coming, demoCase({}, [coming]), { now })).toMatchObject({ key: 'C3', status: 'Returning' })
    const received = returnLeg({ status: 'GRN_RECORDED', grnRecordedAt: days(-1) })
    expect(stageOfLeg(received, demoCase({}, [received]), { now })).toMatchObject({ key: 'F1', deskAct: 'Close the case' })
    const shut = stageOfLeg(received, demoCase({ status: 'CLOSED' }, [received]), { now })
    expect(shut.status).toBe('Closed')
    expect(toneFor(shut, 'desk')).toBe('k')
  })
})

describe('a day as a list says it', () => {
  it('drops the year this year and keeps it in another', () => {
    expect(shortDay('2026-10-10T12:00:00Z', now)).toBe('10-Oct')
    expect(shortDay('2027-01-05T12:00:00Z', now)).toBe('05-Jan-2027')
    expect(shortDay(null, now)).toBe('')
  })
})
