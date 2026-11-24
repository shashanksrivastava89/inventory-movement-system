/**
 * When an overrun demo may be given more time, and how much.
 */

import { describe, expect, it } from 'vitest'
import {
  extendedTo,
  extensionCap,
  extensionDays,
  extensionOffer,
  mayAskForExtension,
  refuseExtensionDate,
} from './extension'

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

const overrun = {
  legStatus: 'OVERDUE',
  clock: { started: true, overdue: true, dueDate: day('2026-09-10') },
  statutoryDueDate: day('2027-01-30'),
  autoReturnLeadDays: 10,
  returnBufferDays: 5,
  waitingExtension: false,
}

describe('whether it may be asked', () => {
  it('may, once the allowance is crossed', () => {
    const ask = mayAskForExtension(overrun)
    expect(ask).toEqual({ may: true, runsTo: day('2026-09-10'), latest: day('2027-01-20') })
  })

  it('may, when the clock says overdue before the hourly job has noticed', () => {
    expect(mayAskForExtension({ ...overrun, legStatus: 'IN_USE' }).may).toBe(true)
  })

  it('may not before the window opens, and says when it does', () => {
    const ask = mayAskForExtension({
      ...overrun,
      legStatus: 'IN_USE',
      clock: { ...overrun.clock, overdue: false, remainingDays: 20 },
    })
    expect(ask).toEqual({
      may: false,
      why: 'More time can be asked for from 15 days before the allowance ends, on 26-Aug-2026.',
    })
  })

  it('may inside the fifteen days before the allowance ends (28-Sep: "Due back" asks it)', () => {
    const ask = mayAskForExtension({
      ...overrun,
      legStatus: 'IN_USE',
      clock: { ...overrun.clock, overdue: false, remainingDays: 12 },
    })
    expect(ask.may).toBe(true)
  })

  it('may not before the demo has started', () => {
    const ask = mayAskForExtension({ ...overrun, legStatus: 'DISPATCHED' })
    expect(ask).toEqual({ may: false, why: 'The demo has not started yet, so there is nothing to extend.' })
  })

  it('may not once the demo has ended', () => {
    expect(mayAskForExtension({ ...overrun, legStatus: 'RELEASED' })).toEqual({
      may: false,
      why: 'This demo has ended, so there is nothing to extend.',
    })
  })

  it('may not while another is waiting', () => {
    expect(mayAskForExtension({ ...overrun, waitingExtension: true })).toEqual({
      may: false,
      why: 'An ask for more time is already waiting for a decision.',
    })
  })

  it('may not when the auto-return is already due before the demo ends', () => {
    const ask = mayAskForExtension({ ...overrun, statutoryDueDate: day('2026-09-15') })
    expect(ask).toEqual({ may: false, why: 'It cannot run any longer: DIMS raises the return itself on 05-Sep-2026.' })
  })
})

describe('how far it can go', () => {
  it('stops at the auto-return day, which comes before the return buffer', () => {
    expect(extensionCap(day('2027-01-30'), 10, 5)).toEqual(day('2027-01-20'))
  })

  it('stops at the buffer where that is the earlier wall', () => {
    expect(extensionCap(day('2027-01-30'), 3, 5)).toEqual(day('2027-01-25'))
  })

  it('refuses a date past the wall, and says where the wall is', () => {
    expect(refuseExtensionDate(day('2027-01-21'), day('2026-09-10'), day('2027-01-20'), day('2026-09-20'))).toBe(
      'The latest it can run to is 20-Jan-2027 — DIMS raises the return itself after that.',
    )
  })

  it('refuses a date that is not after the one it runs to now', () => {
    expect(refuseExtensionDate(day('2026-09-25'), day('2026-09-30'), day('2027-01-20'), day('2026-09-20'))).toBe(
      'The new date has to be after the one it runs to now, 30-Sep-2026.',
    )
  })

  it('refuses a date in the past', () => {
    expect(refuseExtensionDate(day('2026-09-19'), day('2026-09-10'), day('2027-01-20'), day('2026-09-20'))).toBe(
      'The new date has to be in the future.',
    )
  })

  it('takes a date inside both walls', () => {
    expect(refuseExtensionDate(day('2026-10-10'), day('2026-09-10'), day('2027-01-20'), day('2026-09-20'))).toBeNull()
  })
})

describe('what is kept', () => {
  it('is days, counted from the day it runs to now', () => {
    expect(extensionDays(day('2026-09-10'), day('2026-10-10'))).toBe(30)
  })
})

describe('what a movement page says about it', () => {
  const running = { ...overrun, on: true, direction: 'FORWARD' }

  it('says nothing while the matrix is switched off', () => {
    expect(extensionOffer({ ...running, on: false })).toBeNull()
  })

  it('says nothing on the way home, or outside a running demo', () => {
    expect(extensionOffer({ ...running, direction: 'RETURN' })).toBeNull()
    expect(extensionOffer({ ...running, legStatus: 'DISPATCHED' })).toBeNull()
    expect(extensionOffer({ ...running, legStatus: 'RELEASED' })).toBeNull()
  })

  it('always answers while the demo runs, with the day it opens before it does', () => {
    const early = extensionOffer({ ...running, legStatus: 'INSTALLED', clock: { ...overrun.clock, overdue: false } })
    expect(early).toEqual({ may: false, why: expect.stringContaining('on 26-Aug-2026') })
    expect(extensionOffer(running)).toMatchObject({ may: true })
  })
})

describe('how far granted extensions let it run', () => {
  const granted = { status: 'GRANTED', askedTo: day('2026-11-01') }

  it('is nothing where none was granted', () => {
    expect(extendedTo({ legDueDate: day('2026-10-01'), extensions: [] })).toBeNull()
    expect(
      extendedTo({ legDueDate: day('2026-10-01'), extensions: [{ status: 'REFUSED', askedTo: day('2026-12-01') }] }),
    ).toBeNull()
  })

  it('is the movement’s own due date once there is one, because the days travel with the clock', () => {
    expect(extendedTo({ legDueDate: day('2026-11-04'), extensions: [granted] })).toEqual(day('2026-11-04'))
  })

  it('is the latest date granted where the demo clock was never written', () => {
    const later = { status: 'GRANTED', askedTo: day('2026-12-01') }
    expect(extendedTo({ legDueDate: null, extensions: [granted, later] })).toEqual(day('2026-12-01'))
  })
})
