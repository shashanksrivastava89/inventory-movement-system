/**
 * What the requester is told, and when (28-Sep-2026). The API sends the
 * reminders (`domain/reminders.ts`); this lays the same schedule out on a
 * case. The two are held together here.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { demoCase, leg, NOW } from './journey/fixtures'
import { stageOfLeg } from './stage'
import { REMINDER_DAYS, toldSchedule } from './told'

const now = new Date(NOW)
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()

describe('the schedule on a case', () => {
  it('lays out the due-back reminders still to come', () => {
    const out = leg({ status: 'INSTALLED', dispatchedAt: days(-60), deliveredAt: days(-58), installedAt: days(-57), legDueDate: days(20) })
    const one = demoCase({}, [out])
    const told = toldSchedule({ one, facts: stageOfLeg(out, one, { now }), now })
    expect(told.map((item) => item.what)).toEqual([
      'Due back 10-Oct · 15 days',
      'Due back 10-Oct · 7 days',
      'Due back today',
      'Overdue · weekly · manager copied at 14 days',
    ])
    expect(told.map((item) => item.when)).toEqual(['25-Sep', '03-Oct', '10-Oct', 'from 17-Oct'])
  })

  it('says what went, newest first, and never claims one that did not', () => {
    const out = leg({ status: 'INSTALLED', dispatchedAt: days(-60), deliveredAt: days(-58), installedAt: days(-57), legDueDate: days(5) })
    const one = demoCase({}, [out])
    const told = toldSchedule({
      one,
      facts: stageOfLeg(out, one, { now }),
      now,
      sent: [{ rule: 'IS_IT_INSTALLED', at: days(-55) }, { rule: 'DUE_BACK_15', at: days(-10) }],
    })
    expect(told[0]).toMatchObject({ rule: 'DUE_BACK_15', sent: true, when: '10-Sep · sent' })
    expect(told.some((item) => item.rule === 'IS_IT_INSTALLED' && item.sent)).toBe(true)
    // Seven days out was 18-Sep, before this job ran: never sent, so never claimed.
    expect(told.find((item) => item.rule === 'DUE_BACK_7')).toBeUndefined()
    expect(told.find((item) => item.rule === 'DUE_BACK_0')).toMatchObject({ sent: false, when: '25-Sep' })
  })
})

describe('a demo that has ended', () => {
  it('keeps what went and promises nothing more about coming back', () => {
    const out = leg({ status: 'RELEASED', dispatchedAt: days(-60), deliveredAt: days(-58), installedAt: days(-57), releasedAt: days(-2), legDueDate: days(20) })
    const one = demoCase({}, [out])
    const told = toldSchedule({ one, facts: stageOfLeg(out, one, { now }), now, sent: [{ rule: 'DUE_BACK_15', at: days(-5) }] })
    expect(told.filter((item) => item.rule.startsWith('DUE_BACK') || item.rule === 'OVERDUE').map((item) => item.sent)).toEqual([true])
  })
})

describe('the same schedule as the API sends', () => {
  const source = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'reminders.ts'), 'utf8')
  it.each(Object.entries(REMINDER_DAYS))('keeps %s at %i days', (name, value) => {
    expect(source).toMatch(new RegExp(`${name}: ${value},`))
  })
})
