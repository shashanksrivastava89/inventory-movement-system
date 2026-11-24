/**
 * The reminder schedule (28-Sep-2026): each milestone once, only while it is
 * the latest of its kind, and never a month of them at once.
 */

import { describe, expect, it } from 'vitest'
import { audienceOf, dueReminders, owedBack, type ReminderCase, type ReminderLeg } from './reminders'
import { composeReminderMail } from './reminder-mail'

const NOW = new Date('2026-09-28T09:00:00Z')
const day = (n: number) => new Date(Date.UTC(2026, 8, 28 + n, 12))

function leg(over: Partial<ReminderLeg> = {}): ReminderLeg {
  return {
    id: 'leg-1',
    direction: 'FORWARD',
    status: 'INSTALLED',
    dispatchedAt: day(-40),
    dispatchMode: 'AIR',
    deliveredAt: day(-38),
    installedAt: day(-37),
    releasedAt: null,
    legDueDate: day(53),
    pickupBookedAt: null,
    grnRecordedAt: null,
    ...over,
  }
}

function one(legs: ReminderLeg[], over: Partial<ReminderCase> = {}): ReminderCase {
  return { caseId: 'case-1', open: true, requiresInstallation: true, plannedReturnDate: null, legs, ...over }
}

describe('what is due', () => {
  it('asks whether it arrived two days after it was expected, and not before', () => {
    const early = dueReminders(one([leg({ status: 'DISPATCHED', dispatchedAt: day(-1), deliveredAt: null, installedAt: null })]), NOW)
    expect(early.map((r) => r.rule)).toEqual(['SHIPPED'])
    const late = dueReminders(one([leg({ status: 'DISPATCHED', dispatchedAt: day(-5), deliveredAt: null, installedAt: null })]), NOW)
    expect(late.map((r) => r.rule)).toEqual(['HAS_IT_ARRIVED'])
  })

  it('asks for the installation three days after delivery, for a unit that installs', () => {
    const waiting = leg({ status: 'DELIVERED', deliveredAt: day(-4), installedAt: null })
    expect(dueReminders(one([waiting]), NOW).map((r) => r.rule)).toEqual(['IS_IT_INSTALLED'])
    expect(dueReminders(one([waiting], { requiresInstallation: false }), NOW)).toEqual([])
  })

  it('sends the latest due-back milestone only, keyed on its own day', () => {
    const fifteen = dueReminders(one([leg({ legDueDate: day(12) })]), NOW)
    expect(fifteen).toMatchObject([{ rule: 'DUE_BACK_15' }])
    expect(fifteen[0]?.scheduledFor.toISOString().slice(0, 10)).toBe('2026-09-25')
    expect(dueReminders(one([leg({ legDueDate: day(5) })]), NOW)).toMatchObject([{ rule: 'DUE_BACK_7' }])
    expect(dueReminders(one([leg({ legDueDate: day(0) })]), NOW)).toMatchObject([{ rule: 'DUE_BACK_0' }])
  })

  it('binds on the earlier of the date given and the allowance', () => {
    expect(owedBack({ plannedReturnDate: day(10) }, { legDueDate: day(30) })?.toISOString()).toBe(day(10).toISOString())
    expect(dueReminders(one([leg({ legDueDate: day(40) })], { plannedReturnDate: day(10) }), NOW)).toMatchObject([{ rule: 'DUE_BACK_15' }])
  })

  it('goes weekly once overdue, and copies the manager from fourteen days over', () => {
    expect(dueReminders(one([leg({ status: 'OVERDUE', legDueDate: day(-3) })]), NOW)).toEqual([])
    expect(dueReminders(one([leg({ status: 'OVERDUE', legDueDate: day(-8) })]), NOW)).toMatchObject([
      { rule: 'OVERDUE', daysOver: 8, copyManager: false },
    ])
    expect(dueReminders(one([leg({ status: 'OVERDUE', legDueDate: day(-15) })]), NOW)).toMatchObject([
      { rule: 'OVERDUE', daysOver: 15, copyManager: true },
    ])
  })

  it('says nothing about a demo already finished, or a case that is closed', () => {
    expect(dueReminders(one([leg({ status: 'RELEASED', releasedAt: day(-1), legDueDate: day(5) })]), NOW)).toEqual([])
    expect(dueReminders(one([leg({ legDueDate: day(5) })], { open: false }), NOW)).toEqual([])
  })

  it('tells the holder when the trip home is booked, and the desk when it is late', () => {
    const out = leg({ status: 'RETURN_LEG_RAISED' })
    const booked = leg({ id: 'leg-2', direction: 'RETURN', status: 'PICKUP_BOOKED', pickupBookedAt: day(-1), dispatchedAt: null })
    expect(dueReminders(one([out, booked]), NOW)).toMatchObject([{ rule: 'PICKUP_SCHEDULED', legId: 'leg-2' }])
    const slow = leg({ id: 'leg-2', direction: 'RETURN', status: 'RETURN_IN_TRANSIT', dispatchedAt: day(-8) })
    expect(dueReminders(one([out, slow]), NOW)).toMatchObject([{ rule: 'NOT_RECEIVED_YET' }])
    expect(audienceOf('NOT_RECEIVED_YET')).toEqual(['SALES_ADMIN'])
    expect(audienceOf('DUE_BACK_7')).toEqual(['REQUESTOR', 'SALES_ADMIN'])
  })

  it('does not send a milestone older than its cadence on a first run', () => {
    // Expected three weeks ago and never confirmed: a question that stale is the desk's, not a mail.
    const stale = leg({ status: 'DISPATCHED', dispatchedAt: day(-25), deliveredAt: null, installedAt: null })
    expect(dueReminders(one([stale]), NOW)).toEqual([])
  })
})

describe('what the mail says', () => {
  const base = {
    rule: 'DUE_BACK_15' as const,
    instrument: 'qCycler 96',
    serialNumber: '785BR12210',
    customer: 'Harbor Hospitals <Greams>',
    city: 'Chennai',
    address: 'Greams Road, Chennai',
    requestorName: 'Arjun Pike',
    requestId: 'req-1',
    caseRef: 'CASE-2026-0031',
    carrier: 'Blue Dart',
    awbNumber: null,
    purpose: 'Sales — Evaluation',
    allowanceDays: 90,
    dispatchedAt: day(-80),
    expectedAt: day(-78),
    deliveredAt: day(-78),
    installedAt: day(-77),
    dueAt: day(12),
    plannedReturnDate: day(22),
    pickupDate: null,
    baseUrl: 'https://dims.example',
    now: NOW,
  }

  it('says what is asked in the subject, and links each button to the sheet it names', () => {
    const mail = composeReminderMail(base)
    expect(mail.subject).toBe('Due back 10-Oct · qCycler 96 at Harbor Hospitals <Greams>, Chennai')
    expect(mail.body).toContain('Finished — collect it: https://dims.example/requests/req-1?do=finish')
    expect(mail.body).toContain('Request more time: https://dims.example/requests/req-1?do=time')
    expect(mail.html).toContain('Action needed · finish the demo, or request more time')
  })

  it('escapes every value it puts in the HTML', () => {
    const mail = composeReminderMail(base)
    expect(mail.html).toContain('Harbor Hospitals &lt;Greams&gt;')
    expect(mail.html).not.toContain('<Greams>')
  })

  it('carries no link where the deployment has no address', () => {
    const mail = composeReminderMail({ ...base, baseUrl: null })
    expect(mail.body).not.toContain('http')
    expect(mail.html).not.toContain('href=')
  })
})
