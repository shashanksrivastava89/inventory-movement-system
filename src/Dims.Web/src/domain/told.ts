/**
 * What the requester is told, and when (28-Sep-2026).
 *
 * The mails are few and each asks one thing: "Shipped", "Has it arrived?",
 * "Is it installed?", "Due back" fifteen days before, seven days before and on
 * the day, then "Overdue" weekly with their manager copied from fourteen days
 * over, and "Pickup scheduled" when the trip home is booked. The API sends
 * them (`jobs.module.ts remindOnSchedule`) and records each one; this lays the
 * schedule out for a case -- what went, and what is coming -- so the desk can
 * see what the requester has already been asked before asking again.
 *
 * Pure (C-1). The rules are the API's `domain/reminders.ts`; the two are held
 * together by `told.test.ts`.
 */

import type { CaseSummary } from '../api/client'
import { demoEndedAt } from './journey-stops'
import { legsOf } from './journey/legs'
import { carrierName } from './journey/names'
import { arrivalExpected, DAY_MS } from './journey/time'
import { promiseOf } from './promise'
import { shortDay, type StageFacts } from './stage'

/** The mails, by the code the API records them under. */
export type ReminderRule =
  | 'SHIPPED'
  | 'HAS_IT_ARRIVED'
  | 'IS_IT_INSTALLED'
  | 'DUE_BACK_15'
  | 'DUE_BACK_7'
  | 'DUE_BACK_0'
  | 'OVERDUE'
  | 'PICKUP_SCHEDULED'

/** The offsets, in days, that the API's job reads too. */
export const REMINDER_DAYS = {
  arrivedAfterExpected: 2,
  installedAfterDelivery: 3,
  dueBackFirst: 15,
  dueBackSecond: 7,
  overdueEvery: 7,
  managerAfter: 14,
} as const

export interface ToldItem {
  readonly key: string
  readonly rule: ReminderRule
  readonly what: string
  readonly when: string
  readonly sent: boolean
}

export interface SentMail {
  readonly rule: string
  readonly at: string
}

const plus = (at: string | Date, days: number) => new Date(new Date(at).getTime() + days * DAY_MS)

/**
 * The schedule for one case: every mail that went, newest first, then the
 * ones still to come in the order they will. A milestone that passed before
 * the job existed, and so never went, is not claimed.
 */
export function toldSchedule(input: {
  readonly one: Pick<CaseSummary, 'legs' | 'requiresInstallation' | 'plannedReturnDate'>
  readonly facts: StageFacts
  readonly now?: Date | undefined
  readonly sent?: readonly SentMail[] | undefined
}): ToldItem[] {
  const now = input.now ?? new Date()
  const sent = input.sent ?? []
  const { forward, back } = legsOf(input.one)
  const day = (at: string | Date) => shortDay(at, now)
  const out: ToldItem[] = []
  const add = (rule: ReminderRule, what: string, at: Date | string | null, key = rule as string) => {
    if (!at) return
    const went = sent.find((mail) => mail.rule === rule)
    if (went) out.push({ key, rule, what, when: `${day(went.at)} · sent`, sent: true })
    else if (new Date(at).getTime() > now.getTime()) out.push({ key, rule, what, when: day(at), sent: false })
  }

  if (forward?.dispatchedAt) {
    const expected = arrivalExpected(forward, now)
    add('SHIPPED', `Shipped · arriving around ${expected ? day(expected.due) : '—'}`, forward.dispatchedAt)
    if (!forward.deliveredAt && expected) add('HAS_IT_ARRIVED', 'Has it arrived?', plus(expected.due, REMINDER_DAYS.arrivedAfterExpected))
    else if (sent.some((mail) => mail.rule === 'HAS_IT_ARRIVED')) add('HAS_IT_ARRIVED', 'Has it arrived?', forward.deliveredAt)
  }
  if (forward?.deliveredAt && input.one.requiresInstallation !== false) {
    if (!forward.installedAt) add('IS_IT_INSTALLED', 'Is it installed?', plus(forward.deliveredAt, REMINDER_DAYS.installedAfterDelivery))
    else if (sent.some((mail) => mail.rule === 'IS_IT_INSTALLED')) add('IS_IT_INSTALLED', 'Is it installed?', forward.installedAt)
  }

  // Once the demo has ended, nothing more is coming about bringing it back; what went stays listed.
  const over = !!demoEndedAt(input.one)
  const promise = forward ? promiseOf(forward, input.one, now) : null
  if (over) {
    for (const rule of ['DUE_BACK_15', 'DUE_BACK_7', 'DUE_BACK_0'] as const) {
      const went = sent.find((mail) => mail.rule === rule)
      if (went) out.push({ key: rule, rule, what: rule === 'DUE_BACK_0' ? 'Due back today' : `Due back · ${rule === 'DUE_BACK_15' ? 15 : 7} days`, when: `${day(went.at)} · sent`, sent: true })
    }
    for (const [i, mail] of sent.filter((one) => one.rule === 'OVERDUE').entries()) {
      out.push({ key: `OVERDUE:${i}`, rule: 'OVERDUE', what: 'Overdue · weekly', when: `${day(mail.at)} · sent`, sent: true })
    }
  } else if (promise) {
    const due = promise.dueDate
    add('DUE_BACK_15', `Due back ${day(due)} · 15 days`, plus(due, -REMINDER_DAYS.dueBackFirst))
    add('DUE_BACK_7', `Due back ${day(due)} · 7 days`, plus(due, -REMINDER_DAYS.dueBackSecond))
    add('DUE_BACK_0', 'Due back today', due)
    const overdue = sent.filter((mail) => mail.rule === 'OVERDUE')
    for (const [i, mail] of overdue.entries()) {
      out.push({ key: `OVERDUE:${i}`, rule: 'OVERDUE', what: 'Overdue · weekly', when: `${day(mail.at)} · sent`, sent: true })
    }
    if (!overdue.length || new Date(overdue[overdue.length - 1]?.at ?? 0).getTime() < now.getTime()) {
      const next = plus(due, REMINDER_DAYS.overdueEvery * (overdue.length + 1))
      if (next.getTime() > now.getTime()) {
        out.push({
          key: 'OVERDUE:next',
          rule: 'OVERDUE',
          what: `Overdue · weekly · manager copied at ${REMINDER_DAYS.managerAfter} days`,
          when: `from ${day(next)}`,
          sent: false,
        })
      }
    }
  }

  if (back?.carrierToken) {
    add('PICKUP_SCHEDULED', `Pickup scheduled · ${carrierName(back.carrierCode) || 'the carrier'}`, back.pickupBookedAt ?? back.challanDate)
  }

  // What went, newest first; then what is coming, soonest first.
  const went = out.filter((item) => item.sent).reverse()
  const coming = out.filter((item) => !item.sent)
  return [...went, ...coming]
}
