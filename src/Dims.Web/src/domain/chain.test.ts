import { describe, expect, it } from 'vitest'
import type { ChainStepRow } from '../api/client'
import { chainLines, correctionLine, decisionWord, isYes, stepState, waitingOn } from './chain'

const step = (over: Partial<ChainStepRow>): ChainStepRow => ({
  taskId: 't',
  level: 'REVIEW',
  status: 'PENDING',
  names: 'Beauden Ganga Kerlin',
  skipReason: null,
  since: null,
  decision: null,
  ...over,
})

describe('a chain, drawn', () => {
  it('names each step, its person and its state', () => {
    const lines = chainLines([
      step({ taskId: 'a', status: 'PASSED', decision: { decision: 'PASS', reason: null, by: 'Beauden Ganga Kerlin', at: '' } }),
      step({ taskId: 'b', level: 'DESK', status: 'SKIPPED', names: 'Jorja Dornan', skipReason: 'Raised by Jorja Dornan at the desk, and unchanged since.' }),
      step({ taskId: 'c', level: 'APPROVE', status: 'PENDING', names: 'Feargal Butala' }),
    ])
    expect(lines.map((line) => [line.level, line.who, line.word])).toEqual([
      ['FAS cross-check', 'Beauden Ganga Kerlin', 'Passed on'],
      ['Sales Admin', 'Jorja Dornan', 'Skipped'],
      ['Approval', 'Feargal Butala', 'Waiting'],
    ])
    expect(lines[1]?.note).toContain('unchanged since')
  })

  it('quotes what the person who sent it back said', () => {
    const [line] = chainLines([
      step({ status: 'SENT_BACK', decision: { decision: 'SEND_BACK', reason: 'Wrong instrument', by: 'Beauden', at: '' } }),
    ])
    expect(line).toMatchObject({ word: 'Sent back', tone: 'yellow', note: '“Wrong instrument”' })
  })

  it('never calls a step that was not reached approved', () => {
    expect(stepState({ status: 'WAITING', level: 'APPROVE' }).word).toBe('Next')
    expect(stepState({ status: 'CANCELLED', level: 'APPROVE' }).tone).toBe('grey')
  })
})

describe('what a request is waiting on', () => {
  it('says who, and for what', () => {
    const now = { taskId: 't', round: 1, status: 'PENDING', since: null }
    expect(waitingOn({ ...now, level: 'REVIEW', names: 'Beauden Ganga Kerlin' })).toBe(
      'With Beauden Ganga Kerlin for the FAS cross-check',
    )
    expect(waitingOn({ ...now, level: 'APPROVE', names: 'Feargal Butala' })).toBe('With Feargal Butala for approval')
    expect(waitingOn({ ...now, level: 'DESK', names: null })).toBe('With Sales Admin for the desk check')
    expect(waitingOn(null)).toBeNull()
  })
})

describe('a correction, as a line', () => {
  it('says the field, what it was and what it is now', () => {
    expect(correctionLine({ field: 'remarks', from: 'Old', to: 'New', by: 'Beauden', at: '' })).toBe(
      'Remarks: was “Old”, now “New”',
    )
    expect(correctionLine({ field: 'demoDate', from: null, to: '2026-10-01T00:00:00.000Z', by: 'Beauden', at: '' })).toBe(
      'Demo date: was nothing, now 2026-10-01',
    )
  })
})

describe('a decision, whichever step', () => {
  it('has a word for each of the four', () => {
    expect(['APPROVE', 'PASS', 'SEND_BACK', 'REJECT'].map((decision) => decisionWord({ decision }).word)).toEqual([
      'Approved',
      'Passed on',
      'Sent back',
      'Declined',
    ])
    expect(isYes({ decision: 'PASS' })).toBe(true)
    expect(isYes({ decision: 'SEND_BACK' })).toBe(false)
  })
})
