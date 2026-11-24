import { describe, expect, it } from 'vitest'
import { rollbackPlan, type RollbackFacts, type RollbackLeg } from './rollback'

const day = (iso: string) => new Date(`${iso}T12:00:00Z`)

const leg = (over: Partial<RollbackLeg> = {}): RollbackLeg => ({
  id: 'leg-1',
  legSequence: 1,
  direction: 'FORWARD',
  // Out of the Chennai demo room: a first movement.
  shipFromLocationId: 'loc-chennai',
  status: 'PICKUP_BOOKED',
  challanNumber: 'DEMO/005/26',
  demoRequestId: 'req-1',
  carrierCode: 'BLUEDART',
  carrierToken: 'BD-4411',
  awbNumber: '69218400461',
  ewayBillNumber: null,
  docketSentAt: day('2026-09-10'),
  dispatchedAt: null,
  deliveredAt: null,
  installedAt: null,
  workOrderNumber: null,
  legDueDate: null,
  releasedAt: null,
  deInstalledAt: null,
  createdAt: day('2026-09-01'),
  ...over,
})

const facts = (over: Partial<RollbackFacts> = {}, legOver: Partial<RollbackLeg> = {}): RollbackFacts => ({
  leg: leg(legOver),
  caseRef: 'CASE-2026-0005',
  caseOpen: true,
  installs: true,
  startedTheStatutoryClock: false,
  superseding: null,
  request: { status: 'APPROVED', approver: 'Feargal Butala' },
  waitingExtension: false,
  ...over,
})

const keys = (plan: ReturnType<typeof rollbackPlan>) => plan.targets.map((one) => one.key)
const target = (plan: ReturnType<typeof rollbackPlan>, key: string) => plan.targets.find((one) => one.key === key)!

describe('rolling a movement back', () => {
  it('offers every earlier stop on the rail, and nothing at or after where it stands', () => {
    expect(keys(rollbackPlan(facts()))).toEqual(['requested', 'approved'])
  })

  /*
   * The booking, taken off: the token, the waybill and the docket's place —
   * the docket itself stays on record, and the next one goes as a resend.
   */
  it('takes the booking off going back to the approval, and says what goes', () => {
    const approved = target(rollbackPlan(facts()), 'approved')
    expect(approved).toMatchObject({ may: true, apply: { status: 'CHALLAN_GENERATED', custody: 'COMMITTED' } })
    expect(approved.apply.clears).toEqual(expect.arrayContaining(['carrierToken', 'awbNumber', 'docketSentAt']))
    expect(approved.loses).toEqual([
      'The Blue Dart booking, token BD-4411.',
      'Waybill 69218400461.',
      'The docket sent 10-Sep-2026 stays on record; the next one goes as a resend.',
    ])
  })

  it('cancels the challan going back past the approval, and sends the booking back to its approver', () => {
    const requested = target(rollbackPlan(facts()), 'requested')
    expect(requested.apply).toMatchObject({ status: null, cancelsThisLeg: true, reopensTheRequest: true, custody: 'RESERVED' })
    expect(requested.loses.slice(0, 2)).toEqual([
      "This movement's challan, DEMO/005/26, is cancelled; its number is never used again.",
      'The booking goes back to Feargal Butala, and approving it again draws a new challan.',
    ])
  })

  it('never goes back past the first dispatch, which started the 180-day clock', () => {
    const plan = rollbackPlan(
      facts({ startedTheStatutoryClock: true }, { status: 'DELIVERED', dispatchedAt: day('2026-09-11'), deliveredAt: day('2026-09-13') }),
    )
    for (const key of ['requested', 'approved', 'pickup']) {
      expect(target(plan, key)).toMatchObject({
        may: false,
        why: 'The 180-day clock started when this left Chennai, and it never restarts.',
      })
    }
    expect(target(plan, 'picked')).toMatchObject({ may: true, apply: { status: 'DISPATCHED', custody: 'IN_TRANSIT_OUT' } })
  })

  it('undoes only the end of the demo, or the installation and its promise with it', () => {
    const released = facts(
      { startedTheStatutoryClock: true },
      {
        status: 'RELEASED',
        dispatchedAt: day('2026-09-11'),
        deliveredAt: day('2026-09-13'),
        installedAt: day('2026-09-14'),
        workOrderNumber: 'WO-88',
        legDueDate: day('2026-12-13'),
        releasedAt: day('2026-10-01'),
      },
    )
    const plan = rollbackPlan(released)
    const installed = target(plan, 'installed')
    expect(installed.apply).toMatchObject({ status: 'INSTALLED', stopsTheDemoClock: false })
    expect(installed.loses).toEqual(['The end of the demo on 01-Oct-2026.'])

    const delivered = target(plan, 'delivered')
    expect(delivered.apply).toMatchObject({ status: 'DELIVERED', stopsTheDemoClock: true })
    expect(delivered.loses).toEqual([
      'The installation on 14-Sep-2026, work order WO-88.',
      'The demo window, back by 13-Dec-2026; it starts again at the next installation.',
      'The end of the demo on 01-Oct-2026.',
    ])
  })

  it('has no installation stop for a unit nobody installs, and its clock ran from the arrival', () => {
    const plan = rollbackPlan(
      facts(
        { installs: false, startedTheStatutoryClock: true },
        { status: 'RELEASED', dispatchedAt: day('2026-09-11'), deliveredAt: day('2026-09-13'), legDueDate: day('2026-10-28'), releasedAt: day('2026-10-01') },
      ),
    )
    expect(keys(plan)).not.toContain('installed')
    expect(target(plan, 'delivered').apply.stopsTheDemoClock).toBe(false)
    expect(target(plan, 'picked').apply.stopsTheDemoClock).toBe(true)
  })

  describe('a movement handed on', () => {
    const handedOn = (moved: boolean) =>
      facts(
        {
          startedTheStatutoryClock: true,
          superseding: { id: 'leg-2', direction: 'RETURN', challanNumber: 'RET/001/26', createdAt: day('2026-10-02'), moved },
        },
        { status: 'RETURN_LEG_RAISED', dispatchedAt: day('2026-09-11'), deliveredAt: day('2026-09-13'), releasedAt: day('2026-10-01') },
      )

    it('cancels the return first, while it has not left', () => {
      const released = target(rollbackPlan(handedOn(false)), 'released')
      expect(released).toMatchObject({ may: true, apply: { cancelsSuperseding: true, status: 'RELEASED' } })
      expect(released.loses[0]).toBe('The return, challan RET/001/26, is cancelled; its number is never used again.')
    })

    it('refuses while the return is on the road: that one goes back first', () => {
      const plan = rollbackPlan(handedOn(true))
      expect(target(plan, 'released')).toMatchObject({ may: false, why: 'The trip home has already left. Roll that movement back first.' })
    })
  })

  /**
   * A first movement drawn again after a rollback cancelled the one before it
   * is the second leg by sequence and still leaves Chennai: its stops are a
   * first movement's, not an onward move's.
   */
  it('reads a first movement drawn again as a first movement, whatever its sequence', () => {
    const again = rollbackPlan(facts({}, { legSequence: 2 }))
    expect(keys(again)).toEqual(['requested', 'approved'])
  })

  it('takes the pickup request and the booking stamps back with the booking', () => {
    const plan = rollbackPlan(facts({}, { pickupRequestedAt: day('2026-09-08') }))
    expect(target(plan, 'approved').apply.clears).toEqual(expect.arrayContaining(['pickupRequestedAt', 'pickupBookedAt']))
    expect(target(plan, 'approved').loses).toContain(
      'The pickup request drawn 08-Sep-2026 stays on record; the next is drawn again.',
    )
  })

  describe('an onward move', () => {
    it('goes back past its own approval to the last customer, and past its dispatch', () => {
      const booked = rollbackPlan(facts({}, { legSequence: 2, shipFromLocationId: null }))
      expect(keys(booked)).toEqual(['released', 'challan'])
      // Not gone yet: its units never left the last customer's movement, so nothing is written.
      expect(target(booked, 'released').apply).toMatchObject({
        cancelsThisLeg: true,
        reopensTheRequest: true,
        custody: null,
        handsBack: false,
      })

      const away = rollbackPlan(
        facts({}, { legSequence: 2, shipFromLocationId: null, status: 'DELIVERED', dispatchedAt: day('2026-10-05'), deliveredAt: day('2026-10-07') }),
      )
      expect(target(away, 'pickup')).toMatchObject({ may: true, apply: { custody: 'AT_DESTINATION' } })
    })

    it('hands its units back to the last customer going back before it left, past its approval too', () => {
      const gone = rollbackPlan(
        facts({}, { legSequence: 2, shipFromLocationId: null, status: 'DISPATCHED', dispatchedAt: day('2026-10-05') }),
      )
      for (const key of ['released', 'challan', 'pickup']) {
        expect(target(gone, key)).toMatchObject({ may: true, apply: { custody: 'AT_DESTINATION', handsBack: true } })
      }
      expect(target(gone, 'released').apply.cancelsThisLeg).toBe(true)

      // Back to a stop after it left, its units are still on it.
      const there = rollbackPlan(
        facts({}, { legSequence: 2, shipFromLocationId: null, status: 'DELIVERED', dispatchedAt: day('2026-10-05'), deliveredAt: day('2026-10-07') }),
      )
      expect(target(there, 'picked').apply).toMatchObject({ custody: 'IN_TRANSIT_OUT', handsBack: false })
    })
  })

  it('never hands a first movement back: before it, its units were on no movement at all', () => {
    const plan = rollbackPlan(
      facts({ startedTheStatutoryClock: true }, { status: 'DELIVERED', dispatchedAt: day('2026-09-11'), deliveredAt: day('2026-09-13') }),
    )
    expect(plan.targets.filter((one) => one.apply.handsBack)).toEqual([])
  })

  describe('a return', () => {
    const home = (over: Partial<RollbackLeg>) => facts({}, { direction: 'RETURN', legSequence: 2, challanNumber: 'RET/001/26', ...over })

    it('goes back to its challan and its booking, and past the challan only by being cancelled', () => {
      const plan = rollbackPlan(home({ status: 'RETURN_IN_TRANSIT', dispatchedAt: day('2026-10-04') }))
      expect(keys(plan)).toEqual(['released', 'challan', 'pickup'])
      expect(target(plan, 'pickup').apply).toMatchObject({ status: 'PICKUP_BOOKED', clears: ['dispatchedAt', 'dispatchConfirmationRef'], custody: 'AT_DESTINATION' })
      expect(target(plan, 'released').apply).toMatchObject({ cancelsThisLeg: true, reopensTheRequest: false })
      expect(target(plan, 'released').loses[0]).toBe("This return's challan, RET/001/26, is cancelled; its number is never used again.")
    })

    it('hands its units back to the holder going back before it left, and writes nothing before it has', () => {
      const gone = rollbackPlan(home({ status: 'RETURN_IN_TRANSIT', dispatchedAt: day('2026-10-04') }))
      for (const key of ['released', 'challan', 'pickup']) {
        expect(target(gone, key).apply).toMatchObject({ custody: 'AT_DESTINATION', handsBack: true })
      }
      expect(target(rollbackPlan(home({ status: 'PICKUP_BOOKED' })), 'challan').apply).toMatchObject({
        custody: null,
        handsBack: false,
      })
    })

    it('offers only the cancellation while the challan is still to draw', () => {
      expect(keys(rollbackPlan(home({ status: 'RETURN_REQUESTED', challanNumber: null, carrierToken: null, awbNumber: null, docketSentAt: null })))).toEqual(['released'])
    })
  })

  it('refuses a movement that is home, cancelled, or on a closed case', () => {
    expect(rollbackPlan(facts({}, { status: 'GRN_RECORDED' })).why).toBe('It is home and its GRN is recorded. That is where a movement ends.')
    expect(rollbackPlan(facts({}, { status: 'CANCELLED' })).why).toContain('stays cancelled')
    expect(rollbackPlan(facts({ caseOpen: false })).why).toBe('CASE-2026-0005 is closed. A closed case is not reopened a stage at a time.')
  })

  it('goes back past an approval only where there was a booking, still as it was approved', () => {
    expect(target(rollbackPlan(facts({}, { demoRequestId: null })), 'requested').why).toBe(
      'This movement was not raised from a booking, so there is no approval to go back to.',
    )
    expect(target(rollbackPlan(facts({ request: { status: 'FULFILLED', approver: null } })), 'requested').may).toBe(false)
  })

  it('withdraws more time still waiting on a decision when the demo stops running', () => {
    const plan = rollbackPlan(
      facts(
        { waitingExtension: true, startedTheStatutoryClock: true },
        { status: 'OVERDUE', dispatchedAt: day('2026-06-01'), deliveredAt: day('2026-06-03'), installedAt: day('2026-06-04'), legDueDate: day('2026-09-02') },
      ),
    )
    expect(target(plan, 'delivered').loses).toContain('The request for more time, still waiting on a decision, is withdrawn.')
  })
})
