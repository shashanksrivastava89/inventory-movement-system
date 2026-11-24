import { describe, expect, it } from 'vitest'
import type { RequestSummary } from '../api/client'
import { pendingOnwardLine, pendingOnwardOf, raisedSentence, whoHasIt } from './onward'
import { startWorthSaying } from './place'

const onward = (over: Partial<RequestSummary> = {}): RequestSummary =>
  ({
    id: 'req-18',
    requestRef: 'REQ-2026-00018',
    status: 'IN_REVIEW',
    isOnwardLeg: true,
    createdAt: '2026-09-23T22:00:50.030Z',
    city: null,
    shipTo: { name: 'AIIMS Patna', addressLines: null, city: 'Patna', state: 'Bihar', pincode: null, gstin: null, contactName: null, contactPhone: null },
    approver: null,
    currentStep: { taskId: 't', round: 1, level: 'REVIEW', status: 'PENDING', names: 'Kalpit Keary', since: null },
    ...over,
  }) as RequestSummary

describe('an onward move before it is a movement', () => {
  it('is found among the case’s bookings while it waits, and not once decided', () => {
    const first = onward({ id: 'req-17', requestRef: 'REQ-2026-00017', isOnwardLeg: false, status: 'FULFILLED' })
    expect(pendingOnwardOf([first, onward()])?.requestRef).toBe('REQ-2026-00018')
    expect(pendingOnwardOf([first, onward({ status: 'APPROVED' })])).toBeNull()
    expect(pendingOnwardOf([first, onward({ status: 'WITHDRAWN' })])).toBeNull()
    // A draft left by a failed submit counts: it is reopened or deleted, not stacked on.
    expect(pendingOnwardOf([onward({ status: 'DRAFT' })])?.status).toBe('DRAFT')
  })

  it('says where it is going and who has it', () => {
    expect(pendingOnwardLine(onward())).toBe('Going on to Patna · REQ-2026-00018 · with Kalpit Keary for a cross-check')
    expect(whoHasIt(onward({ status: 'DRAFT', currentStep: null }))).toBe('not sent yet')
    expect(whoHasIt(onward({ status: 'SUBMITTED', currentStep: null }))).toBe('with Sales Admin to review')
    expect(whoHasIt(onward({ currentStep: { taskId: 't', round: 1, level: 'APPROVE', status: 'PENDING', names: 'Feargal Butala', since: null } }))).toBe(
      'with Feargal Butala to approve',
    )
  })

  it('tells the desk what raising it did, not that it was sent', () => {
    expect(raisedSentence(onward())).toBe('Raised — REQ-2026-00018, with Kalpit Keary for a cross-check.')
  })
})

describe('where a movement starts, on a row', () => {
  it('says nothing for a first movement, which always leaves our warehouse', () => {
    expect(startWorthSaying({ direction: 'FORWARD', isOnward: false, fromCity: 'Chennai' })).toBeNull()
  })

  it('names the customer it leaves from, onward or home', () => {
    expect(startWorthSaying({ direction: 'FORWARD', isOnward: true, fromCity: 'Jodhpur' })).toBe('Jodhpur')
    expect(startWorthSaying({ direction: 'RETURN', isOnward: false, fromCity: 'New Delhi' })).toBe('New Delhi')
    expect(startWorthSaying(null)).toBeNull()
  })
})
