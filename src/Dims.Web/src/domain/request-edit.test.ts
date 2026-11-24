import { describe, expect, it } from 'vitest'
import type { RequestSummary } from '../api/client'
import { requestEditOf, requestFormOf, sendAgainProblem } from './request-edit'

const request = {
  remarks: 'For the gel doc demo',
  endUserLocation: null,
  plannedDemoDate: '2026-10-01T00:00:00.000Z',
  plannedReturnDate: '2026-10-20T00:00:00.000Z',
} as unknown as RequestSummary

describe('changing a request', () => {
  it('sends nothing when nothing moved', () => {
    expect(requestEditOf(request, requestFormOf(request))).toEqual({})
  })

  it('sends only what moved, and an emptied box clears the field', () => {
    const form = { ...requestFormOf(request), remarks: '', demoDate: '2026-10-02' }
    expect(requestEditOf(request, form)).toEqual({ remarks: null, demoDate: '2026-10-02' })
  })

  it('asks a resend to say what changed', () => {
    expect(sendAgainProblem(requestFormOf(request))).toContain('Say what you changed')
    expect(sendAgainProblem({ ...requestFormOf(request), changeNote: 'New dates' })).toBeNull()
  })
})
