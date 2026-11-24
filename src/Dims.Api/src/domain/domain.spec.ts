/**
 * The domain layer, tested without a database.
 *
 * Blueprint C-1: "State machine guards are pure functions and are unit-testable
 * without a database." Everything here runs in milliseconds and covers the
 * rules that have statutory consequence.
 */

import { describe, expect, it } from 'vitest'
import { deriveDirection, resolveDestination, seriesCodeFor, shipToIsLocation } from './direction'
import { isAcceptedUpload } from './uploads'
import { addDays, caseClock, caseTone, complianceClock, legClock, legTone, STATUTORY_LIMIT_DAYS } from './clocks'
import {
  applyLegTransition,
  IllegalTransitionError,
  LEG_TRANSITIONS,
  stepToward,
  TERMINAL_LEG_STATUSES,
} from './leg-state-machine'
import {
  computeLineTax,
  isGstin,
  isUnregisteredMarker,
  requiresEwayBill,
  STATE_ABBREVIATIONS,
  stateCodeFor,
  stateCodeFromAbbreviation,
  stateCodeFromGstin,
  placeOfSupplyFor,
  placeOfSupplyOnChallan,
  stateNameFor,
  sumLegTotals,
  supplyType,
} from './tax'
import { resolveValuation, ValuationUnavailableError } from './valuation'
import { findSequenceGaps, financialYearStart, formatNumber, periodKeyFor } from './numbering-format'
import { expandSearchTerms, matchedViaAlias } from './customer-search'
import { availableLegActions, type LegGuardContext } from './leg-state-machine'
import { actionsForLeg } from './leg-actions'
import { attentionFlags, worstSeverity, type AttentionFacts } from './attention'
import { effectiveClockStart, legLadder, type LadderInput } from './stages'
import {
  CASE_LOG_MAILBOX,
  composeCaseLogEmail,
  mailtoLink,
  type CaseLogFacts,
} from './case-log-email'
import {
  availabilityLabel,
  isAvailableToPromise,
  isBookable,
  isInStock,
  isReleasedInTheField,
  travelsWithSentence,
  whyNotPromisable,
  type UnitCustody,
} from './availability'
import { pickupPointsOf, rankCandidateSlots, returnByDate, shouldRaiseAutoReturn, slotTier } from './slotting'
import { rankPlaces } from './places'
import { demoWindowProblems } from './demo-window'
import { buildZip, safeEntryName, safeEntryPath, uniqueNames } from './zip'
import {
  auditManifest,
  itinerary,
  DOCUMENT_HEADERS,
  INSTRUMENT_HEADERS,
  LOGISTICS_HEADERS,
  type ManifestCase,
  type ManifestLeg,
} from './audit-manifest'
import { hasLinks, parseBody } from './rich-text'
import { composeDocketEmail, docketRecipients, laneDesk, renderDocket } from './docket-email'
import { amountInWords, renderChallanHtml } from './challan-html'

describe('direction is derived, never chosen (C-11)', () => {
  it('sends anything arriving at the origin warehouse to the return series', () => {
    const destination = resolveDestination('warehouse-1', 'warehouse-1')
    expect(deriveDirection(destination)).toBe('RETURN')
    expect(seriesCodeFor('RETURN')).toBe('DEMO_RET')
  })

  it('treats a customer-to-customer hop as forward', () => {
    expect(deriveDirection(resolveDestination('customer-9', 'warehouse-1'))).toBe('FORWARD')
    expect(seriesCodeFor('FORWARD')).toBe('DEMO_FWD')
  })

  it('treats an address that is not a Acme location at all as forward', () => {
    expect(deriveDirection(resolveDestination(null, 'warehouse-1'))).toBe('FORWARD')
  })
})

describe('whether a ship-to is one of our own locations', () => {
  const chennai = {
    id: 'loc-chn',
    name: 'Acme Life Sciences India Pvt Ltd — Chennai demo room',
    gstin: '33ZZPCZ3594F1ZQ',
    pincode: '600067',
  }
  const shipTo = (over: Partial<Parameters<typeof shipToIsLocation>[0]>) => ({
    locationId: null,
    partyType: 'CUSTOMER',
    name: 'Somebody',
    gstin: null,
    pincode: null,
    ...over,
  })

  it('trusts the id above everything', () => {
    expect(shipToIsLocation(shipTo({ locationId: 'loc-chn' }), chennai)).toBe('BY_ID')
    expect(shipToIsLocation(shipTo({ locationId: 'loc-ggn' }), chennai)).toBeNull()
  })

  it('recognises our own site typed in as a customer by its GSTIN and pin code', () => {
    // The SAP master carries the Chennai warehouse as ordinary customer rows,
    // spelled five different ways. The registration is the same on all of them.
    const sap = shipTo({ name: 'KAVERI HOSPITAL', gstin: '33ZZPCZ3594F1ZQ', pincode: '600067' })
    expect(shipToIsLocation(sap, chennai)).toBe('BY_REGISTRATION')
    // Spacing and case in a GSTIN are noise, not identity.
    expect(shipToIsLocation(shipTo({ gstin: '33aaacb3202a1zu ', pincode: '600067' }), chennai)).toBe('BY_REGISTRATION')
  })

  it('does not let a GSTIN alone, or a pin code alone, decide', () => {
    expect(shipToIsLocation(shipTo({ gstin: '33ZZPCZ3594F1ZQ', pincode: '600017' }), chennai)).toBeNull()
    expect(shipToIsLocation(shipTo({ gstin: null, pincode: '600067' }), chennai)).toBeNull()
    expect(shipToIsLocation(shipTo({ gstin: '33ZZPCZ3594F1ZQ', pincode: null }), chennai)).toBeNull()
  })

  it('matches on name only for rows the server itself wrote', () => {
    expect(shipToIsLocation(shipTo({ partyType: 'ACME', name: chennai.name }), chennai)).toBe('BY_NAME')
    // A customer that happens to carry the warehouse's name is a customer.
    expect(shipToIsLocation(shipTo({ partyType: 'CUSTOMER', name: chennai.name }), chennai)).toBeNull()
    expect(shipToIsLocation(shipTo({ partyType: 'Customer', name: chennai.name }), chennai)).toBeNull()
  })
})

describe('the case clock (C-12)', () => {
  const dispatch = new Date('2026-02-22T00:00:00Z')

  it('does not run before the first dispatch', () => {
    const clock = caseClock({ firstDispatchedAt: null, grnAt: null }, new Date('2026-08-12T00:00:00Z'))
    expect(clock.started).toBe(false)
    expect(clock.elapsedDays).toBe(0)
    expect(clock.remainingDays).toBe(STATUTORY_LIMIT_DAYS)
  })

  it('counts to now while the case is live', () => {
    const clock = caseClock({ firstDispatchedAt: dispatch, grnAt: null }, new Date('2026-08-12T00:00:00Z'))
    expect(clock.elapsedDays).toBe(171)
    expect(clock.remainingDays).toBe(9)
    expect(clock.breached).toBe(false)
  })

  it('stops at GRN rather than at now', () => {
    const clock = caseClock(
      { firstDispatchedAt: dispatch, grnAt: new Date('2026-04-20T00:00:00Z') },
      new Date('2026-08-12T00:00:00Z'),
    )
    expect(clock.elapsedDays).toBe(57)
    expect(clock.stopped).toBe(true)
  })

  it('reports a breach past the limit', () => {
    const clock = caseClock({ firstDispatchedAt: dispatch, grnAt: null }, addDays(dispatch, 181))
    expect(clock.breached).toBe(true)
    expect(clock.remainingDays).toBeLessThan(0)
  })

  it('turns amber at 150 and red at 160', () => {
    expect(caseTone(149)).toBe('OK')
    expect(caseTone(150)).toBe('AMBER')
    expect(caseTone(160)).toBe('RED')
  })
})

describe('the leg clock', () => {
  const dispatched = new Date('2026-07-20T00:00:00Z')
  const installed = new Date('2026-07-24T00:00:00Z')
  const now = new Date('2026-08-12T00:00:00Z')

  it('counts from dispatch for a dispatch-basis category', () => {
    const clock = legClock(
      { dispatchedAt: dispatched, installedAt: installed, grnRecordedAt: null, deliveredAt: null, releasedAt: null, maxDurationDays: 45, ageingBasis: 'DISPATCH' },
      now,
    )
    expect(clock.elapsedDays).toBe(23)
  })

  it('counts from installation where the SOP says so — the difference the spreadsheet could not show', () => {
    const clock = legClock(
      { dispatchedAt: dispatched, installedAt: installed, grnRecordedAt: null, deliveredAt: null, releasedAt: null,
        maxDurationDays: 90, ageingBasis: 'INSTALLATION' },
      now,
    )
    expect(clock.elapsedDays).toBe(19)
    expect(clock.remainingDays).toBe(71)
  })

  /**
   * The demo ends when the holder says it ends.
   *
   * Between "we are finished with it" and the courier arriving sit days that
   * belong to whoever arranges the pickup, not to the person who ran the demo.
   * Counting them as demo days both flatters nobody and hides the delay — and
   * it is the difference between the demo window and the statutory clock, which
   * keeps running until the instrument is back at Chennai.
   */
  it('stops counting the demo when the holder says the demo is over', () => {
    const released = new Date('2026-08-02T00:00:00Z')
    const clock = legClock(
      { dispatchedAt: dispatched, installedAt: installed, grnRecordedAt: null, deliveredAt: null, releasedAt: released,
        maxDurationDays: 90, ageingBasis: 'INSTALLATION' },
      now,
    )
    // 24 Jul to 2 Aug, not 24 Jul to 12 Aug.
    expect(clock.elapsedDays).toBe(9)
  })

  it('lets the GRN stop a clock nobody declared finished', () => {
    const home = new Date('2026-08-06T00:00:00Z')
    const clock = legClock(
      { dispatchedAt: dispatched, installedAt: installed, grnRecordedAt: home, deliveredAt: null, releasedAt: null,
        maxDurationDays: 90, ageingBasis: 'INSTALLATION' },
      now,
    )
    expect(clock.elapsedDays).toBe(13)
  })

  it('never runs out for a category with no deadline, such as Regulatory', () => {
    const clock = legClock(
      { dispatchedAt: dispatched, installedAt: null, grnRecordedAt: null, deliveredAt: null, releasedAt: null,
        maxDurationDays: null, ageingBasis: 'DISPATCH' },
      now,
    )
    expect(clock.overdue).toBe(false)
    expect(clock.dueDate).toBeNull()
    expect(legTone(400, null)).toBe('OK')
  })

  it('warns at 85% of the category allowance', () => {
    expect(legTone(23, 90)).toBe('OK')
    expect(legTone(80, 90)).toBe('AMBER')
    expect(legTone(91, 90)).toBe('RED')
  })

  it('reports the compliance clock only once installed', () => {
    expect(complianceClock(null, null, now)).toBeNull()
    expect(complianceClock(installed, null, now)).toBe(19)
  })
})

describe('the leg state machine (section 5.2)', () => {
  it('refuses a transition that is not in the table', () => {
    expect(() => applyLegTransition('DRAFT', 'RECORD_GRN')).toThrow(IllegalTransitionError)
    expect(() => applyLegTransition('GRN_RECORDED', 'CONFIRM_DISPATCH')).toThrow(
      /not something this movement can do/,
    )
  })

  /*
   * The refusal used to be "A leg in RETURN_REQUESTED cannot CONFIRM_DELIVERY."
   * -- two internal names handed to somebody who pressed a button the screen
   * had offered them. What it says now is worked out from the table itself.
   */
  it('names the step that has to happen first', () => {
    expect(stepToward('PICKUP_BOOKED', 'CONFIRM_DELIVERY')).toMatchObject({
      trigger: 'CONFIRM_DISPATCH',
      actor: 'SALES_ADMIN',
    })
    expect(() => applyLegTransition('PICKUP_BOOKED', 'CONFIRM_DELIVERY')).toThrow(
      'Confirming it arrived comes later — first, the dispatch has to be recorded.',
    )
  })

  it('names a step somebody can take, never one that happens by itself', () => {
    // DELIVERED reaches IN_USE through ENTER_USE, which no button performs, so
    // "first, the demo has to start" would be advice to wait.
    expect(stepToward('DELIVERED', 'RAISE_ONWARD_LEG')).toMatchObject({
      trigger: 'RELEASE_FOR_MOVE',
      actor: 'HOLDER',
    })
  })

  it('says so plainly when there is no way through at all', () => {
    expect(stepToward('DELIVERED', 'GENERATE_RETURN_CHALLAN')).toBeNull()
    expect(stepToward('GRN_RECORDED', 'CONFIRM_DISPATCH')).toBeNull()
  })

  it('never routes through a cancellation to find a way forward', () => {
    for (const from of ['DRAFT', 'SUBMITTED', 'APPROVED', 'PICKUP_BOOKED'] as const) {
      for (const trigger of ['RECORD_GRN', 'CONFIRM_DELIVERY'] as const) {
        expect(stepToward(from, trigger)?.trigger).not.toBe('CANCEL')
      }
    }
  })

  it('carries the step on the error, for the screen to make a button of', () => {
    try {
      applyLegTransition('RETURN_REQUESTED', 'CONFIRM_DELIVERY')
      expect.unreachable('should have refused')
    } catch (error) {
      expect(error).toBeInstanceOf(IllegalTransitionError)
      expect((error as IllegalTransitionError).step).toMatchObject({ trigger: 'GENERATE_RETURN_CHALLAN' })
    }
  })

  it('refuses submission with a paper missing, and says so in words a requestor can act on', () => {
    expect(() => applyLegTransition('DRAFT', 'SUBMIT', { mandatoryDocumentsAttached: false })).toThrow(
      /Every paper this purpose requires/,
    )
  })

  it('refuses dispatch above the e-way bill threshold without a number', () => {
    expect(() => applyLegTransition('PICKUP_BOOKED', 'CONFIRM_DISPATCH', { ewayBillRecordedIfRequired: false })).toThrow(
      /e-way bill/,
    )
  })

  it('refuses a challan when any line has no HSN code', () => {
    expect(() => applyLegTransition('APPROVED', 'GENERATE_CHALLAN', { everyLineHasHsnAndGst: false })).toThrow(/HSN/)
  })

  it('refuses a rejection with no reason', () => {
    expect(() => applyLegTransition('PENDING_APPROVAL', 'REJECT', { rejectionReasonProvided: false })).toThrow(/reason/)
  })

  it('refuses a second decision on a task already decided', () => {
    expect(() => applyLegTransition('PENDING_APPROVAL', 'APPROVE', { taskAlreadyDecided: true })).toThrow(
      /already been decided/,
    )
  })

  it('lets a category configured for it skip approval on an onward leg (Q-CAT-05 as configuration)', () => {
    expect(
      applyLegTransition('VALIDATED', 'AUTO_APPROVE', { isOnwardLeg: true, onwardLegRequiresApproval: false }),
    ).toBe('APPROVED')
    expect(() => applyLegTransition('VALIDATED', 'AUTO_APPROVE', { isOnwardLeg: true, onwardLegRequiresApproval: true })).toThrow()
  })

  it('refuses an onward move addressed to the warehouse — that is a return', () => {
    expect(() => applyLegTransition('IN_USE', 'RAISE_ONWARD_LEG', { destinationIsOriginWarehouse: true })).toThrow(
      /is a return/,
    )
  })

  it('refuses a return with no GRN reference, because that is the whole evidence trail', () => {
    expect(() => applyLegTransition('RETURN_IN_TRANSIT', 'RECORD_GRN', { grnEvidenceRefPresent: false })).toThrow(
      /GRN reference/,
    )
  })

  it('walks the happy path from draft to GRN — paper first, movement second, both directions', () => {
    expect(applyLegTransition(null, 'CREATE_DRAFT')).toBe('DRAFT')
    expect(applyLegTransition('DRAFT', 'SUBMIT')).toBe('SUBMITTED')
    expect(applyLegTransition('SUBMITTED', 'VALIDATE_AND_RESERVE')).toBe('VALIDATED')
    expect(applyLegTransition('VALIDATED', 'ROUTE_FOR_APPROVAL')).toBe('PENDING_APPROVAL')
    expect(applyLegTransition('PENDING_APPROVAL', 'APPROVE')).toBe('APPROVED')
    expect(applyLegTransition('APPROVED', 'GENERATE_CHALLAN')).toBe('CHALLAN_GENERATED')
    // No signing step in between: the challan is download-only, and the next
    // human fact is the pickup being booked with the carrier.
    expect(applyLegTransition('CHALLAN_GENERATED', 'RECORD_CARRIER_TOKEN')).toBe('PICKUP_BOOKED')
    expect(applyLegTransition('PICKUP_BOOKED', 'CONFIRM_DISPATCH')).toBe('DISPATCHED')
    expect(applyLegTransition('DISPATCHED', 'CONFIRM_DELIVERY')).toBe('DELIVERED')
    expect(applyLegTransition('DELIVERED', 'RECORD_INSTALLATION')).toBe('INSTALLED')
    expect(applyLegTransition('INSTALLED', 'ENTER_USE')).toBe('IN_USE')
    // The forward leg ends at RETURN_LEG_RAISED. What follows belongs to the
    // return leg — which now walks the same paper-then-movement shape.
    expect(applyLegTransition('IN_USE', 'REQUEST_RETURN', { destinationIsOriginWarehouse: true })).toBe('RETURN_LEG_RAISED')
    expect(applyLegTransition('RETURN_REQUESTED', 'GENERATE_RETURN_CHALLAN')).toBe('CHALLAN_GENERATED')
    expect(applyLegTransition('CHALLAN_GENERATED', 'RECORD_CARRIER_TOKEN')).toBe('PICKUP_BOOKED')
    expect(applyLegTransition('PICKUP_BOOKED', 'RECORD_RETURN_DISPATCH')).toBe('RETURN_IN_TRANSIT')
    expect(applyLegTransition('RETURN_IN_TRANSIT', 'RECORD_GRN')).toBe('GRN_RECORDED')
  })

  it('keeps the legacy signing step legal for legs already sitting on it', () => {
    expect(applyLegTransition('CHALLAN_GENERATED', 'UPLOAD_SIGNED')).toBe('SIGNED')
    expect(applyLegTransition('SIGNED', 'RECORD_CARRIER_TOKEN')).toBe('PICKUP_BOOKED')
  })

  it('lets the review itself turn a booking down, with a reason, and not without one', () => {
    expect(applyLegTransition('SUBMITTED', 'REJECT')).toBe('REJECTED')
    expect(() => applyLegTransition('SUBMITTED', 'REJECT', { rejectionReasonProvided: false })).toThrow(/reason/)
  })

  it('refuses to route for approval anything the challan could not be stamped from', () => {
    // Approval draws the challan in the same act, so the challan facts are
    // proven before the approver is ever asked.
    expect(() => applyLegTransition('VALIDATED', 'ROUTE_FOR_APPROVAL', { everyLineHasHsnAndGst: false })).toThrow(
      /HSN/,
    )
    expect(() => applyLegTransition('VALIDATED', 'ROUTE_FOR_APPROVAL', { templateActive: false })).toThrow(
      /template/,
    )
  })

  it('gates the return challan on the de-installation, not the return itself', () => {
    // Raising the return is how a missing de-installation gets chased — and how
    // the system calls an instrument home on its own. The physical fact blocks
    // the challan, which is what actually moves the box.
    expect(
      applyLegTransition('IN_USE', 'REQUEST_RETURN', {
        destinationIsOriginWarehouse: true,
        deInstallationComplete: false,
      }),
    ).toBe('RETURN_LEG_RAISED')
    expect(() =>
      applyLegTransition('RETURN_REQUESTED', 'GENERATE_RETURN_CHALLAN', { deInstallationComplete: false }),
    ).toThrow(/de-installed/)
  })

  /**
   * Putting the holder back when a pending return is overtaken.
   *
   * Nobody performs this: it exists so the code that supersedes a return moves
   * the leg through the table rather than writing a status behind its back.
   */
  it('reinstates a holder whose pending return was superseded, and offers it to nobody', () => {
    expect(applyLegTransition('RETURN_LEG_RAISED', 'REINSTATE_HOLDER', { caseIsOpen: true })).toBe('RELEASED')
    // An onward leg cancelled at the desk hands the instrument back the same way.
    expect(applyLegTransition('ONWARD_LEG_RAISED', 'REINSTATE_HOLDER', { caseIsOpen: true })).toBe('RELEASED')
    expect(() =>
      applyLegTransition('RETURN_LEG_RAISED', 'REINSTATE_HOLDER', { caseIsOpen: false }),
    ).toThrow(/not open/)
    expect(availableLegActions('RETURN_LEG_RAISED', {}).map((a) => a.trigger)).not.toContain('REINSTATE_HOLDER')
  })

  it('holds the e-way gate on the return dispatch exactly as on the forward one', () => {
    expect(() =>
      applyLegTransition('PICKUP_BOOKED', 'RECORD_RETURN_DISPATCH', { ewayBillRecordedIfRequired: false }),
    ).toThrow(/e-way bill/)
  })

  it('lets a late installation report land after the ageing job has moved on', () => {
    expect(applyLegTransition('DUE_SOON', 'RECORD_INSTALLATION')).toBe('INSTALLED')
    expect(applyLegTransition('OVERDUE', 'RECORD_INSTALLATION')).toBe('INSTALLED')
  })

  it('ages a leg resting at DELIVERED — nobody has to declare a demo started', () => {
    expect(applyLegTransition('DELIVERED', 'MARK_DUE_SOON')).toBe('DUE_SOON')
    expect(applyLegTransition('INSTALLED', 'MARK_OVERDUE')).toBe('OVERDUE')
  })

  it('lets a docs-blocked return leg be cancelled when the decision changes', () => {
    expect(applyLegTransition('RETURN_REQUESTED', 'CANCEL')).toBe('CANCELLED')
  })

  it('will not move a forward leg once a return has superseded it', () => {
    expect(TERMINAL_LEG_STATUSES).toContain('RETURN_LEG_RAISED')
    expect(() => applyLegTransition('RETURN_LEG_RAISED', 'REQUEST_RETURN', { destinationIsOriginWarehouse: true })).toThrow(
      IllegalTransitionError,
    )
    // And the return leg cannot be sent back out — GRN is the end of it.
    expect(() => applyLegTransition('GRN_RECORDED', 'CONFIRM_DISPATCH')).toThrow(IllegalTransitionError)
  })

  it('has no duplicate (from, trigger) pair, so lookup is unambiguous', () => {
    const seen = new Set<string>()
    for (const transition of LEG_TRANSITIONS) {
      for (const from of transition.from.length ? transition.from : ['<start>']) {
        const key = `${from}:${transition.trigger}`
        expect(seen.has(key), `duplicate transition ${key}`).toBe(false)
        seen.add(key)
      }
    }
  })
})

describe('the approval matrix’s stops, in the one table', () => {
  it('sends a request to its reviewer, or straight to the desk', () => {
    expect(applyLegTransition('DRAFT', 'SUBMIT_FOR_REVIEW')).toBe('IN_REVIEW')
    expect(applyLegTransition('DRAFT', 'SUBMIT')).toBe('SUBMITTED')
  })

  it('passes a review on to the desk, and only a reviewer may', () => {
    expect(applyLegTransition('IN_REVIEW', 'PASS_REVIEW')).toBe('SUBMITTED')
    expect(() => applyLegTransition('IN_REVIEW', 'PASS_REVIEW', { reviewerAuthorised: false })).toThrow(
      'You are not a reviewer on this request.',
    )
  })

  it('sends a request back from any of the three people who see it, with a reason', () => {
    for (const from of ['IN_REVIEW', 'SUBMITTED', 'AWAITING_STOCK', 'PENDING_APPROVAL'] as const) {
      expect(applyLegTransition(from, 'SEND_BACK')).toBe('RETURNED')
    }
    expect(() => applyLegTransition('IN_REVIEW', 'SEND_BACK', { sendBackReasonProvided: false })).toThrow(
      'Say what has to change',
    )
  })

  it('sends back only what the matrix routed; the old way declines it instead', () => {
    expect(() => applyLegTransition('PENDING_APPROVAL', 'SEND_BACK', { routedByMatrix: false })).toThrow(
      'Turn this one down instead.',
    )
  })

  it('takes a returned request again, as the same act, with a note of what changed', () => {
    expect(applyLegTransition('RETURNED', 'SUBMIT_FOR_REVIEW')).toBe('IN_REVIEW')
    expect(applyLegTransition('RETURNED', 'SUBMIT')).toBe('SUBMITTED')
    expect(() => applyLegTransition('RETURNED', 'SUBMIT', { changeNoteProvided: false })).toThrow('Say what you changed')
  })

  it('lets the person who raised it take it back from review or from their desk', () => {
    expect(applyLegTransition('IN_REVIEW', 'CANCEL')).toBe('CANCELLED')
    expect(applyLegTransition('RETURNED', 'CANCEL')).toBe('CANCELLED')
  })

  it('never lets a reviewer reject — that stays the manager’s', () => {
    expect(() => applyLegTransition('IN_REVIEW', 'REJECT')).toThrow(IllegalTransitionError)
  })

  it('says what has to happen first when the desk is asked to review something still with FAS', () => {
    expect(() => applyLegTransition('IN_REVIEW', 'VALIDATE_AND_RESERVE')).toThrow(
      'Reviewing it comes later — first, the FAS reviewer has to pass it on.',
    )
    expect(stepToward('IN_REVIEW', 'VALIDATE_AND_RESERVE')).toMatchObject({ actor: 'REVIEWER' })
  })

  it('never advises a send-back as the way to anything', () => {
    expect(stepToward('PENDING_APPROVAL', 'SUBMIT')).toBeNull()
  })

  it('gives an overrun demo more time and lands it where every way on is still open', () => {
    expect(applyLegTransition('OVERDUE', 'EXTEND_ALLOWANCE')).toBe('DUE_SOON')
    for (const next of ['RECORD_INSTALLATION', 'RELEASE_FOR_MOVE', 'RAISE_ONWARD_LEG', 'REQUEST_RETURN'] as const) {
      expect(LEG_TRANSITIONS.some((t) => t.trigger === next && t.from.includes('DUE_SOON')), next).toBe(true)
    }
    expect(() => applyLegTransition('IN_USE', 'EXTEND_ALLOWANCE')).toThrow(IllegalTransitionError)
  })
})

describe('GST — place of supply and the split (A-5)', () => {
  it('splits intra-state into CGST and SGST at half the rate each', () => {
    const tax = computeLineTax({ taxableValue: 189871, gstRate: 18 }, 'INTRA_STATE')
    expect(tax.cgstRate.toString()).toBe('9')
    expect(tax.sgstRate.toString()).toBe('9')
    expect(tax.cgstAmount.toString()).toBe('17088.39')
    expect(tax.igstAmount.toString()).toBe('0')
  })

  it('puts the whole rate on IGST inter-state', () => {
    const tax = computeLineTax({ taxableValue: 189871, gstRate: 18 }, 'INTER_STATE')
    expect(tax.igstAmount.toString()).toBe('34176.78')
    expect(tax.cgstAmount.toString()).toBe('0')
    expect(tax.lineTotal.toString()).toBe('224047.78')
  })

  it('always leaves cess at zero', () => {
    expect(computeLineTax({ taxableValue: 10000, gstRate: 18 }, 'INTER_STATE').cessAmount.toString()).toBe('0')
  })

  /**
   * Cess was hardcoded to zero, with a comment saying the column was on the
   * received form and nobody knew why. It is zero for every instrument DIMS
   * moves — but that is a fact about laboratory HSN codes, not about the
   * challan, and the two had been confused.
   */
  describe('compensation cess', () => {
    it('is still nothing when the master says nothing, which is the usual case', () => {
      for (const where of ['INTRA_STATE', 'INTER_STATE'] as const) {
        expect(computeLineTax({ taxableValue: 10000, gstRate: 18 }, where).cessAmount.toString()).toBe('0')
        expect(computeLineTax({ taxableValue: 10000, gstRate: 18, cessRate: null }, where).cessAmount.toString()).toBe('0')
      }
    })

    /** A levy of its own: not halved across CGST and SGST the way GST is. */
    it('is charged whole on an intra-state movement, beside CGST and SGST', () => {
      const tax = computeLineTax({ taxableValue: 10000, gstRate: 18, cessRate: 12 }, 'INTRA_STATE')
      expect(tax.cgstAmount.toString()).toBe('900')
      expect(tax.sgstAmount.toString()).toBe('900')
      expect(tax.cessRate.toString()).toBe('12')
      expect(tax.cessAmount.toString()).toBe('1200')
      expect(tax.lineTotal.toString()).toBe('13000')
    })

    it('is the same rate on an inter-state movement, beside IGST', () => {
      const tax = computeLineTax({ taxableValue: 10000, gstRate: 18, cessRate: 12 }, 'INTER_STATE')
      expect(tax.igstAmount.toString()).toBe('1800')
      expect(tax.cessAmount.toString()).toBe('1200')
      expect(tax.lineTotal.toString()).toBe('13000')
    })

    it('carries into the leg totals rather than being dropped on the way', () => {
      const tax = computeLineTax({ taxableValue: 10000, gstRate: 18, cessRate: 12 }, 'INTER_STATE')
      const totals = sumLegTotals([{ taxableValue: 10000, tax }])
      expect(totals.totalCess.toString()).toBe('1200')
      expect(totals.totalInclTax.toString()).toBe('13000')
    })
  })

  it('matches the tracker worked example: 10,000 taxable gives 1,800 GST', () => {
    const tax = computeLineTax({ taxableValue: 10000, gstRate: 18 }, 'INTER_STATE')
    expect(tax.igstAmount.toString()).toBe('1800')
  })

  it('decides intra versus inter from the state code, not the state name', () => {
    expect(supplyType('33', '33')).toBe('INTRA_STATE')
    expect(supplyType('33', '07')).toBe('INTER_STATE')
    expect(stateCodeFor('Tamil Nadu')).toBe('33')
    expect(stateCodeFor('Delhi')).toBe('07')
    expect(stateCodeFromGstin('07ZZUCZ9158Z1Z7')).toBe('07')
    expect(stateCodeFromGstin('not-a-gstin')).toBeNull()
  })

  /**
   * Where the goods are going decides the tax. Both of these reached real
   * challans in UAT before the rule was written down in one place.
   */
  describe('place of supply', () => {
    const CHENNAI = '33'

    it('is the delivery state, not the state the customer is registered in', () => {
      // A Maharashtra-registered company taking delivery in Chennai. This was
      // taxed as inter-state, so a movement that never left Tamil Nadu printed
      // a single IGST line where CGST and SGST were owed.
      const place = placeOfSupplyFor({ state: 'Tamil Nadu', gstin: '27AABCU9603R1ZS' })
      expect(place?.stateCode).toBe('33')
      expect(supplyType(CHENNAI, place!.stateCode)).toBe('INTRA_STATE')
    })

    it('says so when the registration is in another state, rather than settling it', () => {
      expect(placeOfSupplyFor({ state: 'Tamil Nadu', gstin: '27AABCU9603R1ZS' })?.registeredElsewhere).toBe('27')
      expect(placeOfSupplyFor({ state: 'Tamil Nadu', gstin: '33ZZPCZ3594F1ZQ' })?.registeredElsewhere).toBeNull()
      expect(placeOfSupplyFor({ state: 'Tamil Nadu' })?.registeredElsewhere).toBeNull()
    })

    /**
     * `1234567990` was typed into a GSTIN box, and its first two characters
     * taxed a Bhopal delivery in Arunachal Pradesh.
     */
    it('reads a registration only when it is really a registration', () => {
      const place = placeOfSupplyFor({ state: 'Madhya Pradesh', gstin: '1234567990' })
      expect(place?.stateCode).toBe('23')
      expect(place?.registeredElsewhere).toBeNull()
    })

    it('still taxes a delivery in another state as inter-state', () => {
      const place = placeOfSupplyFor({ state: 'Haryana', gstin: '27AABCU9603R1ZM' })
      expect(place?.stateCode).toBe('06')
      expect(supplyType(CHENNAI, place!.stateCode)).toBe('INTER_STATE')
    })

    /** Read on Master data and on the whereabouts board, grouped by state. */
    it('names a state the way a name is written', () => {
      expect(stateNameFor('33')).toBe('Tamil Nadu')
      expect(stateNameFor('19')).toBe('West Bengal')
      expect(stateNameFor('09')).toBe('Uttar Pradesh')
      expect(stateNameFor('01')).toBe('Jammu and Kashmir')
      expect(stateNameFor('26')).toBe('Dadra and Nagar Haveli and Daman and Diu')
      expect(stateNameFor('07')).toBe('Delhi')
      expect(stateNameFor('99')).toBeNull()
    })

    it('refuses a state it does not recognise rather than guessing', () => {
      expect(placeOfSupplyFor({ state: 'Bombay' })).toBeNull()
      expect(placeOfSupplyFor({ state: '' })).toBeNull()
    })

    /**
     * Out on IGST, home on CGST plus SGST, and both right.
     *
     * The place of supply is where the movement *terminates*, so it is the
     * customer on the way out and Chennai on the way back -- which means the
     * same instrument is taxed two different ways on its two challans. That
     * reads like a fault and is not one, so it is pinned here.
     *
     * The return leg used to take its place of supply from the origin
     * warehouse rather than from its own destination. The same answer, for the
     * wrong reason: the origin warehouse is where a return terminates only
     * because that is where returns happen to go, and a return addressed to a
     * second warehouse would have been taxed against the first.
     */
    it('is the destination on the way out and the destination on the way home', () => {
      const out = placeOfSupplyOnChallan({ state: 'Delhi', gstin: '07ZZUCZ9158Z1Z7' })!
      expect({ state: out.state, code: out.code }).toEqual({ state: 'Delhi', code: '07' })
      expect(supplyType(CHENNAI, out.code)).toBe('INTER_STATE')

      const home = placeOfSupplyOnChallan({ state: 'Tamil Nadu', gstin: '33ZZPCZ3594F1ZQ' })!
      expect({ state: home.state, code: home.code }).toEqual({ state: 'Tamil Nadu', code: '33' })
      expect(supplyType(CHENNAI, home.code)).toBe('INTRA_STATE')
    })

    /**
     * The name a challan prints is the canonical one, whatever the address
     * spells. "TAMILNADU" against code 33 invites the question of which of the
     * two an officer should believe.
     */
    it('prints the state name the way the code spells it', () => {
      expect(placeOfSupplyOnChallan({ state: 'TAMIL NADU' })?.state).toBe('Tamil Nadu')
      expect(placeOfSupplyOnChallan({ state: 'jammu and kashmir' })?.state).toBe('Jammu and Kashmir')
    })

    it('has nothing to print for a state it does not recognise', () => {
      expect(placeOfSupplyOnChallan({ state: 'Bombay' })).toBeNull()
    })

    /** The whole point: the two splits a challan can carry, end to end. */
    it('drives the split the challan prints', () => {
      const within = placeOfSupplyFor({ state: 'Tamil Nadu', gstin: '27AABCU9603R1ZS' })!
      const inside = computeLineTax({ taxableValue: 10000, gstRate: 18 }, supplyType(CHENNAI, within.stateCode))
      expect(inside.cgstAmount.toString()).toBe('900')
      expect(inside.sgstAmount.toString()).toBe('900')
      expect(inside.igstAmount.toString()).toBe('0')

      const away = placeOfSupplyFor({ state: 'Haryana' })!
      const outside = computeLineTax({ taxableValue: 10000, gstRate: 18 }, supplyType(CHENNAI, away.stateCode))
      expect(outside.igstAmount.toString()).toBe('1800')
      expect(outside.cgstAmount.toString()).toBe('0')
      expect(outside.sgstAmount.toString()).toBe('0')
    })
  })

  /**
   * The customer master's GST column holds three different things, and only one
   * of them is a GSTIN. Treating the other two as one would put a wrong place
   * of supply on a challan for thousands of customers.
   */
  it('tells a GSTIN apart from URP and from a TAN', () => {
    expect(isGstin('07ZZUCZ9158Z1Z7')).toBe(true)
    expect(isGstin('27AAACB2894G1ZR')).toBe(true)
    // URP is a classification, not a number.
    expect(isGstin('URP')).toBe(false)
    expect(isUnregisteredMarker('URP')).toBe(true)
    expect(isUnregisteredMarker('07ZZUCZ9158Z1Z7')).toBe(false)
    // A TAN is 15 characters too, and is not a GSTIN.
    expect(isGstin('07DELD08124E1DY')).toBe(false)
    expect(isGstin('0717UNO00161UNZ')).toBe(false)
    // 28 is not an assigned GST state code.
    expect(isGstin('28AAAJA0885Q1ZL')).toBe(false)
    expect(isGstin('')).toBe(false)
    expect(isGstin(null)).toBe(false)
  })

  it('maps the SAP state abbreviation to a GST code, and refuses to guess', () => {
    expect(stateCodeFromAbbreviation('MH')).toBe('27')
    expect(stateCodeFromAbbreviation('DL')).toBe('07')
    expect(stateCodeFromAbbreviation('TS')).toBe('36')
    // Both spellings SAP uses for the states that were renamed.
    expect(stateCodeFromAbbreviation('OR')).toBe(stateCodeFromAbbreviation('OD'))
    expect(stateCodeFromAbbreviation('CT')).toBe(stateCodeFromAbbreviation('CG'))
    expect(stateCodeFromAbbreviation('XX')).toBeNull()
    expect(stateCodeFromAbbreviation('')).toBeNull()
  })

  it('never lets an abbreviation be mistaken for a GST code', () => {
    // The bug this exists to prevent: 'MH'.slice(0, 2) is 'MH', not '27'.
    for (const [abbreviation, code] of Object.entries(STATE_ABBREVIATIONS)) {
      expect(abbreviation).not.toBe(code)
      expect(code).toMatch(/^\d{2}$/)
    }
  })

  it('totals a multi-line leg', () => {
    const lines = [189871, 5000].map((v) => ({
      taxableValue: v,
      tax: computeLineTax({ taxableValue: v, gstRate: 18 }, 'INTER_STATE'),
    }))
    const totals = sumLegTotals(lines)
    expect(totals.totalTaxable.toString()).toBe('194871')
    expect(totals.totalInclTax.toString()).toBe('229947.78')
  })

  it('flags an e-way bill above fifty thousand', () => {
    expect(requiresEwayBill(50000, 50000)).toBe(false)
    expect(requiresEwayBill(50001, 50000)).toBe(true)
    // The setting's value, not a constant: a lower threshold catches more.
    expect(requiresEwayBill(40001, 40000)).toBe(true)
  })
})

describe('valuation (FR-2.8)', () => {
  /**
   * The list's own number, as written. GENE PULSER 738BR34598 moves at
   * 2,81,854.23 because that is what the list says, and a unit the list gives
   * 10,000 moves at 10,000 whatever its book value — DIMS keeps no rule.
   */
  it("takes the demo inventory list's Value for Movement first", () => {
    const v = resolveValuation({ netBookValue: 189871, valueForMovement: 281854.23 })
    expect(v.source).toBe('VALUE_FOR_MOVEMENT')
    expect(v.unitValue.toString()).toBe('281854.23')
  })

  it('moves a nil-book unit at what the list says, not at nothing', () => {
    const v = resolveValuation({ netBookValue: 0, valueForMovement: 10000 })
    expect(v.source).toBe('VALUE_FOR_MOVEMENT')
    expect(v.explanation).toContain('demo inventory list')
  })

  /** 0883700R: 24.47 on the books, 10,000 on the list. The picker and the challan now agree. */
  it('does not let a small book value undercut the list — the 0883700R case', () => {
    const v = resolveValuation({ netBookValue: 24.47, valueForMovement: 10000 })
    expect(v.source).toBe('VALUE_FOR_MOVEMENT')
    expect(v.unitValue.toString()).toBe('10000')
  })

  it('falls back to the book value only where the list says nothing', () => {
    const v = resolveValuation({ netBookValue: 189871, valueForMovement: null })
    expect(v.source).toBe('NBV')
    expect(v.unitValue.toString()).toBe('189871')
  })

  it('blocks rather than defaulting silently when there is neither', () => {
    expect(() => resolveValuation({ netBookValue: 0, valueForMovement: null })).toThrow(ValuationUnavailableError)
  })

  it('requires a reason on an override', () => {
    expect(() => resolveValuation({ netBookValue: 0, valueForMovement: 10000, overrideValue: 1 })).toThrow(/reason/)
    expect(
      resolveValuation({ netBookValue: 0, valueForMovement: 10000, overrideValue: 1, overrideReason: 'agreed with Finance' }).source,
    ).toBe('OVERRIDE')
  })
})

describe('statutory number formatting (section 6.2)', () => {
  const format = { prefix: 'DEMO', sequenceWidth: 3, suffixPattern: 'YY', resetPolicy: 'FINANCIAL_YEAR' } as const

  it('renders the format the received challan carries', () => {
    expect(formatNumber(format, 1, new Date('2026-08-12T00:00:00Z'))).toBe('DEMO/001/26')
    expect(formatNumber({ ...format, prefix: 'RET' }, 12, new Date('2026-08-12T00:00:00Z'))).toBe('RET/012/26')
  })

  it('puts January to March in the financial year that started the previous April', () => {
    expect(financialYearStart(new Date('2026-08-12T00:00:00Z'))).toBe(2026)
    expect(financialYearStart(new Date('2027-02-12T00:00:00Z'))).toBe(2026)
    expect(financialYearStart(new Date('2027-04-01T00:00:00Z'))).toBe(2027)
    expect(formatNumber(format, 1, new Date('2027-02-12T00:00:00Z'))).toBe('DEMO/001/26')
  })

  it('buckets by the reset policy, which is configuration because Q-FIN-15 is open', () => {
    const at = new Date('2027-02-12T00:00:00Z')
    expect(periodKeyFor('FINANCIAL_YEAR', at)).toBe('FY2627')
    expect(periodKeyFor('CALENDAR_YEAR', at)).toBe('CY2027')
    expect(periodKeyFor('NEVER', at)).toBe('ALL')
  })

  it('finds a gap in a series', () => {
    expect(findSequenceGaps([1, 2, 3])).toEqual([])
    expect(findSequenceGaps([1, 2, 5])).toEqual([3, 4])
    expect(findSequenceGaps([])).toEqual([])
  })
})

describe('customer search aliases (a search layer, not master data)', () => {
  it('finds what SAP wrote from what people say', () => {
    const terms = expandSearchTerms('AIIMS')
    expect(terms[0]).toBe('AIIMS')
    expect(terms).toContain('ALL INDIA INST')
    // The master spells it both ways, so both have to be looked for.
    expect(terms).toContain('ALL INDIA INS')
  })

  it('keeps the rest of the phrase when the alias is one word of it', () => {
    const terms = expandSearchTerms('AIIMS Jodhpur')
    expect(terms).toContain('ALL INDIA INST JODHPUR')
    // And the bare alias, because the master may punctuate it differently.
    expect(terms).toContain('ALL INDIA INST')
  })

  it('understands the city names people still use', () => {
    expect(expandSearchTerms('Bombay')).toContain('MUMBAI')
    expect(expandSearchTerms('Mumbai')).toContain('BOMBAY')
    expect(expandSearchTerms('Calcutta')).toContain('KOLKATA')
  })

  it('expands a full word to the abbreviation the master uses', () => {
    expect(expandSearchTerms('Institute')).toContain('INST')
    expect(expandSearchTerms('University')).toContain('UNIV')
  })

  it('always searches for what was typed, first', () => {
    for (const typed of ['AIIMS', 'Bombay', 'Institute', 'Serum']) {
      expect(expandSearchTerms(typed)[0]).toBe(typed)
    }
  })

  it('leaves a name with no alias exactly as it was', () => {
    expect(expandSearchTerms('MERIDIAN BIOSCIENCES PVT L').length).toBeGreaterThan(0)
    expect(expandSearchTerms('Nothing Like This')).toEqual(['Nothing Like This'])
  })

  it('never returns so many terms that the query gets slow', () => {
    expect(expandSearchTerms('AIIMS institute university hospital medical research').length).toBeLessThanOrEqual(12)
  })

  it('ignores an empty query rather than matching everything', () => {
    expect(expandSearchTerms('')).toEqual([])
    expect(expandSearchTerms('   ')).toEqual([])
  })

  it('knows when only the alias found it, so the UI can say so', () => {
    expect(matchedViaAlias('AIIMS', 'ALL INDIA INST OF MED SCI - JODHPUR')).toBe(true)
    expect(matchedViaAlias('ALL INDIA', 'ALL INDIA INST OF MED SCI - JODHPUR')).toBe(false)
  })
})

describe('release is not a destination (the requestor cannot route stock)', () => {
  it('ends the demo without moving anything', () => {
    expect(applyLegTransition('IN_USE', 'RELEASE_FOR_MOVE')).toBe('RELEASED')
    expect(applyLegTransition('OVERDUE', 'RELEASE_FOR_MOVE')).toBe('RELEASED')
    // A demo can be called off before anybody remembered to start it.
    expect(applyLegTransition('DELIVERED', 'RELEASE_FOR_MOVE')).toBe('RELEASED')
  })

  it('refuses to release on a case that is not open', () => {
    expect(() => applyLegTransition('IN_USE', 'RELEASE_FOR_MOVE', { caseIsOpen: false })).toThrow(
      IllegalTransitionError,
    )
  })

  it('cannot be released twice, or after it has already been sent on', () => {
    expect(() => applyLegTransition('RELEASED', 'RELEASE_FOR_MOVE')).toThrow(IllegalTransitionError)
    expect(() => applyLegTransition('ONWARD_LEG_RAISED', 'RELEASE_FOR_MOVE')).toThrow(IllegalTransitionError)
  })

  it('leaves both resolutions open to Sales Admin from RELEASED', () => {
    expect(
      applyLegTransition('RELEASED', 'REQUEST_RETURN', { destinationIsOriginWarehouse: true }),
    ).toBe('RETURN_LEG_RAISED')
    expect(applyLegTransition('RELEASED', 'RAISE_ONWARD_LEG')).toBe('ONWARD_LEG_RAISED')
  })

  it('is not terminal — the instrument is still out there', () => {
    expect(TERMINAL_LEG_STATUSES).not.toContain('RELEASED')
  })
})

describe('what a screen may offer, asked of the transition table', () => {
  /**
   * Both routings, and the one that is now the holder's.
   *
   * Sending it home is something the person holding it can do: it picks no
   * destination — home is derived — and the alternative was making them ask
   * Sales Admin for a movement they had already decided on. Sending it on to
   * another customer stays Sales Admin's, because that needs a view of the
   * whole country's stock and changes who is answerable for it.
   */
  /**
   * The GRN is the last thing anybody records about a journey and the moment
   * the statutory clock stops — so it is the last chance to notice that the
   * journey's own papers were never filed, and the first moment nobody has a
   * reason to look again.
   */
  describe('what the GRN looks for', () => {
    const grn = (over: Partial<LegGuardContext> = {}) =>
      availableLegActions('RETURN_IN_TRANSIT', {
        grnEvidenceRefPresent: true,
        verificationResultRecorded: true,
        waybillSlipAttached: true,
        ewayBillOnFileIfRequired: true,
        ...over,
      }).find((a) => a.trigger === 'RECORD_GRN')

    it('is offered once the reference, the condition and the papers are there', () => {
      expect(grn()?.blockedReason).toBeNull()
    })

    it('names the waybill slip when it is missing', () => {
      expect(grn({ waybillSlipAttached: false })?.blockedReason).toContain('waybill slip')
    })

    it('names the e-way bill when the movement needed one and has none', () => {
      expect(grn({ ewayBillOnFileIfRequired: false })?.blockedReason).toContain('e-way bill')
    })

    /** The reference and the condition still come first: they are the GRN. */
    it('asks for its own two facts before either paper', () => {
      expect(grn({ grnEvidenceRefPresent: false, waybillSlipAttached: false })?.blockedReason).toContain('reference')
    })
  })

  /**
   * Both trips out of a customer's hands are the desk's.
   *
   * Sending it home used to be the holder's, on the reasoning that home is the
   * only place it means and so it is not a routing decision. It is still a
   * truck, a challan and a slot somebody else may be waiting for, and Sales
   * Admin is the only desk that sees all of them — so a requestor never starts
   * a movement, whichever direction it goes in.
   */
  it('keeps both onward and homeward with Sales Admin', () => {
    const actions = availableLegActions('RELEASED', { destinationIsOriginWarehouse: true })
    expect(actions.find((a) => a.trigger === 'REQUEST_RETURN')?.actor).toBe('SALES_ADMIN')
    expect(actions.find((a) => a.trigger === 'RAISE_ONWARD_LEG')?.actor).toBe('SALES_ADMIN')
  })

  it('leaves the holder with one act, and it moves nothing', () => {
    const holderActions = availableLegActions('IN_USE').filter((a) => a.actor === 'HOLDER')
    expect(holderActions.map((a) => a.trigger).sort()).toEqual(['RELEASE_FOR_MOVE'])
  })

  /**
   * Recording is not moving. The holder watched the carrier take the box away
   * on the trip home, and typing what they saw does not start anything.
   */
  it('lets the holder record the dispatch on the way home, and never out of Chennai', () => {
    const home = availableLegActions('PICKUP_BOOKED').find((a) => a.trigger === 'RECORD_RETURN_DISPATCH')
    const out = availableLegActions('PICKUP_BOOKED').find((a) => a.trigger === 'CONFIRM_DISPATCH')
    expect(home?.actor).toBe('HOLDER')
    expect(out?.actor).toBe('SALES_ADMIN')
  })

  /**
   * The offered order *is* the journey's order, because the screen takes the
   * first runnable action as its primary button.
   *
   * It used to be the order the two sources happened to concatenate in, with
   * the stay actions first — so "Log the installation call" was the big green
   * button at every stage of every journey, including on a demo that had
   * already finished.
   */
  describe('the order actions come back in', () => {
    const atCustomer = {
      status: 'DELIVERED' as const,
      direction: 'FORWARD' as const,
      caseIsOpen: true,
      attachedDocumentTypeCodes: [] as string[],
      everyLineHasHsnAndGst: true,
      hasEwayBill: false,
      requiresEwayBill: false,
      docketSent: true,
      alreadyDispatched: true,
      installed: false,
      delivered: true,
      deInstalled: false,
      serviceCallLogged: false,
      deInstallCallLogged: false,
      expectsInstallation: true,
    }

    it('puts the journey’s next step first and the stay actions after it', () => {
      const actions = actionsForLeg(atCustomer)
      const first = actions.find((a) => !a.blockedReason)

      expect(first?.trigger).toBe('RECORD_INSTALLATION')
      expect(first?.kind).toBe('transition')
      expect(actions.find((a) => a.trigger === 'LOG_SERVICE_CALL')?.kind).toBe('stay')
    })

    it('never puts a stay action before a real step', () => {
      const actions = actionsForLeg(atCustomer)
      const firstStay = actions.findIndex((a) => a.kind === 'stay')

      expect(firstStay).toBeGreaterThan(-1)
      // Everything after the first stay action is a stay, or the cancel.
      const after = actions.slice(firstStay)
      expect(after.every((a) => a.kind === 'stay' || a.trigger === 'CANCEL')).toBe(true)
    })

    /**
     * Cancelling is the way out rather than the way on, so it sits below even
     * the stay actions. It is only offered before the box has left — at
     * DELIVERED there is nothing to cancel, which is why this asks a movement
     * still on the desk.
     */
    it('offers the cancel last of all, below even the stay actions', () => {
      const actions = actionsForLeg({ ...atCustomer, status: 'PICKUP_BOOKED', delivered: false })
      expect(actions.map((a) => a.trigger)).toContain('CANCEL')
      expect(actions[actions.length - 1]?.trigger).toBe('CANCEL')
    })
  })

  /**
   * The de-installation has to survive the return being raised.
   *
   * At that moment the forward leg goes to RETURN_LEG_RAISED and the live leg
   * becomes the return, whose own status is not one where anything is "at the
   * customer" — so the action was offered nowhere, while the return challan
   * sat blocked on the very fact nobody could now record.
   */
  describe('recording the de-installation after the return is raised', () => {
    const returnLeg = {
      status: 'RETURN_REQUESTED' as const,
      direction: 'RETURN' as const,
      caseIsOpen: true,
      attachedDocumentTypeCodes: [] as string[],
      everyLineHasHsnAndGst: true,
      hasEwayBill: false,
      requiresEwayBill: false,
      docketSent: false,
      alreadyDispatched: false,
      installed: false,
      delivered: false,
      deInstalled: false,
      serviceCallLogged: false,
      deInstallCallLogged: false,
      expectsInstallation: true,
    }

    it('offers it on the return, pointing at the forward leg it belongs to', () => {
      const actions = actionsForLeg({
        ...returnLeg,
        heldLeg: { id: 'forward-leg', installed: true, deInstalled: false },
      })
      const deinstall = actions.find((a) => a.trigger === 'RECORD_DEINSTALLATION')

      expect(deinstall).toBeDefined()
      expect(deinstall?.targetLegId).toBe('forward-leg')
      expect(deinstall?.actor).toBe('HOLDER')
    })

    it('stops offering it once the engineer has been', () => {
      const actions = actionsForLeg({
        ...returnLeg,
        heldLeg: { id: 'forward-leg', installed: true, deInstalled: true },
      })
      expect(actions.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()
    })

    it('never offers it for a unit nobody installed', () => {
      const actions = actionsForLeg({
        ...returnLeg,
        heldLeg: { id: 'forward-leg', installed: false, deInstalled: false },
      })
      expect(actions.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()
    })

    /**
     * Only while the return is actually waiting for it.
     *
     * Once the challan is drawn the fact must already be recorded — the
     * challan cannot draw without it — and on a movement that has reached
     * Chennai the question is moot. Three real cases showed it as the only
     * thing to do on an instrument that had been home for a fortnight.
     */
    it('stops asking once the movement has got past needing it', () => {
      for (const status of ['CHALLAN_GENERATED', 'PICKUP_BOOKED', 'RETURN_IN_TRANSIT', 'GRN_RECORDED'] as const) {
        const actions = actionsForLeg({
          ...returnLeg,
          status,
          heldLeg: { id: 'forward-leg', installed: true, deInstalled: false },
        })
        expect(`${status}: ${actions.some((a) => a.trigger === 'RECORD_DEINSTALLATION')}`).toBe(`${status}: false`)
      }
    })
  })

  it('reports a blocked action with the reason rather than hiding it', () => {
    // No de-installation report attached: the return challan is legal to
    // attempt and refused for a nameable reason — the useful half of the
    // answer, on the return leg where the paper actually gates.
    const returnLeg = {
      status: 'RETURN_REQUESTED' as const,
      direction: 'RETURN' as const,
      caseIsOpen: true,
      attachedDocumentTypeCodes: [] as string[],
      everyLineHasHsnAndGst: true,
      hasEwayBill: false,
      requiresEwayBill: false,
      docketSent: true,
    alreadyDispatched: false,
      installed: true,
      delivered: true,
      deInstalled: false,
      serviceCallLogged: false,
      deInstallCallLogged: false,
      expectsInstallation: false,
    }
    const blocked = actionsForLeg(returnLeg).find((a) => a.trigger === 'GENERATE_RETURN_CHALLAN')
    expect(blocked).toBeDefined()
    expect(blocked?.blockedReason).toMatch(/de-installed/i)

    // Recording the de-installation clears it. The FSR is a separate
    // obligation, enforced by the category's return-phase documents.
    const clear = actionsForLeg({ ...returnLeg, deInstalled: true }).find(
      (a) => a.trigger === 'GENERATE_RETURN_CHALLAN',
    )
    expect(clear?.blockedReason).toBeNull()

    /**
     * And a unit nobody installed is never blocked on de-installing it.
     *
     * Plug-and-play instruments exist, they are never installed, and gating
     * their return on an engineer's visit would strand exactly the unit that
     * sits at a customer for four months.
     */
    const plugAndPlay = actionsForLeg({ ...returnLeg, installed: false, deInstalled: false }).find(
      (a) => a.trigger === 'GENERATE_RETURN_CHALLAN',
    )
    expect(plugAndPlay?.blockedReason).toBeNull()
  })

  it('offers both routings on the same leg, since the destination is the choice', () => {
    // The bug this pins: one shared destinationIsOriginWarehouse value meant
    // whichever routing it did not suit came back blocked, so a released
    // instrument showed two greyed buttons and no way forward.
    const actions = actionsForLeg({
      status: 'RELEASED',
      direction: 'FORWARD',
      caseIsOpen: true,
      attachedDocumentTypeCodes: ['FSR_DEINSTALL'],
      everyLineHasHsnAndGst: true,
      hasEwayBill: false,
      requiresEwayBill: false,
      docketSent: true,
    alreadyDispatched: false,
      installed: true,
      delivered: true,
      deInstalled: true,
      serviceCallLogged: false,
      deInstallCallLogged: false,
      expectsInstallation: false,
    })

    const back = actions.find((a) => a.trigger === 'REQUEST_RETURN')
    const onward = actions.find((a) => a.trigger === 'RAISE_ONWARD_LEG')
    expect(back?.blockedReason).toBeNull()
    expect(onward?.blockedReason).toBeNull()
  })

  it('offers each direction only its own dispatch verb', () => {
    const base = {
      status: 'PICKUP_BOOKED' as const,
      caseIsOpen: true,
      attachedDocumentTypeCodes: [] as string[],
      everyLineHasHsnAndGst: true,
      hasEwayBill: true,
      requiresEwayBill: true,
      docketSent: true,
    alreadyDispatched: false,
      delivered: false,
      installed: false,
      deInstalled: false,
      serviceCallLogged: false,
      deInstallCallLogged: false,
      expectsInstallation: false,
    }
    const forward = actionsForLeg({ ...base, direction: 'FORWARD' }).map((a) => a.trigger)
    expect(forward).toContain('CONFIRM_DISPATCH')
    expect(forward).not.toContain('RECORD_RETURN_DISPATCH')

    const back = actionsForLeg({ ...base, direction: 'RETURN' }).map((a) => a.trigger)
    expect(back).toContain('RECORD_RETURN_DISPATCH')
    expect(back).not.toContain('CONFIRM_DISPATCH')
    // A return leg never "arrives" — its end is the GRN at the warehouse.
    expect(back).not.toContain('CONFIRM_DELIVERY')
  })

  it('never offers an ageing trigger — a clock owns those', () => {
    for (const status of ['IN_USE', 'DUE_SOON'] as const) {
      const triggers = availableLegActions(status).map((a) => a.trigger)
      expect(triggers).not.toContain('MARK_DUE_SOON')
      expect(triggers).not.toContain('MARK_OVERDUE')
    }
  })
})

describe('what needs a person, and why', () => {
  const quiet: AttentionFacts = {
    legStatus: 'IN_USE',
    direction: 'FORWARD',
    caseStatus: 'OPEN',
    caseClosed: false,
    daysSinceRelease: null,
    daysSinceLegCreated: 10,
    daysSinceDispatch: 9,
    daysSinceDelivery: 8,
    daysSinceGrn: null,
    legElapsedDays: 8,
    legAllowanceDays: 45,
    caseRemainingDays: 170,
    caseLimitDays: 180,
    caseBreached: false,
    caseClockStarted: true,
    missingReturnDocuments: [],
    challanNumber: 'DEMO/001/26',
    lastFollowUpDaysAgo: null,
    promise: null,
  }

  /** A return promise, as `domain/promise.ts` computes one. */
  const owing = (daysLeft: number, kind: 'planned' | 'allowance' = 'allowance') => ({
    dueDate: new Date(Date.now() + daysLeft * 86_400_000),
    kind,
    daysLeft,
    overdue: daysLeft < 0,
    otherDate: null,
    otherKind: null,
  })

  it('says nothing about a case that is behaving', () => {
    expect(attentionFlags(quiet)).toHaveLength(0)
    expect(worstSeverity(attentionFlags(quiet))).toBeNull()
  })

  it('raises a released instrument nobody has routed, and hardens it after the grace days', () => {
    const justNow = attentionFlags({ ...quiet, legStatus: 'RELEASED', daysSinceRelease: 0 })
    expect(justNow.find((f) => f.code === 'AWAITING_ROUTING')?.severity).toBe('AMBER')

    const stale = attentionFlags({ ...quiet, legStatus: 'RELEASED', daysSinceRelease: 4 })
    const flag = stale.find((f) => f.code === 'AWAITING_ROUTING')
    expect(flag?.severity).toBe('RED')
    expect(flag?.headline).toContain('4 days')
  })

  /*
   * Found on UAT with demo data: an onward booking raised and waiting on its
   * approver, and the board still said "decide where it goes" in red.
   */
  it('says nothing about routing once an onward booking is raised for it', () => {
    const onward = attentionFlags({
      ...quiet,
      legStatus: 'RELEASED',
      daysSinceRelease: 4,
      onwardPending: { requestRef: 'REQ-2026-00024', toCity: 'Lucknow' },
    })
    expect(onward.find((f) => f.code === 'AWAITING_ROUTING')).toBeUndefined()
  })

  /* A demo finished this morning is not running late: the papers flag waits out the same grace. */
  it('holds the papers flag at amber through the release grace, then hardens it', () => {
    const papers = ['Customer feedback form']
    const today = attentionFlags({ ...quiet, legStatus: 'RELEASED', daysSinceRelease: 0, missingReturnDocuments: papers })
    expect(today.find((f) => f.code === 'RETURN_DOCUMENTS_MISSING')?.severity).toBe('AMBER')
    expect(worstSeverity(today)).toBe('AMBER')

    const later = attentionFlags({ ...quiet, legStatus: 'RELEASED', daysSinceRelease: 3, missingReturnDocuments: papers })
    expect(later.find((f) => f.code === 'RETURN_DOCUMENTS_MISSING')?.severity).toBe('RED')
  })

  it('names the missing paper rather than saying documents are incomplete', () => {
    const flags = attentionFlags({
      ...quiet,
      legStatus: 'RELEASED',
      daysSinceRelease: 1,
      missingReturnDocuments: ['Field service report for the de-installation'],
    })
    const documents = flags.find((f) => f.code === 'RETURN_DOCUMENTS_MISSING')
    expect(documents?.headline).toContain('Field service report')
    expect(documents?.chase).toBe('DOCUMENTS')
  })

  it('states the statutory consequence rather than the number alone', () => {
    const breached = attentionFlags({ ...quiet, caseBreached: true, caseRemainingDays: -3 })
    const flag = breached.find((f) => f.code === 'STATUTORY_BREACHED')
    expect(flag?.severity).toBe('RED')
    expect(flag?.detail).toMatch(/tax invoice/i)
  })

  it('separates the leg promise from the statutory limit', () => {
    // Well inside 180 days, well past the return date. Two different problems.
    const flags = attentionFlags({ ...quiet, promise: owing(-15) })
    expect(flags.map((f) => f.code)).toEqual(['LEG_OVERDUE'])
    expect(flags[0]?.headline).toContain('15 days past')
  })

  /**
   * The hole the owner spotted. This rule read only the category allowance,
   * which does not exist until the engineer has been — so a unit dispatched in
   * September against a plan of "back by 20 November", never installed, was
   * flagged by nothing at all until the statutory clock came within thirty
   * days, up to five months later.
   */
  it('chases the date the requestor gave, not only the allowance', () => {
    const flags = attentionFlags({ ...quiet, legElapsedDays: null, promise: owing(-9, 'planned') })
    const late = flags.find((f) => f.code === 'LEG_OVERDUE')
    expect(late?.headline).toContain('the date the requestor gave')
    expect(late?.detail).toContain('what the customer was told')
  })

  it('names the allowance when the allowance is what bound', () => {
    const flags = attentionFlags({ ...quiet, promise: owing(-9, 'allowance') })
    expect(flags.find((f) => f.code === 'LEG_OVERDUE')?.headline).toContain('the demo allowance')
  })

  /** A week's warning is the difference between a call and an apology. */
  it('says so before the day goes, not after', () => {
    const soon = attentionFlags({ ...quiet, promise: owing(4) })
    const flag = soon.find((f) => f.code === 'LEG_DUE_SOON')
    expect(flag?.severity).toBe('AMBER')
    expect(flag?.headline).toContain('4 days')
  })

  it('says today on the day itself', () => {
    expect(attentionFlags({ ...quiet, promise: owing(0) }).find((f) => f.code === 'LEG_DUE_SOON')?.headline).toContain(
      'today',
    )
  })

  it('is quiet with a fortnight to go', () => {
    expect(attentionFlags({ ...quiet, promise: owing(14) })).toHaveLength(0)
  })

  it('does not chase a leg for being overdue once it has been released', () => {
    const flags = attentionFlags({
      ...quiet,
      legStatus: 'RELEASED',
      daysSinceRelease: 1,
      legElapsedDays: 60,
      legAllowanceDays: 45,
    })
    // The holder has done their part; chasing them again is how reminders get
    // ignored. What is left is a routing decision, which is ours.
    expect(flags.map((f) => f.code)).not.toContain('LEG_OVERDUE')
  })

  it('notices an instrument dispatched into silence', () => {
    const flags = attentionFlags({
      ...quiet,
      legStatus: 'DISPATCHED',
      daysSinceDispatch: 9,
      daysSinceDelivery: null,
      legElapsedDays: null,
    })
    expect(flags.find((f) => f.code === 'DELIVERY_UNCONFIRMED')?.severity).toBe('RED')
  })

  it('keeps a received-but-unclosed case on the board', () => {
    const flags = attentionFlags({
      ...quiet,
      legStatus: 'GRN_RECORDED',
      daysSinceGrn: 6,
      caseClockStarted: true,
      caseRemainingDays: 40,
    })
    expect(flags.map((f) => f.code)).toContain('AWAITING_CLOSURE')
  })
})

describe('what can be promised, as against what is in stock', () => {
  const onTheShelf: UnitCustody = {
    status: 'AVAILABLE',
    currentCaseId: null,
    liveLegStatus: null,
    caseIsOpen: false,
  }
  const midDemo: UnitCustody = {
    status: 'AT_DESTINATION',
    currentCaseId: 'case-1',
    liveLegStatus: 'IN_USE',
    caseIsOpen: true,
  }
  const finishedWith: UnitCustody = { ...midDemo, liveLegStatus: 'RELEASED' }

  it('counts a unit on the Chennai shelf both ways', () => {
    expect(isInStock(onTheShelf)).toBe(true)
    expect(isAvailableToPromise(onTheShelf)).toBe(true)
  })

  it('refuses a unit somebody is still demonstrating', () => {
    expect(isAvailableToPromise(midDemo)).toBe(false)
    expect(whyNotPromisable(midDemo, 'CASE-2026-0004')).toMatch(/CASE-2026-0004/)
    expect(whyNotPromisable(midDemo, null)).toMatch(/holder says the demo is finished/)
  })

  it('promises a released unit without pretending it is in stock', () => {
    // The whole point of the change: free to promise from where it stands,
    // and still not on the Chennai shelf.
    expect(isAvailableToPromise(finishedWith)).toBe(true)
    expect(isInStock(finishedWith)).toBe(false)
    expect(isReleasedInTheField(finishedWith)).toBe(true)
    expect(whyNotPromisable(finishedWith, 'CASE-2026-0004')).toBeNull()
  })

  it('does not promise a released unit on a case that has closed', () => {
    // A closed case holds nothing, and the unit's real custody decides.
    expect(isAvailableToPromise({ ...finishedWith, caseIsOpen: false })).toBe(false)
  })

  it('does not promise one unit of a released pair on its own, and says what it travels with', () => {
    // A booking of two is one box at one customer: the pair goes on together, from the case.
    const oneOfAPair: UnitCustody = { ...finishedWith, travelsWith: ['203BR982583'] }
    expect(isReleasedInTheField(oneOfAPair)).toBe(true)
    expect(isAvailableToPromise(oneOfAPair)).toBe(false)
    expect(whyNotPromisable(oneOfAPair, 'CASE-2026-0158')).toBe(
      'Travels with 203BR982583 on CASE-2026-0158. The desk sends them on together from the case.',
    )
    expect(travelsWithSentence(['A1', 'B2', 'C3'], null, 'X9')).toBe(
      'X9 travels with A1, B2 and C3 on its case. The desk sends them on together from the case.',
    )
    // Only out in the field: back on the Chennai shelf a unit is a unit.
    expect(isAvailableToPromise({ ...onTheShelf, travelsWith: ['203BR982583'] })).toBe(true)
  })

  it('never promises a blocked or scrapped unit, wherever it is', () => {
    for (const status of ['BLOCKED', 'WITH_SERVICE', 'INACTIVE'] as const) {
      expect(isAvailableToPromise({ ...onTheShelf, status })).toBe(false)
      expect(whyNotPromisable({ ...onTheShelf, status }, null)).not.toBeNull()
    }
  })

  it('says nothing about where a unit is when it counts them for a requestor', () => {
    // Two free units read the same whether they are in Chennai or at a
    // customer in Pune. That distinction is Sales Admin's to act on.
    expect(availabilityLabel(2, 5)).toBe('2 of 5 free')
    expect(availabilityLabel(3, 3)).toBe('all 3 free')
    expect(availabilityLabel(1, 1)).toBe('1 free')
    expect(availabilityLabel(0, 4)).toBe('All of them are out on demo')
    expect(availabilityLabel(0, 0)).toBe('Not in the register')
  })
})

describe('the stage ladder, and which date the clock runs from', () => {
  const AUG = (day: number) => new Date(`2026-08-${String(day).padStart(2, '0')}T09:00:00.000Z`)

  const forward: LadderInput = {
    direction: 'FORWARD',
    ageingBasis: 'INSTALLATION',
    expectsInstallation: true,
    dispatchedAt: AUG(3),
    deliveredAt: AUG(5),
    caseLogRequestedAt: AUG(6),
    serviceCaseNumber: '03496954',
    workOrderNumber: 'WO-118',
    installedAt: AUG(11),
    deInstalledAt: null,
    releasedAt: null,
    grnRecordedAt: null,
    grnEvidenceRef: null,
    challanNumber: 'DEMO/014/26',
  }

  it('counts the days between each pair of stages', () => {
    const { stages } = legLadder(forward, AUG(20))
    const byKey = Object.fromEntries(stages.map((st) => [st.key, st]))

    expect(byKey.PICKED_UP?.daysFromPrevious).toBeNull()
    expect(byKey.DELIVERED?.daysFromPrevious).toBe(2)
    expect(byKey.CALL_LOGGED?.daysFromPrevious).toBe(1)
    expect(byKey.INSTALLED?.daysFromPrevious).toBe(5)
    expect(byKey.DE_INSTALLED?.reached).toBe(false)
  })

  it('marks where it is sitting now and for how long', () => {
    const ladder = legLadder(forward, AUG(20))
    const current = ladder.stages.find((st) => st.current)
    expect(current?.key).toBe('INSTALLED')
    expect(ladder.daysAtCurrentStage).toBe(9)
  })

  it('carries the numbers that matter on the rung they belong to', () => {
    const { stages } = legLadder(forward, AUG(20))
    expect(stages.find((st) => st.key === 'PICKED_UP')?.note).toBe('DEMO/014/26')
    expect(stages.find((st) => st.key === 'CALL_LOGGED')?.note).toBe('03496954')
    expect(stages.find((st) => st.key === 'INSTALLED')?.note).toBe('WO-118')
  })

  it('counts from installation when there was one', () => {
    const ladder = legLadder(forward, AUG(20))
    expect(ladder.clockFrom.stage).toBe('INSTALLED')
    expect(ladder.stages.find((st) => st.clockStartsHere)?.key).toBe('INSTALLED')
  })

  it('falls back to delivery for a plug-and-play instrument, and says so', () => {
    // The failure this prevents: a category counting from installation had a
    // clock that never started for anything nobody installed, which is exactly
    // the instrument that sits at a customer against no number at all.
    const plugAndPlay = { ...forward, installedAt: null, caseLogRequestedAt: null }
    const ladder = legLadder(plugAndPlay, AUG(20))

    expect(ladder.clockFrom.stage).toBe('DELIVERED')
    expect(ladder.clockFrom.because).toMatch(/nothing has been installed/)

    const clock = legClock(
      {
        dispatchedAt: AUG(3),
        deliveredAt: AUG(5),
        installedAt: null,
        grnRecordedAt: null,
        releasedAt: null,
        maxDurationDays: 90,
        ageingBasis: 'INSTALLATION',
      },
      AUG(20),
    )
    expect(clock.started).toBe(true)
    expect(clock.basisUsed).toBe('DELIVERY')
    expect(clock.elapsedDays).toBe(15)
  })

  it('still counts from dispatch where the category says so', () => {
    expect(
      effectiveClockStart({
        ageingBasis: 'DISPATCH',
        dispatchedAt: AUG(3),
        deliveredAt: AUG(5),
        installedAt: AUG(11),
      }).stage,
    ).toBe('PICKED_UP')
  })

  it('gives a return leg the three rungs it has, ending at the GRN', () => {
    const { stages } = legLadder(
      {
        ...forward,
        direction: 'RETURN',
        ageingBasis: 'DISPATCH',
        installedAt: null,
        deliveredAt: AUG(18),
        dispatchedAt: AUG(16),
        grnRecordedAt: AUG(19),
        grnEvidenceRef: 'CDR/GRN/2026/0412',
        challanNumber: 'RET/004/26',
      },
      AUG(20),
    )
    expect(stages.map((st) => st.key)).toEqual(['PICKED_UP', 'DELIVERED', 'GRN'])
    expect(stages[2]?.note).toBe('CDR/GRN/2026/0412')
    expect(stages[2]?.daysFromPrevious).toBe(1)
  })

  it('flags a back-dated stage instead of showing it as same-day', () => {
    // Installed before it was delivered cannot have happened. daysBetween
    // floors at zero, so without this the row read "same day" and a data entry
    // error looked like an ordinary Tuesday.
    const muddled = legLadder({ ...forward, installedAt: AUG(4) }, AUG(20))
    const installed = muddled.stages.find((st) => st.key === 'INSTALLED')
    expect(installed?.outOfOrder).toBe(true)
    expect(muddled.stages.find((st) => st.key === 'DELIVERED')?.outOfOrder).toBe(false)
  })

  it('marks the optional rungs as optional where no installation is expected', () => {
    const { stages } = legLadder({ ...forward, expectsInstallation: false }, AUG(20))
    expect(stages.find((st) => st.key === 'CALL_LOGGED')?.optional).toBe(true)
    expect(stages.find((st) => st.key === 'PICKED_UP')?.optional).toBe(false)
  })
})

describe('the two stages that are not transitions', () => {
  const facts = {
    direction: 'FORWARD' as const,
    caseIsOpen: true,
    attachedDocumentTypeCodes: [] as string[],
    everyLineHasHsnAndGst: true,
    hasEwayBill: false,
    requiresEwayBill: false,
    docketSent: true,
    alreadyDispatched: false,
    installed: true,
    delivered: true,
    deInstalled: false,
    serviceCallLogged: false,
    deInstallCallLogged: false,
    expectsInstallation: true,
  }

  /**
   * An engineer books through the same queue at both ends of a demo, and each
   * booking comes back with its own number. One flag meant the second call
   * could never be asked for once the first had been — so the de-installation
   * waited on an engineer nobody had booked.
   */
  describe('the second call, to take it out again', () => {
    const over = { ...facts, status: 'RELEASED' as const }

    it('is offered once the demo is over, although the first call was logged', () => {
      const actions = actionsForLeg({ ...over, serviceCallLogged: true })
      const call = actions.find((a) => a.trigger === 'LOG_DEINSTALL_CALL')
      expect(call?.actor).toBe('HOLDER')
      expect(call?.kind).toBe('stay')
    })

    it('is not offered twice', () => {
      const actions = actionsForLeg({ ...over, deInstallCallLogged: true })
      expect(actions.map((a) => a.trigger)).not.toContain('LOG_DEINSTALL_CALL')
    })

    it('is not offered for a unit nobody installed', () => {
      const actions = actionsForLeg({ ...over, installed: false, expectsInstallation: false })
      expect(actions.map((a) => a.trigger)).not.toContain('LOG_DEINSTALL_CALL')
    })

    it('stops once the instrument is actually out', () => {
      const actions = actionsForLeg({ ...over, deInstalled: true })
      expect(actions.map((a) => a.trigger)).not.toContain('LOG_DEINSTALL_CALL')
    })

    it('is still there while the return waits on the engineer', () => {
      const actions = actionsForLeg({
        ...facts,
        status: 'RETURN_REQUESTED',
        direction: 'RETURN',
        installed: false,
        deInstalled: false,
        heldLeg: { id: 'forward-leg', installed: true, deInstalled: false },
      })
      const call = actions.find((a) => a.trigger === 'LOG_DEINSTALL_CALL')
      expect(call?.targetLegId).toBe('forward-leg')
    })

    /*
     * The call is logged against the leg the engineer goes to. A return read
     * its own column, which is never set, and offered the call for ever.
     */
    it('is not offered again from the return once it was logged against the leg it went to', () => {
      const actions = actionsForLeg({
        ...facts,
        status: 'RETURN_REQUESTED',
        direction: 'RETURN',
        installed: false,
        deInstalled: false,
        heldLeg: { id: 'forward-leg', installed: true, deInstalled: false, deInstallCallLogged: true },
      })
      expect(actions.map((a) => a.trigger)).not.toContain('LOG_DEINSTALL_CALL')
    })

    /** Before the demo ends there is nothing to book an engineer to undo. */
    it('is not offered mid-demo', () => {
      expect(actionsForLeg({ ...facts, status: 'IN_USE' }).map((a) => a.trigger)).not.toContain('LOG_DEINSTALL_CALL')
    })
  })

  it('offers the service call to the holder, and only where installation is expected', () => {
    // Arrived and waiting for the engineer: the moment the call is for.
    const withCall = actionsForLeg({ ...facts, status: 'DELIVERED', installed: false })
    const call = withCall.find((a) => a.trigger === 'LOG_SERVICE_CALL')
    expect(call?.actor).toBe('HOLDER')
    expect(call?.blockedReason).toBeNull()

    const noInstall = actionsForLeg({ ...facts, status: 'DELIVERED', installed: false, expectsInstallation: false })
    expect(noInstall.find((a) => a.trigger === 'LOG_SERVICE_CALL')).toBeUndefined()
  })

  /**
   * The installation call is asked for once the instrument is on its way.
   *
   * Jorja: "the caselog email can be sent as soon as the item leaves the
   * origin". Before the arrival, because Case Log India schedules from a queue;
   * not before the dispatch, because there is no date to give them.
   */
  it('lets the installation call be logged once it is on its way, and not before', () => {
    for (const status of ['APPROVED', 'CHALLAN_GENERATED', 'PICKUP_BOOKED'] as const) {
      const early = actionsForLeg({ ...facts, status, delivered: false })
      expect(early.find((a) => a.trigger === 'LOG_SERVICE_CALL'), `offered at ${status}`).toBeUndefined()
    }
    const away = actionsForLeg({ ...facts, status: 'DISPATCHED', delivered: false, installed: false })
    expect(away.find((a) => a.trigger === 'LOG_SERVICE_CALL')?.blockedReason).toBeNull()

    // And it stops being offered once it has been logged.
    const logged = actionsForLeg({ ...facts, status: 'DISPATCHED', installed: false, serviceCallLogged: true })
    expect(logged.find((a) => a.trigger === 'LOG_SERVICE_CALL')).toBeUndefined()
  })

  /** A return has nothing to install; it used to be offered the call all the way home. */
  it('never offers the installation call on the way home', () => {
    for (const status of ['CHALLAN_GENERATED', 'PICKUP_BOOKED', 'RETURN_IN_TRANSIT'] as const) {
      const home = actionsForLeg({ ...facts, status, direction: 'RETURN', installed: false })
      expect(home.find((a) => a.trigger === 'LOG_SERVICE_CALL'), `offered at ${status}`).toBeUndefined()
    }
  })

  /** The number comes back days after the mail; the delivery asks, and this catches the rest. */
  it('asks for the case log number where the call went without one', () => {
    const noNumber = actionsForLeg({ ...facts, status: 'IN_USE', serviceCallLogged: true })
    const add = noNumber.find((a) => a.trigger === 'ADD_CASE_NUMBER')
    expect(add).toMatchObject({ actor: 'HOLDER', kind: 'stay', blockedReason: null })

    const numbered = actionsForLeg({ ...facts, status: 'IN_USE', serviceCallLogged: true, caseNumberRecorded: true })
    expect(numbered.find((a) => a.trigger === 'ADD_CASE_NUMBER')).toBeUndefined()
    const notLogged = actionsForLeg({ ...facts, status: 'IN_USE' })
    expect(notLogged.find((a) => a.trigger === 'ADD_CASE_NUMBER')).toBeUndefined()
    const noCaseLog = actionsForLeg({ ...facts, status: 'IN_USE', serviceCallLogged: true, expectsInstallation: false })
    expect(noCaseLog.find((a) => a.trigger === 'ADD_CASE_NUMBER')).toBeUndefined()
  })

  /**
   * De-installation is offered only where there was an installation.
   *
   * It used to be offered on every stay and blocked until delivery, which asked
   * people to confirm the undoing of something that had never happened. A
   * plug-and-play unit is never installed, so there is nothing to record.
   */
  it('does not ask anybody to de-install a unit nobody installed', () => {
    const plugAndPlay = actionsForLeg({ ...facts, status: 'RELEASED', installed: false })
    expect(plugAndPlay.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()

    const installed = actionsForLeg({ ...facts, status: 'RELEASED', installed: true, deInstalled: false })
    const offered = installed.find((a) => a.trigger === 'RECORD_DEINSTALLATION')
    expect(offered?.blockedReason).toBeNull()
    // And it is the holder's to record: they are standing next to it.
    expect(offered?.actor).toBe('HOLDER')
  })

  /**
   * Nor on the day it was installed.
   *
   * "Record the de-installation" appeared the minute an instrument was
   * installed — day zero of a ninety-day demo, asking somebody to record the
   * undoing of a thing they had just done. The engineer does not come back
   * until the demo is over, so neither does the question; the finish sheet
   * asks about the early case, which is the one place it actually comes up.
   */
  it('waits until the demo is over before asking about the engineer', () => {
    const onDay = actionsForLeg({ ...facts, status: 'INSTALLED', installed: true, deInstalled: false })
    expect(onDay.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()

    const running = actionsForLeg({ ...facts, status: 'IN_USE', installed: true, deInstalled: false })
    expect(running.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()

    for (const status of ['DUE_SOON', 'OVERDUE', 'RELEASED'] as const) {
      const late = actionsForLeg({ ...facts, status, installed: true, deInstalled: false })
      expect(`${status}: ${Boolean(late.find((a) => a.trigger === 'RECORD_DEINSTALLATION'))}`).toBe(`${status}: true`)
    }
  })

  /*
   * Found on UAT with demo data: a released demo, installed weeks before,
   * offered "Log the installation call" as the holder's next step.
   */
  it('stops asking for the installation call once it is installed, and once the demo is over', () => {
    const installed = actionsForLeg({ ...facts, status: 'IN_USE', installed: true })
    expect(installed.find((a) => a.trigger === 'LOG_SERVICE_CALL')).toBeUndefined()

    for (const status of ['DUE_SOON', 'OVERDUE', 'RELEASED'] as const) {
      const over = actionsForLeg({ ...facts, status, installed: false })
      expect(over.find((a) => a.trigger === 'LOG_SERVICE_CALL'), `offered at ${status}`).toBeUndefined()
    }
    // Where there is still an installation to come, it is still asked for.
    const waiting = actionsForLeg({ ...facts, status: 'DELIVERED', installed: false })
    expect(waiting.find((a) => a.trigger === 'LOG_SERVICE_CALL')?.blockedReason).toBeNull()
  })

  it('stops offering them once they are recorded', () => {
    const done = actionsForLeg({ ...facts, status: 'RELEASED', deInstalled: true, serviceCallLogged: true })
    expect(done.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()
    expect(done.find((a) => a.trigger === 'LOG_SERVICE_CALL')).toBeUndefined()
  })

  it('offers neither once the instrument is back at Chennai', () => {
    const back = actionsForLeg({ ...facts, status: 'GRN_RECORDED' })
    expect(back.find((a) => a.trigger === 'RECORD_DEINSTALLATION')).toBeUndefined()
  })
})

describe('the case-log request, against the threads it came from', () => {
  /** The Lucid Medical thread, field for field. */
  const lucid: CaseLogFacts = {
    purpose: 'INSTALLATION',
    instrument: 'D-100',
    serialNumber: 'DT7F222901',
    customerName: 'Lucid Medical Diagnostics Pvt Ltd',
    address: 'Rd Number 68, Jubilee Hills, Hyderabad, Telangana 500034',
    contactName: 'Dr.Arvind Menon',
    contactPhone: '9000000005',
    contactEmail: 'contact-7316a9@outside.example',
    raisedByName: 'Kesanapalli Valerieharding',
    raisedByEmail: 'valerieharding_k@example.com',
    copyTo: ['gogan_boylan@example.com'],
  }

  it('goes to Case Log India', () => {
    expect(composeCaseLogEmail(lucid).to).toBe(CASE_LOG_MAILBOX)
    expect(CASE_LOG_MAILBOX).toBe('caselog_india@example.com')
  })

  it('writes the subject the way the thread does', () => {
    expect(composeCaseLogEmail(lucid).subject).toBe(
      'Case Log request for D-100(Demo) At Lucid Medical Diagnostics Pvt Ltd--DT7F222901',
    )
  })

  it('carries every field the service desk asked for', () => {
    const body = composeCaseLogEmail(lucid).body
    expect(body).toContain('Please log the case for D-100 (Demo) installation and Application training at')
    expect(body).toContain('Sr.NO . DT7F222901')
    expect(body).toContain('Lucid Medical Diagnostics Pvt Ltd')
    expect(body).toContain('Rd Number 68, Jubilee Hills, Hyderabad, Telangana 500034')
    expect(body).toContain('Contact Person: Dr.Arvind Menon')
    expect(body).toContain('Contact Number: 9000000005')
    expect(body).toContain('Email: contact-7316a9@outside.example')
  })

  it('answers the question the desk asked back, before they ask it', () => {
    // The thread shows "kindly check and confirm is this a demo instrument",
    // which cost a day of back and forth.
    expect(composeCaseLogEmail(lucid).body).toContain('This is a Acme demo instrument.')
  })

  it('says a missing contact is missing rather than leaving a blank line', () => {
    const body = composeCaseLogEmail({ ...lucid, contactName: null, contactPhone: null, contactEmail: null }).body
    expect(body).toContain('Contact Person: not recorded on the request')
    expect(body).toContain('Contact Number: not recorded on the request')
    expect(body).not.toContain('Email:')
  })

  it('asks for a de-installation in its own words', () => {
    const body = composeCaseLogEmail({ ...lucid, purpose: 'DE_INSTALLATION' }).body
    expect(body).toContain('D-100 (Demo) de-installation')
    expect(body).not.toContain('Application training')
  })

  /** The KMSCL thread — a booking rather than an address. */
  const kmscl: CaseLogFacts = {
    purpose: 'TENDER_DEMONSTRATION',
    instrument: 'VARIANTnbs newborn screening system',
    serialNumber: null,
    customerName: 'Kerala Medical Services Corporation',
    address: 'Kozhikode',
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    tenderNumber: 'T583(R)',
    // 14 July 2026, 11:00 in IST — 05:30 UTC.
    demonstrationAt: new Date('2026-07-14T05:30:00.000Z'),
    venue: 'Government Medical college, MRU unit, Kozhikode',
    raisedByName: 'Zakalana Roth',
    raisedByEmail: 'zakalana_roth@example.com',
    copyTo: [],
  }

  it('asks for a demonstration against the tender schedule', () => {
    const body = composeCaseLogEmail(kmscl).body
    expect(body).toContain('Please log a service and application support call for the demonstration')
    expect(body).toContain('Tender No - T583(R)')
    expect(body).toContain('Item - VARIANTnbs newborn screening system')
    expect(body).toContain('Venue - Government Medical college, MRU unit, Kozhikode')
  })

  it('writes the date and time the way the schedule reads, in IST', () => {
    // A UTC time on a venue schedule invites somebody to arrive five and a half
    // hours out.
    const body = composeCaseLogEmail(kmscl).body
    expect(body).toContain('Date of Demonstration: 14/07/2026')
    expect(body).toContain('Time - 11:00 AM')
  })

  it('says so when the date is not settled rather than inventing one', () => {
    const body = composeCaseLogEmail({ ...kmscl, demonstrationAt: null }).body
    expect(body).toContain('Date of Demonstration: to be confirmed')
    expect(body).toContain('Time - to be confirmed')
  })

  it('builds a mailto the requestor can actually send', () => {
    const link = mailtoLink(composeCaseLogEmail(lucid))
    expect(link.startsWith('mailto:caselog_india@example.com?')).toBe(true)
    expect(link).toContain('cc=gogan_boylan%40example.com')
    // Spaces must be percent-encoded: a '+' renders literally in a mail body.
    expect(link).not.toContain('+')
    expect(link).toContain('Sr.NO')
  })
})

describe('slots: how a booking picks a unit without seeing one', () => {
  const D = (iso: string) => new Date(iso)
  const today = D('2026-08-22T00:00:00Z')

  it('promises the category term for a fresh unit', () => {
    const due = returnByDate({ today, categoryDays: 45, caseDueDate: null, bufferDays: 5 })
    expect(due?.toISOString().slice(0, 10)).toBe('2026-10-06')
  })

  it('caps the promise at the case wall minus the buffer for a unit already out', () => {
    // 90 category days would run to 20 Nov; the case dies 10 Sep, so the
    // promise is 5 Sep — the buffer is the trip home.
    const due = returnByDate({ today, categoryDays: 90, caseDueDate: D('2026-09-10T00:00:00Z'), bufferDays: 5 })
    expect(due?.toISOString().slice(0, 10)).toBe('2026-09-05')
  })

  it('keeps the category term when the case wall is further away', () => {
    const due = returnByDate({ today, categoryDays: 45, caseDueDate: D('2027-01-10T00:00:00Z'), bufferDays: 5 })
    expect(due?.toISOString().slice(0, 10)).toBe('2026-10-06')
  })

  it('has no fixed date for category D on a fresh unit, and the case wall alone on a live one', () => {
    expect(returnByDate({ today, categoryDays: null, caseDueDate: null, bufferDays: 5 })).toBeNull()
    const due = returnByDate({ today, categoryDays: null, caseDueDate: D('2026-09-10T00:00:00Z'), bufferDays: 5 })
    expect(due?.toISOString().slice(0, 10)).toBe('2026-09-05')
  })

  it('tells the truth when the wall is already behind us', () => {
    const due = returnByDate({ today, categoryDays: null, caseDueDate: D('2026-08-20T00:00:00Z'), bufferDays: 5 })
    expect(due!.getTime()).toBeLessThan(today.getTime())
  })

  const slot = (city: string, stateCode: string | null, atHub: boolean, returnBy: Date | null) => ({
    city,
    stateCode,
    atHub,
    returnBy,
  })

  it('ranks same city, then same state, then the hub, then everywhere else', () => {
    const delhi = { city: 'New Delhi', stateCode: '07' }
    const ranked = rankCandidateSlots(
      [
        slot('Chennai', '33', true, null),
        slot('Mumbai', '27', false, D('2026-09-01T00:00:00Z')),
        slot('New Delhi', '07', false, D('2026-10-01T00:00:00Z')),
        slot('Gurgaon', '07', false, D('2026-09-15T00:00:00Z')),
      ],
      delhi,
    )
    expect(ranked.map((r) => r.city)).toEqual(['New Delhi', 'Gurgaon', 'Chennai', 'Mumbai'])
  })

  it('within a tier, spends the tightest window first and leaves open-ended stock for later', () => {
    const dest = { city: 'Pune', stateCode: '27' }
    const ranked = rankCandidateSlots(
      [
        slot('Pune', '27', false, null),
        slot('Pune', '27', false, D('2026-09-20T00:00:00Z')),
        slot('Pune', '27', false, D('2026-09-01T00:00:00Z')),
      ],
      dest,
    )
    expect(ranked.map((r) => r.returnBy?.toISOString().slice(0, 10) ?? 'open')).toEqual([
      '2026-09-01',
      '2026-09-20',
      'open',
    ])
  })

  it('matches cities regardless of case and spacing', () => {
    expect(slotTier(slot(' chennai ', '33', false, null), { city: 'Chennai', stateCode: '33' })).toBe('SAME_CITY')
  })

  /**
   * The pin code beats the city, and it has to: Mumbai and Delhi are single
   * "cities" spanning tens of kilometres, and an instrument twenty minutes away
   * is a different proposition from one across town.
   */
  describe('the pin code, where the address carries one', () => {
    const pinned = (city: string, pincode: string | null) => ({
      city,
      stateCode: '27',
      pincode,
      atHub: false,
      returnBy: null,
    })

    it('puts the same postal code above the same city', () => {
      const dest = { city: 'Mumbai', stateCode: '27', pincode: '400072' }
      expect(slotTier(pinned('Mumbai', '400072'), dest)).toBe('SAME_PIN')
      expect(slotTier(pinned('Mumbai', '400051'), dest)).toBe('SAME_CITY')

      const ranked = rankCandidateSlots([pinned('Mumbai', '400051'), pinned('Mumbai', '400072')], dest)
      expect(ranked[0]!.pincode).toBe('400072')
    })

    /**
     * The failure this prevents: the customer master has no postal code for
     * plenty of addresses. Treating absent-as-equal would gather all of them
     * into one imaginary neighbourhood and rank them above the right answer.
     */
    it('never matches two addresses that both have no pin', () => {
      const dest = { city: 'Pune', stateCode: '27', pincode: null }
      expect(slotTier(pinned('Mumbai', null), dest)).not.toBe('SAME_PIN')
      expect(slotTier(pinned('Mumbai', ''), { ...dest, pincode: '' })).not.toBe('SAME_PIN')
    })

    it('ignores the pin when the destination has none, and falls back to the city', () => {
      const dest = { city: 'Mumbai', stateCode: '27', pincode: null }
      expect(slotTier(pinned('Mumbai', '400072'), dest)).toBe('SAME_CITY')
    })
  })

  /**
   * What a requestor is actually asked: which place it comes from, and only
   * when there is more than one place to choose between.
   */
  describe('the pickup points a booking may collect from', () => {
    const unit = (
      pickupKey: string,
      city: string,
      opts: { pincode?: string | null; returnBy?: Date | null; atHub?: boolean; stateCode?: string } = {},
    ) => ({
      pickupKey,
      pickupLabel: `${pickupKey}, ${city}`,
      city,
      stateCode: opts.stateCode ?? '27',
      pincode: opts.pincode ?? null,
      atHub: opts.atHub ?? false,
      returnBy: opts.returnBy ?? null,
    })

    const dest = { city: 'Mumbai', stateCode: '27', pincode: '400072' }

    it('gathers two units on one shelf into one place, not two choices', () => {
      const points = pickupPointsOf(
        [unit('loc:hub', 'Chennai', { stateCode: '33' }), unit('loc:hub', 'Chennai', { stateCode: '33' })],
        dest,
      )
      expect(points).toHaveLength(1)
      expect(points[0]!.slots).toHaveLength(2)
    })

    it('comes out nearest first when the candidates were ranked first', () => {
      const points = pickupPointsOf(
        rankCandidateSlots(
          [
            unit('loc:hub', 'Chennai', { atHub: true, stateCode: '33' }),
            unit('site:lab', 'Mumbai', { pincode: '400072' }),
            unit('loc:west', 'Pune'),
          ],
          dest,
        ),
        dest,
      )
      expect(points.map((point) => point.key)).toEqual(['site:lab', 'loc:west', 'loc:hub'])
      expect(points.map((point) => point.tier)).toEqual(['SAME_PIN', 'SAME_STATE', 'HUB'])
    })

    /**
     * A place is as near as the nearest thing in it, because any of them could
     * be the one that ships — and it is as tightly held as its tightest unit,
     * because that is the date the booking has to respect.
     */
    it('takes its tier from its nearest unit and its date from its tightest', () => {
      const points = pickupPointsOf(
        rankCandidateSlots(
          [
            unit('site:lab', 'Mumbai', { pincode: '400051', returnBy: new Date('2026-10-01T00:00:00Z') }),
            unit('site:lab', 'Mumbai', { pincode: '400072', returnBy: new Date('2026-09-05T00:00:00Z') }),
          ],
          dest,
        ),
        dest,
      )
      expect(points).toHaveLength(1)
      expect(points[0]!.tier).toBe('SAME_PIN')
      expect(points[0]!.earliestReturnBy?.toISOString().slice(0, 10)).toBe('2026-09-05')
    })

    it('has nothing to offer when nothing is free', () => {
      expect(pickupPointsOf([], dest)).toEqual([])
    })
  })
})

/**
 * The pin/city/state type-ahead. A search layer over the master, and never a
 * gate: what it cannot suggest can still be typed.
 */
describe('places, suggested from the addresses the master already holds', () => {
  const at = (city: string | null, stateCode: string | null, pincode: string | null) => ({ city, stateCode, pincode })

  const master = [
    at('Bhopal', '23', '462024'),
    at('Bhopal', '23', '462024'),
    at('Bhopal', '23', '462003'),
    at('Bhopalgarh', '08', '342601'),
    at('New Delhi', '07', '110029'),
    at('Kanpur Nagar', '09', '208002'),
    at('Pune', '27', null),
    at('Pune', '27', '411045'),
  ]

  it('answers a full pin code with that pin code', () => {
    const [first] = rankPlaces(master, '462024')
    expect(first).toMatchObject({ city: 'Bhopal', stateCode: '23', pincode: '462024' })
  })

  it('treats a partial pin as a prefix, commonest first, and ignores the city entirely', () => {
    const found = rankPlaces(master, '4620')
    expect(found.map((p) => p.pincode)).toEqual(['462024', '462003'])
  })

  /**
   * The failure this prevents: a numeric search falling through to the city
   * match and answering "208" with a town whose name happens to contain it.
   */
  it('never answers a pin search with a town', () => {
    expect(rankPlaces(master, '999').length).toBe(0)
  })

  it('matches a city from its start before its middle', () => {
    const found = rankPlaces(master, 'pur')
    expect(found.map((p) => p.city)).toEqual(['Kanpur Nagar'])
  })

  it('puts the exact city above one that merely begins with it', () => {
    const found = rankPlaces(master, 'bhopal')
    expect(found.map((p) => `${p.city} ${p.pincode}`)).toEqual(['Bhopal 462024', 'Bhopal 462003', 'Bhopalgarh 342601'])
  })

  /**
   * Two addresses in the master say Bhopal 462024 and one says 462003, so the
   * first is the spelling in common use and goes first. The count is the whole
   * reason repeats are gathered rather than de-duplicated at the query.
   */
  it('lets the commonest answer win a tie, and says how common it is', () => {
    const [first, second] = rankPlaces(master, 'bhopal')
    expect(first!.seen).toBe(2)
    expect(second!.seen).toBe(1)
  })

  it('prefers an address that has a pin code over the same city without one', () => {
    const found = rankPlaces(master, 'pune')
    expect(found.map((p) => p.pincode)).toEqual(['411045', null])
  })

  it('drops what it cannot use: no city, or no state to tax it in', () => {
    expect(rankPlaces([at(null, '23', '462024'), at('Bhopal', null, '462024')], 'bhopal')).toEqual([])
  })

  it('reads a spaced pin the way somebody types one', () => {
    expect(rankPlaces(master, '462 024')[0]?.pincode).toBe('462024')
  })
})

/**
 * The window a requestor plans for. It binds nothing — the dates that bind are
 * stamped from what happened — but a plan that is already impossible is worth
 * refusing while somebody can still move a date.
 */
describe('the planned demo window', () => {
  const today = new Date('2026-08-24T00:00:00Z')
  const on = (iso: string) => new Date(`${iso}T00:00:00Z`)

  it('is happy with a window inside the allowance', () => {
    const problems = demoWindowProblems({ demoDate: on('2026-09-01'), expectedReturnDate: on('2026-10-01') }, 45, today)
    expect(problems).toEqual([])
  })

  it('allows exactly the allowance, and refuses one day more', () => {
    const exact = demoWindowProblems({ demoDate: on('2026-09-01'), expectedReturnDate: on('2026-10-16') }, 45, today)
    expect(exact).toEqual([])
    const over = demoWindowProblems({ demoDate: on('2026-09-01'), expectedReturnDate: on('2026-10-17') }, 45, today)
    expect(over.map((p) => p.code)).toEqual(['WINDOW_LONGER_THAN_ALLOWED'])
    expect(over[0]!.message).toContain('46 days')
    expect(over[0]!.message).toContain('allows 45')
  })

  it('refuses a demo date that has already been', () => {
    const problems = demoWindowProblems({ demoDate: on('2026-08-23'), expectedReturnDate: on('2026-09-01') }, 45, today)
    expect(problems.map((p) => p.code)).toEqual(['DEMO_DATE_IN_THE_PAST'])
  })

  it('takes today as future enough — a demo can be today', () => {
    expect(demoWindowProblems({ demoDate: today, expectedReturnDate: on('2026-09-01') }, 45, today)).toEqual([])
  })

  it('refuses a return before the demo', () => {
    const problems = demoWindowProblems({ demoDate: on('2026-09-10'), expectedReturnDate: on('2026-09-01') }, 45, today)
    expect(problems.map((p) => p.code)).toEqual(['RETURN_BEFORE_DEMO'])
  })

  /**
   * A form that reveals one fault per submission is a form people submit four
   * times.
   */
  it('reports everything wrong at once', () => {
    const problems = demoWindowProblems({ demoDate: on('2026-08-01'), expectedReturnDate: on('2026-07-01') }, 45, today)
    expect(problems.map((p) => p.code)).toEqual(['DEMO_DATE_IN_THE_PAST', 'RETURN_BEFORE_DEMO'])
  })

  it('has no opinion on a category with no allowance, or on dates not yet given', () => {
    expect(demoWindowProblems({ demoDate: on('2027-01-01'), expectedReturnDate: on('2028-01-01') }, null, today)).toEqual([])
    expect(demoWindowProblems({ demoDate: null, expectedReturnDate: null }, 45, today)).toEqual([])
    expect(demoWindowProblems({ demoDate: on('2026-09-01'), expectedReturnDate: null }, 45, today)).toEqual([])
  })
})

/**
 * The audit bundle. Hand-rolled, so it is tested against a real unzip rather
 * than against my reading of the spec.
 */
describe('the zip an audit takes away', () => {
  it('writes every entry, and each one comes back byte for byte', () => {
    const zip = buildZip([
      { name: 'challan.pdf', bytes: Buffer.from('%PDF-1.4 challan') },
      { name: 'waybill.pdf', bytes: Buffer.from('%PDF-1.4 waybill') },
    ])
    // Signatures, and the count in the end-of-directory record.
    expect(zip.readUInt32LE(0)).toBe(0x04034b50)
    const end = zip.length - 22
    expect(zip.readUInt32LE(end)).toBe(0x06054b50)
    expect(zip.readUInt16LE(end + 8)).toBe(2)
    expect(zip.includes(Buffer.from('%PDF-1.4 challan'))).toBe(true)
    expect(zip.includes(Buffer.from('%PDF-1.4 waybill'))).toBe(true)
  })

  it('is a valid archive with no entries at all', () => {
    const zip = buildZip([])
    expect(zip.length).toBe(22)
    expect(zip.readUInt32LE(0)).toBe(0x06054b50)
  })

  /**
   * A challan number is DEMO/016/26, which is a path. Left alone it extracts
   * three directories deep, or is refused outright on Windows.
   */
  it('turns a challan number into a file name rather than a path', () => {
    expect(safeEntryName('DEMO/016/26 challan.pdf')).toBe('DEMO-016-26 challan.pdf')
    expect(safeEntryName('a:b*c?d"e<f>g|h')).toBe('a-b-c-d-e-f-g-h')
    expect(safeEntryName('../../etc/passwd')).toBe('etc-passwd')
    expect(safeEntryName('   ')).toBe('document')
  })

  /**
   * A directory per case is what makes a ninety-file bundle readable. Cleaning
   * the whole string instead of each segment turns the folder into a dash.
   */
  it('keeps folders, and cleans each part of the path', () => {
    /*
      A separator the caller wrote is structure and survives; anything inside a
      segment is a name and gets cleaned. Which means a challan number has to be
      turned into a name *before* it becomes a segment — otherwise its slashes
      read as folders, which is exactly what the export does.
    */
    const folder = safeEntryName('RET/052/26')
    expect(safeEntryPath(`CASE-2026-0010/${folder} - challan.html`)).toBe(
      'CASE-2026-0010/RET-052-26 - challan.html',
    )
    expect(safeEntryPath('CASE-2026-0010/a:b*c - x.pdf')).toBe('CASE-2026-0010/a-b-c - x.pdf')
    expect(safeEntryPath('../../etc/passwd')).toBe('etc/passwd')
    expect(safeEntryPath('///')).toBe('document')
  })

  it('numbers duplicates instead of overwriting them', () => {
    const named = uniqueNames([
      { name: 'fsr.pdf', bytes: Buffer.from('a') },
      { name: 'fsr.pdf', bytes: Buffer.from('b') },
      { name: 'fsr.pdf', bytes: Buffer.from('c') },
    ])
    expect(named.map((e) => e.name)).toEqual(['fsr.pdf', 'fsr (2).pdf', 'fsr (3).pdf'])
  })

  it('records a CRC that is not zero for real content', () => {
    const zip = buildZip([{ name: 'x.txt', bytes: Buffer.from('hello') }])
    expect(zip.readUInt32LE(14)).not.toBe(0)
    // The same bytes always hash the same way, which is what makes it a check.
    const again = buildZip([{ name: 'x.txt', bytes: Buffer.from('hello') }])
    expect(zip.readUInt32LE(14)).toBe(again.readUInt32LE(14))
  })
})

/**
 * The audit manifest. Two audiences reading the same movements: logistics on the
 * outside, usage on the inside.
 */
describe('the audit manifest', () => {
  const D = (iso: string) => new Date(`${iso}T00:00:00Z`)
  const now = D('2026-09-01')

  const leg = (over: Partial<ManifestLeg> = {}): ManifestLeg => ({
    legId: 'l1',
    challanNumber: 'DEMO/016/26',
    challanDate: D('2026-08-01'),
    direction: 'FORWARD',
    legSequence: 1,
    status: 'DELIVERED',
    from: 'Chennai demo room',
    to: 'AIIMS Delhi',
    toCity: 'New Delhi',
    carrierCode: 'BLUEDART',
    awbNumber: '692184',
    ewayBillNumber: '381004',
    movementValue: '201787',
    dispatchedAt: D('2026-08-02'),
    deliveredAt: D('2026-08-05'),
    installedAt: D('2026-08-06'),
    deInstalledAt: null,
    releasedAt: null,
    grnRecordedAt: null,
    cancelledAt: null,
    serviceCaseNumber: 'SR-9001',
    papers: [],
    ...over,
  })

  const demoCase = (over: Partial<ManifestCase> = {}): ManifestCase => ({
    caseRef: 'CASE-2026-0001',
    caseStatus: 'OPEN',
    instrument: 'GELIMAGER GO',
    serialNumber: '418BR36191',
    assetNumber: '169000346',
    customer: 'AIIMS Delhi',
    requestor: 'Arjun Pike',
    division: 'LSG',
    purpose: 'Sales — Evaluation',
    firstDispatchedAt: D('2026-08-02'),
    grnAt: null,
    statutoryLimitDays: 180,
    legs: [leg()],
    ...over,
  })

  it('gives the logistics sheet the dates and the two durations that matter', () => {
    const { logistics } = auditManifest([demoCase()], now)
    const row = logistics[0]!
    const at = (name: (typeof LOGISTICS_HEADERS)[number]) => row[LOGISTICS_HEADERS.indexOf(name)]
    expect(at('Challan')).toBe('DEMO/016/26')
    expect(at('Days in transit')).toBe(3)
    // Out on 2 Aug, still out on 1 Sep.
    expect(at('Days out of the warehouse')).toBe(30)
    expect(at('Received back at Chennai')).toBe('')
  })

  it('stops counting the days out once it is back', () => {
    const { logistics, instruments } = auditManifest(
      [demoCase({ grnAt: D('2026-08-20') })],
      now,
    )
    expect(logistics[0]![LOGISTICS_HEADERS.indexOf('Days out of the warehouse')]).toBe(18)
    expect(instruments[0]![INSTRUMENT_HEADERS.indexOf('Days on the statutory clock')]).toBe(18)
  })

  it('names every place it was taken, in order, and only the outward stops', () => {
    const three = demoCase({
      legs: [
        leg({ legSequence: 1, to: 'AIIMS Delhi', toCity: 'New Delhi' }),
        leg({ legSequence: 2, to: 'PGIMER', toCity: 'Chandigarh' }),
        leg({ legSequence: 3, direction: 'RETURN', to: 'Chennai demo room', toCity: 'Chennai' }),
      ],
    })
    expect(itinerary(three.legs)).toBe('AIIMS Delhi, New Delhi → PGIMER, Chandigarh')
  })

  it('does not repeat a place the instrument simply stayed at', () => {
    expect(
      itinerary([
        leg({ legSequence: 1, to: 'AIIMS Delhi', toCity: 'New Delhi' }),
        leg({ legSequence: 2, to: 'AIIMS Delhi', toCity: 'New Delhi' }),
      ]),
    ).toBe('AIIMS Delhi, New Delhi')
  })

  it('says who, why and for whom on the instrument sheet', () => {
    const { instruments } = auditManifest([demoCase()], now)
    const row = instruments[0]!
    const at = (name: (typeof INSTRUMENT_HEADERS)[number]) => row[INSTRUMENT_HEADERS.indexOf(name)]
    expect(at('Requested by')).toBe('Arjun Pike')
    expect(at('Customer')).toBe('AIIMS Delhi')
    expect(at('Purpose')).toBe('Sales — Evaluation')
    expect(at('Service call')).toBe('SR-9001')
    expect(at('Serial')).toBe('418BR36191')
  })

  it('counts days in use from the installation, not the dispatch', () => {
    const { instruments } = auditManifest(
      [demoCase({ legs: [leg({ installedAt: D('2026-08-06'), releasedAt: D('2026-08-26') })] })],
      now,
    )
    expect(instruments[0]![INSTRUMENT_HEADERS.indexOf('Days installed and in use')]).toBe(20)
  })

  /**
   * A row full of blanks is an audit finding. Dropping it hides one.
   */
  it('keeps a movement that has recorded almost nothing', () => {
    const bare = demoCase({
      firstDispatchedAt: null,
      legs: [leg({ dispatchedAt: null, deliveredAt: null, installedAt: null, serviceCaseNumber: null })],
    })
    const { logistics, instruments } = auditManifest([bare], now)
    expect(logistics).toHaveLength(1)
    expect(logistics[0]![LOGISTICS_HEADERS.indexOf('Days in transit')]).toBe('')
    expect(instruments[0]![INSTRUMENT_HEADERS.indexOf('Days on the statutory clock')]).toBe('')
  })

  it('lists every paper with its hash, and says which DIMS made itself', () => {
    const { documents } = auditManifest(
      [
        demoCase({
          legs: [
            leg({
              papers: [
                { label: 'Delivery challan', fileName: 'c.html', sizeBytes: 10, sha256: 'aa', uploadedAt: D('2026-08-01'), generated: true },
                { label: 'Waybill slip', fileName: 'w.pdf', sizeBytes: 20, sha256: 'bb', uploadedAt: D('2026-08-02'), generated: false },
              ],
            }),
          ],
        }),
      ],
      now,
    )
    expect(documents.map((r) => r[DOCUMENT_HEADERS.indexOf('Origin')])).toEqual(['Generated by DIMS', 'Uploaded'])
    expect(documents.map((r) => r[DOCUMENT_HEADERS.indexOf('SHA-256')])).toEqual(['aa', 'bb'])
  })

  it('is stable: the same input twice is the same workbook', () => {
    const first = auditManifest([demoCase()], now)
    const second = auditManifest([demoCase()], now)
    expect(first).toEqual(second)
  })
})

describe('bookable: available to promise, and legal to promise', () => {
  const free: UnitCustody = { status: 'AVAILABLE', currentCaseId: null, liveLegStatus: null, caseIsOpen: false }
  const released: UnitCustody = { status: 'AT_DESTINATION', currentCaseId: 'case-1', liveLegStatus: 'RELEASED', caseIsOpen: true }

  it('blocks a unit past its statutory days when the switch is on', () => {
    expect(isBookable(released, { elapsedDays: 181, limitDays: 180 }, true)).toBe(false)
    expect(isBookable(released, { elapsedDays: 179, limitDays: 180 }, true)).toBe(true)
  })

  it('offers it again when the switch is off — the business chose the risk', () => {
    expect(isBookable(released, { elapsedDays: 181, limitDays: 180 }, false)).toBe(true)
  })

  it('treats a fresh unit and an unstarted clock as bookable either way', () => {
    expect(isBookable(free, null, true)).toBe(true)
    expect(isBookable(free, { elapsedDays: null, limitDays: 180 }, true)).toBe(true)
  })

  it('never books what is not promisable at all', () => {
    const held: UnitCustody = { status: 'RESERVED', currentCaseId: null, liveLegStatus: null, caseIsOpen: false }
    expect(isBookable(held, null, false)).toBe(false)
  })
})

describe('the auto-return trigger', () => {
  const base = {
    caseStatus: 'OPEN',
    firstDispatchedAt: new Date('2026-03-01T00:00:00Z'),
    grnAt: null,
    statutoryDueDate: new Date('2026-08-30T00:00:00Z'),
    hasLiveReturnLeg: false,
    liveLegStatus: 'IN_USE',
  }
  const now = new Date('2026-08-22T00:00:00Z')

  it('fires inside the lead window and not outside it', () => {
    expect(shouldRaiseAutoReturn(base, 10, now)).toBe(true)
    expect(shouldRaiseAutoReturn({ ...base, statutoryDueDate: new Date('2026-09-15T00:00:00Z') }, 10, now)).toBe(false)
  })

  it('stands down when a human already raised the return — the leg itself is the idempotency', () => {
    expect(shouldRaiseAutoReturn({ ...base, hasLiveReturnLeg: true }, 10, now)).toBe(false)
  })

  it('skips a leg that is not in a returnable state', () => {
    expect(shouldRaiseAutoReturn({ ...base, liveLegStatus: 'DISPATCHED' }, 10, now)).toBe(false)
    expect(shouldRaiseAutoReturn({ ...base, liveLegStatus: 'RELEASED' }, 10, now)).toBe(true)
    expect(shouldRaiseAutoReturn({ ...base, liveLegStatus: 'DELIVERED' }, 10, now)).toBe(true)
  })

  it('skips closed cases, unstarted clocks and received returns', () => {
    expect(shouldRaiseAutoReturn({ ...base, caseStatus: 'CLOSED' }, 10, now)).toBe(false)
    expect(shouldRaiseAutoReturn({ ...base, firstDispatchedAt: null }, 10, now)).toBe(false)
    expect(shouldRaiseAutoReturn({ ...base, grnAt: new Date() }, 10, now)).toBe(false)
    expect(shouldRaiseAutoReturn({ ...base, statutoryDueDate: null }, 10, now)).toBe(false)
  })

  it('follows the configured lead, not a constant', () => {
    const nineDaysOut = { ...base, statutoryDueDate: new Date('2026-08-31T00:00:00Z') }
    expect(shouldRaiseAutoReturn(nineDaysOut, 10, now)).toBe(true)
    expect(shouldRaiseAutoReturn(nineDaysOut, 5, now)).toBe(false)
  })
})

/**
 * Links in a body. One notation, parsed in one place, so what a sender previews
 * is what the reader gets.
 */
describe('links in a notification body', () => {
  it('reads the written notation and keeps the label', () => {
    const runs = parseBody('Open it here: [the docket](https://dims.example/legs/1/docket.html) and sign it.')
    expect(runs.filter((r) => r.kind === 'link')).toEqual([
      { kind: 'link', text: 'the docket', url: 'https://dims.example/legs/1/docket.html' },
    ])
    expect(runs.map((r) => r.text).join('')).toBe('Open it here: the docket and sign it.')
  })

  it('links a pasted URL, and leaves the sentence out of it', () => {
    const runs = parseBody('See https://dims.example/cases/7.')
    expect(runs).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'https://dims.example/cases/7', url: 'https://dims.example/cases/7' },
      { kind: 'text', text: '.' },
    ])
  })

  /**
   * The failure this prevents: a URL already inside [label](url) being matched
   * again by the bare-URL pass and rendered twice.
   */
  it('never links the same URL twice', () => {
    const runs = parseBody('[a](https://x.example/a) and [b](https://x.example/b)')
    expect(runs.filter((r) => r.kind === 'link').map((r) => r.text)).toEqual(['a', 'b'])
  })

  /**
   * A body is written by a person and read by a mail client. Schemes that do
   * something other than open a page have no business being turned into links.
   */
  it('leaves anything that is not http or https as plain text', () => {
    expect(hasLinks('javascript:alert(1)')).toBe(false)
    expect(hasLinks('[click](javascript:alert(1))')).toBe(false)
    expect(hasLinks('data:text/html;base64,AAAA')).toBe(false)
    expect(hasLinks('mailto:someone@example.com')).toBe(false)
  })

  it('says when a body carries no links at all', () => {
    expect(hasLinks('Print the docket and sign the challan where marked.')).toBe(false)
  })
})

describe('the docket email', () => {
  const base = {
    challanNumber: 'DEMO/031/26',
    caseRef: 'CASE-2026-0021',
    instrument: 'ELECTROPHORESIS KIT N363',
    serialNumber: '624BR860787',
    pickupPlaceName: 'AIIMS Delhi',
    destinationName: 'CANCER RESEARCH INSTITUTE',
    destinationCity: 'Mumbai',
    carrierName: 'Blue Dart',
    awbNumber: '69218400461',
    ewayBillNumber: '341003454321',
    warehouseEmail: 'contact-b20549@outside.example',
    requestorName: 'Arjun Pike',
    requestorEmail: 'arjun.pike@example.com',
    shipToContactEmail: 'contact-c64610@outside.example',
    senderName: 'Jorja Dornan',
  }

  it('sends a field pickup to the requestor, cc the site contact', () => {
    const email = composeDocketEmail({ ...base, pickupAtWarehouse: false })
    expect(email.to).toBe('arjun.pike@example.com')
    expect(email.cc).toEqual(['contact-c64610@outside.example'])
    expect(email.spocMissing).toBe(false)
    expect(email.subject).toContain('DEMO/031/26')
    expect(email.body).toContain('E-way bill 341003454321')
    expect(email.body).toContain('waybill 69218400461')
  })

  it('sends a warehouse pickup to the demo room contact, and copies the requestor', () => {
    const toWarehouse = docketRecipients({ ...base, pickupAtWarehouse: true, warehouseContactName: 'Murugan' })
    expect(toWarehouse.to).toBe('contact-b20549@outside.example')
    expect(toWarehouse.toName).toBe('Murugan')
    expect(toWarehouse.cc).toEqual(['arjun.pike@example.com'])
    expect(toWarehouse.rule).toBe('the demo room contact')
    expect(toWarehouse.note).toBeNull()
  })

  /**
   * Jorja, at the exploratory round: the docket for a box in Chennai reached
   * Sheila, because the demo room had no mailbox and the requestor was the
   * fallback. The fallback is the Sales Admin the matrix names for the
   * requestor's lane — the desk can hand it on; a requestor in Pune cannot.
   */
  describe('with no mailbox for the demo room', () => {
    const noMailbox = { ...base, pickupAtWarehouse: true, warehouseEmail: null }
    const desk = { email: 'jorja.dornan@example.com', name: 'Jorja Dornan' }

    it("goes to the lane's Sales Admin, copies the requestor, and says why", () => {
      const email = composeDocketEmail({ ...noMailbox, desk })
      expect(email.to).toBe('jorja.dornan@example.com')
      expect(email.cc).toEqual(['arjun.pike@example.com'])
      expect(email.spocMissing).toBe(true)
      expect(email.body).toContain('Hello Jorja,')
      expect(email.body).toContain('no mailbox on file')
      const who = docketRecipients({ ...noMailbox, desk })
      expect(who.rule).toBe("Sales Admin for Arjun Pike's bookings")
      expect(who.note).toBe(
        'The demo room has no mailbox on file, so this goes to Jorja Dornan, the Sales Admin for Arjun Pike.',
      )
    })

    it('goes to the requestor only when the matrix names nobody', () => {
      const email = composeDocketEmail(noMailbox)
      expect(email.to).toBe('arjun.pike@example.com')
      expect(email.cc).toEqual([])
      expect(email.spocMissing).toBe(true)
      expect(docketRecipients(noMailbox).note).toBe('The demo room has no mailbox on file, so this goes to Arjun Pike.')
    })
  })

  it('reaches a pickup contact the desk recorded, and copies the requestor', () => {
    const who = docketRecipients({
      ...base,
      pickupAtWarehouse: false,
      pickupContactEmail: 'contact-fe27e7@outside.example',
      pickupContactName: 'Alisha Butala',
    })
    expect(who.to).toBe('contact-fe27e7@outside.example')
    expect(who.toName).toBe('Alisha Butala')
    expect(who.cc).toEqual(['arjun.pike@example.com', 'contact-c64610@outside.example'])
    expect(who.rule).toBe('handing over the box')
  })

  /**
   * On the way home the papers go to whoever hands the box to the courier —
   * the holder — and Chennai is copied so somebody there knows one is coming.
   * It used to be the other way round: addressed to Chennai's returns contact,
   * who had nothing to hand over, with the holder only copied.
   */
  describe('the trip home', () => {
    const home = { ...base, homeward: true, returnsEmail: 'chennai.returns@example.com' }

    it('goes to whoever is handing it over, and copies whoever is expecting it', () => {
      const email = composeDocketEmail({ ...home, pickupAtWarehouse: false })
      expect(email.to).toBe('arjun.pike@example.com')
      expect(email.cc).toEqual(['chennai.returns@example.com'])
      expect(email.spocMissing).toBe(false)
    })

    it("copies the lane's Sales Admin when nobody at Chennai is on file, and says so", () => {
      const desk = { email: 'jorja.dornan@example.com', name: 'Jorja Dornan' }
      const who = docketRecipients({ ...home, returnsEmail: null, pickupAtWarehouse: false, desk })
      expect(who.to).toBe('arjun.pike@example.com')
      expect(who.cc).toEqual(['jorja.dornan@example.com'])
      expect(who.note).toBe('Nobody at Chennai is on file to expect it, so Jorja Dornan is copied.')

      const nobody = docketRecipients({ ...home, returnsEmail: null, pickupAtWarehouse: false })
      expect(nobody.cc).toEqual([])
      expect(nobody.note).toBe('Nobody at Chennai is on file to expect it. Add the returns contact on Master data.')
    })

    /** The trip out is unaffected: that is the other person's box. */
    it('does not take the outbound docket with it', () => {
      const out = composeDocketEmail({ ...base, pickupAtWarehouse: true, returnsEmail: 'chennai.returns@example.com' })
      expect(out.to).toBe('contact-b20549@outside.example')
    })
  })

  describe("the lane's Sales Admin", () => {
    const jorja = { email: 'jorja.dornan@example.com', displayName: 'Jorja Dornan' }
    const chavvi = { email: 'chavvi.hare@example.com', displayName: 'Chavvi Hare' }

    it("reads the booking's own division first, then any lane", () => {
      const lanes = [
        { division: 'CDG', desk: jorja },
        { division: 'LSG', desk: chavvi },
      ]
      expect(laneDesk(lanes, 'LSG')).toEqual({ email: chavvi.email, name: 'Chavvi Hare' })
      expect(laneDesk(lanes, 'DIAG')).toEqual({ email: jorja.email, name: 'Jorja Dornan' })
    })

    it('falls back to whoever passed the desk step, and then to nobody', () => {
      expect(laneDesk([], 'LSG', chavvi)).toEqual({ email: chavvi.email, name: 'Chavvi Hare' })
      expect(laneDesk([{ division: 'LSG', desk: null }], 'LSG')).toBeNull()
    })
  })

  /**
   * The facts as a table under the message (Jorja: "tabular"): what it is,
   * both ends in full, the booking, the e-way bill, every paper. Rendered
   * from the movement, so the sender writes the message and never the list.
   */
  describe('as a table', () => {
    const full = {
      ...base,
      pickupAtWarehouse: true,
      pickupPlaceName: 'Acme Life Sciences India Pvt Ltd — Chennai demo room',
      pickupAddress: 'No 116, Devaneri Village Road, Sholavaram, Chennai, Tamil Nadu 600067',
      pickupContactName: 'Murugan',
      pickupContactPhone: '+91 9000000003',
      destinationAddress: '12 Parel Road, Mumbai, Maharashtra 400012',
      destinationContactName: 'Katie Ganly',
      destinationContactPhone: '9876500033',
      declaredValue: '281854.23',
      papers: [{ label: 'Waybill slip', fileName: 'bluedart-waybill.pdf' }],
    }

    it('lays out both ends in full, the booking and every paper', () => {
      const email = composeDocketEmail(full)
      expect(email.rows.map((row) => row.label)).toEqual([
        'Consignment',
        'Challan',
        'Collect from',
        'Deliver to',
        'Carrier',
        'E-way bill',
        'In the envelope',
      ])
      const said = Object.fromEntries(email.rows.map((row) => [row.label, row.value]))
      expect(said.Consignment).toBe('ELECTROPHORESIS KIT N363 · serial 624BR860787\nDeclared value ₹2,81,854')
      expect(said['Collect from']).toContain('Sholavaram, Chennai, Tamil Nadu 600067')
      expect(said['Collect from']).toContain('Murugan · +91 9000000003')
      expect(said['Deliver to']).toBe('CANCER RESEARCH INSTITUTE\n12 Parel Road, Mumbai, Maharashtra 400012\nKatie Ganly · 9876500033')
      expect(said['In the envelope']).toBe(
        'Delivery challan DEMO/031/26\nE-way bill 341003454321\nWaybill slip — bluedart-waybill.pdf',
      )
      expect(email.html).toContain('<table')
      expect(email.html).toContain('Waybill slip — bluedart-waybill.pdf')
      expect(email.intro).not.toContain('Waybill slip')
    })

    it('puts the same rows under whatever the sender wrote', () => {
      const email = composeDocketEmail(full)
      const mine = 'Hello Murugan,\n\nThe gate closes at four. See [the docket](https://dims.example/api/legs/1/docket.html).'
      const sent = renderDocket(mine, email.rows, 'Jorja Dornan')
      expect(sent.body.startsWith(mine)).toBe(true)
      expect(sent.body).toContain('In the envelope: Delivery challan DEMO/031/26 · E-way bill 341003454321')
      expect(sent.html).toContain('<a href="https://dims.example/api/legs/1/docket.html"')
      expect(sent.html).toContain('The gate closes at four.')
      expect(sent.html).not.toContain('<script')
    })

    it('escapes what the sender typed', () => {
      const sent = renderDocket('<img src=x onerror=alert(1)>', [], 'Jorja Dornan')
      expect(sent.html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    })
  })

  it('leaves the e-way line out when the movement needed none', () => {
    const email = composeDocketEmail({ ...base, pickupAtWarehouse: false, ewayBillNumber: null })
    expect(email.body).not.toContain('E-way bill')
  })

  it('names the booking token while the waybill is still on the slip', () => {
    // Blue Dart returns a token at booking; the airway bill only comes back
    // with the pickup person. The docket must not call the one the other.
    const email = composeDocketEmail({ ...base, pickupAtWarehouse: false, awbNumber: null, carrierToken: 'BD-400461' })
    expect(email.body).toContain('booking token BD-400461')
    expect(email.body).not.toContain('waybill null')
    expect(email.body).toContain('the courier brings the waybill slip')
  })
})

describe('the printable challan, rendered from the stored snapshot alone', () => {
  const snapshot = {
    challanNumber: 'DEMO/031/26',
    issuedAt: '2026-08-22T10:00:00Z',
    issuedBy: 'Jorja Dornan',
    direction: 'FORWARD',
    caseRef: 'CASE-2026-0021',
    legSequence: 1,
    supplyType: 'INTER_STATE',
    placeOfSupply: { state: 'Delhi', code: '07' },
    consigner: { name: 'Acme Life Sciences India Pvt Ltd', gstin: '33ZZSCZ6769C1ZM', address: 'Chennai' },
    issuer: { name: 'Acme Life Sciences India Pvt Ltd', gstin: '33ZZSCZ6769C1ZM', address: 'Chennai' },
    consignee: { name: 'AIIMS <Delhi>', gstin: null, address: 'Nielsen Nagar, New Delhi' },
    lines: [
      {
        lineNumber: 1,
        description: 'ELECTROPHORESIS KIT N363',
        catalogueNumber: '12003153',
        serialNumber: '624BR860787',
        hsnCode: '90275090',
        gstRate: '18',
        taxableValue: '189871',
        cgst: '0',
        sgst: '0',
        igst: '34176.78',
        lineTotal: '224047.78',
      },
    ],
    totals: { taxable: '189871', cgst: '0', sgst: '0', igst: '34176.78', inclTax: '224047.78' },
    remark: 'This is a Demo Item for Demonstration purpose. Not for sale',
  }

  it('prints the number, the lakh-grouped money and the three parties', () => {
    const html = renderChallanHtml(snapshot)
    expect(html).toContain('DEMO/031/26')
    expect(html).toContain('₹1,89,871')
    expect(html).toContain('₹2,24,048')
    expect(html).toContain('Consigner')
    expect(html).toContain('Issuer')
    expect(html).toContain('Consignee')
    expect(html).toContain('IGST')
    /**
     * Every tax pair prints, zeros included, on an inter-state challan too.
     * This used to assert the opposite — CGST absent when IGST applied — and
     * that was the layout finance then rejected: their form carries all four
     * columns and shows 0 where nothing is due.
     */
    expect(html).toContain('CGST')
    expect(html).toContain('Cess')
  })

  it('renders a snapshot written before the finance layout, filling what it did not record', () => {
    // The fixture above IS the old shape: no quantity, unit value, per-tax
    // rates or cess. Nothing about it is rewritten on disk; the renderer fills
    // in from facts that were true of every such snapshot.
    const html = renderChallanHtml(snapshot)
    // quantity was always 1, and the unit value was the taxable value
    expect(html).toMatch(/<td class="num">1<\/td>\s*<td class="num mono">₹1,89,871<\/td>/)
    // inter-state: IGST at the GST rate, CGST and SGST at nothing
    expect(html).toContain('18%')
    expect(html).toContain('<td class="num">0</td><td class="num mono">₹0</td>')
    // the catalogue number is its own column now, not a sub-line
    expect(html).toContain('<td class="mono">12003153</td>')
    expect(html).not.toContain('class="sub mono"')
  })

  it('prints what a new snapshot records, and prints the copy strip blank', () => {
    const html = renderChallanHtml({
      ...snapshot,
      supplyType: 'INTRA_STATE',
      placeOfSupply: { state: 'Tamil Nadu', code: '33' },
      consigner: { ...snapshot.consigner, contactName: 'Murugan', contactPhone: '9000000003' },
      lines: [
        {
          ...snapshot.lines[0]!,
          quantity: 2,
          unitValue: '5000',
          taxableValue: '10000',
          cgstRate: '9',
          cgst: '900',
          sgstRate: '9',
          sgst: '900',
          igstRate: '0',
          igst: '0',
          cessRate: '0',
          cess: '0',
          lineTotal: '11800',
        },
      ],
      totals: { taxable: '10000', cgst: '900', sgst: '900', igst: '0', cess: '0', inclTax: '11800' },
    })
    expect(html).toContain('<td class="num">2</td>')
    expect(html).toContain('₹5,000')
    expect(html).toContain('9%')
    expect(html).toContain('Murugan')
    expect(html).toContain('9000000003')
    expect(html).toContain('Original Copy (For Consignee)')
    expect(html).toContain('Triplicate Copy (For Consignor)')
    // The case reference is the system's, not the paper's.
    expect(html).not.toContain('CASE-2026-0021')
    // An unregistered party prints URP, the way finance writes it.
    expect(html).toContain('URP')
  })

  it('names the state half UTGST where the place of supply is a union territory', () => {
    const chandigarh = renderChallanHtml({ ...snapshot, placeOfSupply: { state: 'Chandigarh', code: '04' } })
    expect(chandigarh).toContain('UTGST ₹0')
    expect(renderChallanHtml(snapshot)).toContain('SGST ₹0')
  })

  it('escapes what came from the outside world', () => {
    const html = renderChallanHtml(snapshot)
    expect(html).toContain('AIIMS &lt;Delhi&gt;')
    expect(html).not.toContain('AIIMS <Delhi>')
  })

  /**
   * The whole chain, twice: a delivery address in, a taxed challan out.
   *
   * Both of these were wrong in UAT, and the unit tests above could not have
   * caught it — they proved the split given a supply type, and the fault was
   * that the supply type was derived from the customer's registration instead
   * of from where the box was going. So this one starts where a person starts:
   * an address.
   */
  describe('the split a delivery address produces', () => {
    const CHENNAI_GSTIN = '33ZZSCZ6769C1ZM'

    const challanFor = (deliverTo: { state: string; gstin?: string | null }) => {
      const place = placeOfSupplyFor(deliverTo)
      if (!place) throw new Error(`no place of supply for ${deliverTo.state}`)
      const type = supplyType(CHENNAI_GSTIN.slice(0, 2), place.stateCode)
      const tax = computeLineTax({ taxableValue: '100000', gstRate: '18' }, type)
      const line = {
        ...snapshot.lines[0]!,
        taxableValue: '100000',
        cgstRate: tax.cgstRate.toString(),
        cgst: tax.cgstAmount.toString(),
        sgstRate: tax.sgstRate.toString(),
        sgst: tax.sgstAmount.toString(),
        igstRate: tax.igstRate.toString(),
        igst: tax.igstAmount.toString(),
        cessRate: tax.cessRate.toString(),
        cess: tax.cessAmount.toString(),
        lineTotal: tax.lineTotal.toString(),
      }
      const totals = sumLegTotals([{ taxableValue: '100000', tax }])
      return renderChallanHtml({
        ...snapshot,
        supplyType: type,
        placeOfSupply: { state: deliverTo.state, code: place.stateCode },
        lines: [line],
        totals: {
          taxable: totals.totalTaxable.toString(),
          cgst: totals.totalCgst.toString(),
          sgst: totals.totalSgst.toString(),
          igst: totals.totalIgst.toString(),
          inclTax: totals.totalInclTax.toString(),
        },
      })
    }

    /**
     * Chennai to Chennai, for a customer registered in Maharashtra. This
     * printed a single IGST line — the movement never left Tamil Nadu.
     */
    it('is CGST and SGST for a delivery inside Tamil Nadu, whoever the customer is', () => {
      const html = challanFor({ state: 'Tamil Nadu', gstin: '27AABCU9603R1ZS' })
      expect(html).toContain('CGST ₹9,000')
      expect(html).toContain('SGST ₹9,000')
      expect(html).toContain('IGST ₹0')
      expect(html).toContain('Tamil Nadu (33)')
      expect(html).toContain('₹1,18,000')
    })

    it('is a single IGST line for a delivery outside it', () => {
      const html = challanFor({ state: 'Maharashtra', gstin: '27AABCU9603R1ZS' })
      expect(html).toContain('IGST ₹18,000')
      expect(html).toContain('CGST ₹0')
      expect(html).toContain('SGST ₹0')
      expect(html).toContain('Maharashtra (27)')
      expect(html).toContain('₹1,18,000')
    })

    /** `1234567990` in a GSTIN box once taxed a Bhopal delivery in Arunachal. */
    it('does not let a value that is not a GSTIN decide the state', () => {
      const html = challanFor({ state: 'Madhya Pradesh', gstin: '1234567990' })
      expect(html).toContain('Madhya Pradesh (23)')
      expect(html).toContain('IGST ₹18,000')
    })

    it('prints the cess column at nil rather than leaving it to be assumed', () => {
      expect(challanFor({ state: 'Tamil Nadu' })).toContain('Cess')
    })
  })

  it('watermarks a cancelled challan without touching its content', () => {
    const html = renderChallanHtml(snapshot, { cancelledAt: '2026-08-25T00:00:00Z' })
    expect(html).toContain('CANCELLED')
    expect(html).toContain('₹1,89,871')
  })

  it('carries no scripts and no external requests — it has to print anywhere', () => {
    const html = renderChallanHtml(snapshot)
    expect(html).not.toContain('<script')
    expect(html).not.toMatch(/src=|href=/)
  })

  it('writes the amount in words the Indian way', () => {
    expect(amountInWords(224048)).toBe('Rupees two lakh twenty four thousand forty eight only')
    expect(amountInWords(10000000)).toBe('Rupees one crore only')
    expect(amountInWords(0)).toBe('Rupees zero only')
  })
})

describe('which files may be attached', () => {
  it('takes the Office types by their declared type', () => {
    expect(isAcceptedUpload('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'po.xlsx')).toBe(true)
    expect(isAcceptedUpload('application/vnd.ms-excel', 'auth-form.xls')).toBe(true)
    expect(isAcceptedUpload('application/vnd.ms-outlook', 'thread.msg')).toBe(true)
  })

  it('lets the name decide when the browser sends a generic type', () => {
    // Windows without the Office MIME registration, or a file out of a zip.
    expect(isAcceptedUpload('application/octet-stream', 'Customer PO.xlsx')).toBe(true)
    expect(isAcceptedUpload('', 'scan.PDF')).toBe(true)
    expect(isAcceptedUpload('application/octet-stream', 'setup.exe')).toBe(false)
  })

  it('refuses a known wrong type whatever the name says', () => {
    expect(isAcceptedUpload('video/mp4', 'demo.pdf')).toBe(false)
    expect(isAcceptedUpload('text/html', 'page.xlsx')).toBe(false)
  })
})
