/**
 * The registry is prose that reaches real people, so it is tested like prose:
 * does every row say something, does it survive missing facts, and does it
 * never leak a placeholder into somebody's inbox.
 */

import { describe, expect, it } from 'vitest'
import {
  NOTIFICATIONS,
  composeNotification,
  subjectOf,
  type NotificationKind,
} from './notifications'

const KINDS = Object.keys(NOTIFICATIONS) as NotificationKind[]

describe('the notification registry', () => {
  it('has a row for every kind, with an audience and a channel', () => {
    for (const kind of KINDS) {
      const spec = NOTIFICATIONS[kind]
      expect(spec.audience.length, `${kind} tells nobody`).toBeGreaterThan(0)
      expect(spec.channels.length, `${kind} goes nowhere`).toBeGreaterThan(0)
    }
  })

  /**
   * The important one. A notification composed from an empty bag is what
   * happens when a caller forgets a fact, and the failure mode that matters is
   * not an exception — it is "undefined" or "null" arriving in a customer-facing
   * sentence.
   */
  it('says something sensible even when it is told nothing', () => {
    for (const kind of KINDS) {
      const { title, body } = composeNotification(kind, {})
      expect(title.length, `${kind} has an empty title`).toBeGreaterThan(0)
      expect(body.length, `${kind} has an empty body`).toBeGreaterThan(0)
      for (const leak of ['undefined', 'null', 'NaN', '[object']) {
        expect(title, `${kind} title leaks ${leak}`).not.toContain(leak)
        expect(body, `${kind} body leaks ${leak}`).not.toContain(leak)
      }
    }
  })

  it('prefers the reference somebody would actually search for', () => {
    const withRequest = composeNotification('REQUEST_SUBMITTED', { requestRef: 'REQ-2026-0007' })
    expect(withRequest.title).toContain('REQ-2026-0007')

    // No request ref: the case is the next best thing to name.
    const withCase = composeNotification('CASE_RED_ALERT', { caseRef: 'CASE-2026-0020', remainingDays: 12 })
    expect(withCase.title).toContain('CASE-2026-0020')
    expect(withCase.title).toContain('12 days')
  })

  it('uses the subject somebody already approved, when there is one', () => {
    const composed = composeNotification('APPROVAL_REQUESTED', {
      requestRef: 'REQ-2026-0007',
      subject: 'Approve: D-100 for AIIMS Delhi',
      body: 'The exact sentence the approver will read.',
    })
    expect(composed.title).toBe('Approve: D-100 for AIIMS Delhi')
  })

  /**
   * The composed mail carries the one-time approve and reject links. The mail
   * channel sends it byte for byte; the bell must never be handed it, because
   * a link in the app is a link in anybody's hands who can see the screen.
   */
  it('never puts the composed approval mail, and its links, in the bell', () => {
    const composed = composeNotification('APPROVAL_REQUESTED', {
      requestRef: 'REQ-2026-0007',
      body: 'Approve: https://dims.example/approve?token=secret&decision=APPROVE',
    })
    expect(composed.body).not.toContain('token=')
    expect(composed.body).toContain('REQ-2026-0007 is waiting on your decision')
  })

  it('says one day and two days, not 1 days', () => {
    expect(composeNotification('LEG_REMINDER', { elapsedDays: 1 }).body).toContain('1 day since')
    expect(composeNotification('LEG_REMINDER', { elapsedDays: 2 }).body).toContain('2 days since')
  })

  it('tells the two halves of a decision apart', () => {
    const approved = composeNotification('APPROVAL_DECIDED', {
      requestRef: 'REQ-1',
      decision: 'APPROVE',
      challanNumber: 'DEMO/014/26',
    })
    expect(approved.title).toContain('approved')
    expect(approved.body).toContain('DEMO/014/26')

    const rejected = composeNotification('APPROVAL_DECIDED', {
      requestRef: 'REQ-1',
      decision: 'REJECT',
      reason: 'No signed agreement',
    })
    expect(rejected.title).toContain('declined')
    expect(rejected.body).toContain('No signed agreement')
    expect(rejected.body).not.toContain('challan')
  })

  /**
   * The blocker arrives as a whole sentence — it is the refusal the challan
   * gave — so it has to be presented as one. Wrapping it in "waiting on …"
   * produced "waiting on Field service report has to be attached before the
   * return challan can be drawn."
   */
  it('lets a refusal speak in its own sentence rather than wrapping it', () => {
    const blocked = composeNotification('AUTO_RETURN_RAISED', {
      caseRef: 'CASE-1',
      stillMissing: 'Field service report for the de-installation has to be attached before the return challan can be drawn.',
    })
    expect(blocked.body).not.toContain('waiting on Field service report for the de-installation has to')
    expect(blocked.body).toContain('has to be attached before the return challan can be drawn.')
  })

  it('keeps somebody else’s words as their own sentence', () => {
    const released = composeNotification('READY_TO_MOVE', {
      caseRef: 'CASE-1',
      instrument: 'D-100',
      note: 'Boxed at reception',
    })
    expect(released.body).toContain('They wrote: “Boxed at reception”.')
    // And no note means no dangling lead-in.
    expect(composeNotification('READY_TO_MOVE', { caseRef: 'CASE-1' }).body).not.toContain('They wrote')
  })

  it('names what the return is waiting on, or what it drew', () => {
    const drawn = composeNotification('RETURN_INITIATED', { caseRef: 'CASE-1', challanNumber: 'RET/003/26' })
    expect(drawn.body).toContain('RET/003/26')

    const blocked = composeNotification('RETURN_INITIATED', {
      caseRef: 'CASE-1',
      stillMissing: 'Field service report for the de-installation',
    })
    expect(blocked.body).toContain('Field service report')
  })

  it('names every unit a write-off took, because Finance makes an entry for each', () => {
    const two = composeNotification('ASSET_WRITTEN_OFF', {
      caseRef: 'CASE-1',
      assetNumber: 'IN-4410',
      units: ['728BR77990', '771BR01309'],
      currentlyAt: 'AIIMS',
    })
    expect(two.title).toBe('IN-4410 and 1 more were written off where they stood')
    expect(two.body).toContain('its 2 units coming back: 728BR77990, 771BR01309.')
    expect(two.body).toContain('Finance has an entry to make for each.')

    const one = composeNotification('ASSET_WRITTEN_OFF', { caseRef: 'CASE-1', assetNumber: 'IN-4410', units: ['728BR77990'] })
    expect(one.title).toBe('IN-4410 was written off where it stood')
    expect(one.body).toContain('without the instrument coming back')
  })

  /**
   * The clocks get one record a day; anything a person did deliberately gets
   * one per occurrence. Asking twice is the information content of asking
   * twice, and a day-key would delete the second ask.
   */
  it('keys the clock-raised notices by day and the deliberate ones by occurrence', () => {
    expect(NOTIFICATIONS.CASE_RED_ALERT.cadence).toBe('DAY')
    expect(NOTIFICATIONS.LEG_REMINDER.cadence).toBe('DAY')
    expect(NOTIFICATIONS.FOLLOW_UP.cadence).toBe('EVERY')
    expect(NOTIFICATIONS.DOCKET_SENT.cadence).toBe('EVERY')
  })

  it('sends nothing to a mailbox-only audience in the app', () => {
    // CASELOG and WAREHOUSE are addresses, not accounts. A row that reaches
    // only those may not claim IN_APP as its sole channel, or it reaches
    // nobody at all.
    for (const kind of KINDS) {
      const spec = NOTIFICATIONS[kind]
      const reachesPeople = spec.audience.some((a) =>
        ['REQUESTOR', 'SALES_ADMIN', 'APPROVER'].includes(a),
      )
      if (!reachesPeople) {
        expect(spec.channels, `${kind} only has mailboxes but no mail channel`).toContain('EMAIL')
      }
    }
  })

  describe('what it links to', () => {
    it('picks the most specific thing it was given', () => {
      expect(subjectOf({ legId: 'L1', requestId: 'R1', caseId: 'C1' })).toEqual({
        entityType: 'MovementLeg',
        entityId: 'L1',
      })
      expect(subjectOf({ requestId: 'R1', caseId: 'C1' })).toEqual({
        entityType: 'DemoRequest',
        entityId: 'R1',
      })
      expect(subjectOf({ caseId: 'C1' })).toEqual({ entityType: 'DemoCase', entityId: 'C1' })
      expect(subjectOf({})).toBeNull()
    })
  })
})
