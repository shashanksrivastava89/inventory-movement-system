/**
 * The ladder, rung by rung.
 *
 * REQ-2026-00110 waited thirty days on a decision. The matrix said
 * `escalateAfterHours: 48`, and all that ever did was add the delegate to the
 * list of people *allowed* to act. Nobody was told, on day two or on day
 * thirty.
 */

import { describe, expect, it } from 'vitest'
import { approvalReminder, approvalStep, RUNGS } from './escalation'

const at = (day: number, hour = 9) => new Date(Date.UTC(2026, 8, day, hour, 0, 0))
const due = at(1)

describe('whether today is a day to ask again', () => {
  it('says nothing before it is due', () => {
    expect(approvalStep({ dueAt: at(5), lastToldAt: null, now: at(3) })).toBeNull()
  })

  it('asks the approver on the day it falls due', () => {
    const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(1, 14) })
    expect(step?.tell).toEqual(['APPROVER'])
    expect(step?.rung).toBe(1)
  })

  /**
   * An hourly job that notices an overdue approval twenty-four times a day is
   * a job that gets filtered to a folder.
   */
  it('does not ask twice in one day', () => {
    expect(approvalStep({ dueAt: due, lastToldAt: at(3, 6), now: at(3, 18) })).toBeNull()
  })

  it('asks again the next day', () => {
    expect(approvalStep({ dueAt: due, lastToldAt: at(3, 18), now: at(4, 6) })).not.toBeNull()
  })

  /** Midnight UTC is the boundary, not twenty-four hours. */
  it('treats a reminder at 23:00 and one at 01:00 as two days', () => {
    expect(approvalStep({ dueAt: due, lastToldAt: at(3, 23), now: at(4, 1) })).not.toBeNull()
  })
})

describe('who hears about it', () => {
  it('brings in the delegate after two days', () => {
    expect(approvalStep({ dueAt: due, lastToldAt: null, now: at(3) })?.tell).toEqual(['APPROVER', 'DELEGATE'])
  })

  it('brings in the desk after five', () => {
    expect(approvalStep({ dueAt: due, lastToldAt: null, now: at(6) })?.tell).toEqual([
      'APPROVER',
      'DELEGATE',
      'SALES_ADMIN',
    ])
  })

  /**
   * Each rung adds. Taking somebody off the list is how an escalation becomes
   * a way of quietly handing a problem to a stranger.
   */
  it('never takes anybody off the list', () => {
    let seen: readonly string[] = []
    for (let day = 1; day <= 40; day += 1) {
      const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(day) })
      if (!step) continue
      expect(`day ${day}: ${seen.every((one) => step.tell.includes(one as never))}`).toBe(`day ${day}: true`)
      seen = step.tell
    }
    expect(seen).toEqual(['APPROVER', 'DELEGATE', 'SALES_ADMIN'])
  })

  /** There is nobody above Sales Admin who would know what to do with it. */
  it('stops climbing once there is nowhere left to climb', () => {
    const day30 = approvalStep({ dueAt: due, lastToldAt: null, now: at(30) })
    expect(day30?.rung).toBe(RUNGS.length)
  })
})

describe('what it says', () => {
  const about = { requestRef: 'REQ-2026-00110', requestor: 'Jorja Dornan', instrument: 'GELIMAGER GO' }

  it('is a nudge on the first day', () => {
    const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(1, 14) })
    const said = approvalReminder(step!, about)
    expect(said.title).toBe('REQ-2026-00110 is waiting on you')
    expect(said.body).toContain('Jorja Dornan')
  })

  /* 29-Sep-2026: the delegate is named nowhere a person reads; whoever may decide it simply can. */
  it('says it is still waiting, and names no delegate', () => {
    const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(4) })
    const body = approvalReminder(step!, about).body
    expect(body).toContain('is still waiting on a decision')
    expect(body).not.toMatch(/delegate/i)
  })

  /** By this point the useful thing to say is that it has stopped. */
  it('says what has actually happened by the top of the ladder', () => {
    const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(30) })
    const said = approvalReminder(step!, about)
    expect(said.title).toContain('29 days')
    expect(said.body).toContain('not going to happen on its own')
  })

  it('counts a day as a day', () => {
    const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(2, 10) })
    expect(approvalReminder(step!, about).title).toContain('REQ-2026-00110')
    expect(approvalReminder(step!, about).body).toContain('a day')
  })

  it('never says nothing', () => {
    for (let day = 1; day <= 40; day += 1) {
      const step = approvalStep({ dueAt: due, lastToldAt: null, now: at(day) })
      if (!step) continue
      const said = approvalReminder(step, about)
      expect(`day ${day}: ${said.title.length > 10 && said.body.length > 30}`).toBe(`day ${day}: true`)
    }
  })
})
