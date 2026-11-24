import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { leg as baseLeg } from './journey/fixtures'

/**
 * Every test here is about a movement whose pickup is already booked — that is
 * where the desk's questions start — so the booking is the default rather than
 * something each test has to set up.
 */
const leg = (over: Partial<LegSummary> = {}) =>
  baseLeg({
    status: 'PICKUP_BOOKED',
    carrierCode: 'BLUEDART',
    carrierToken: 'TOK-1',
    boxCount: 2,
    approxWeightKg: 34,
    dispatchMode: 'AIR',
    pickupFormDrawn: true,
    ...over,
  })
import type { LegSummary } from '../api/client'
import { EWAY_PAPER, EWAY_PAPERS } from './eway'
import {
  TRAVELS_WITH_THE_BOX,
  docketDefaults,
  bookingChanges,
  docketRecipientNote,
  docketToLine,
  docketWarnings,
  type DocketWarningCode,
  type EnvelopePaper, deskStep, waitsOnTheHolder } from './desk'

describe('the step the desk owes', () => {
  it('asks for the docket once the pickup is booked', () => {
    expect(deskStep(leg())).toEqual({ key: 'DOCKET', label: 'Send the docket' })
  })

  // The e-way bill before the docket, and the number and its paper as one act.
  it('asks for the e-way bill before the docket, when one is owed', () => {
    expect(deskStep(leg({ ewayBillRequired: true }))).toEqual({ key: 'EWAY', label: 'Record the e-way bill' })
    const recorded = { ewayBillRequired: true, ewayBillNumber: '123456789012', ewayBillPartBAttached: true }
    expect(deskStep(leg(recorded))?.key).toBe('DOCKET')
  })

  it('moves on with the number alone, because Part B follows it (28-Sep-2026)', () => {
    expect(deskStep(leg({ ewayBillRequired: true }))?.key).toBe('EWAY')
    expect(deskStep(leg({ ewayBillRequired: true, ewayBillNumber: '123456789012' }))?.key).toBe('DOCKET')
    expect(deskStep(leg({ docketSentAt: '2026-09-12T09:00:00Z' }))).toBeNull()
  })

  it('owes nothing while the pickup itself is still a transition the table offers', () => {
    expect(deskStep(leg({ status: 'CHALLAN_GENERATED' }))).toBeNull()
    expect(deskStep(leg({ status: 'SIGNED' }))).toBeNull()
  })

  /**
   * The pickup request is the paper somebody sends the carrier to *be* given a
   * booking token, so it comes before the booking — and it was reachable only
   * from inside a sheet titled "Record the pickup booking", which is the step
   * after it. Jorja went looking for it on a return and found the booking.
   */
  describe('the pickup request', () => {
    it('is the step, before the booking, once there is a challan to print against', () => {
      expect(deskStep(leg({ status: 'CHALLAN_GENERATED', pickupFormDrawn: false }))).toEqual({
        key: 'PICKUP_FORM',
        label: 'Send the pickup request',
      })
    })

    it('says the same on a return, which is where it was missing', () => {
      expect(
        deskStep(leg({ status: 'CHALLAN_GENERATED', direction: 'RETURN', pickupFormDrawn: false }))?.key,
      ).toBe('PICKUP_FORM')
    })

    it('waits for a challan, because it prints against the number', () => {
      expect(deskStep(leg({ status: 'CHALLAN_GENERATED', challanNumber: null, pickupFormDrawn: false }))).toBeNull()
    })

    it('stops asking once the pickup is booked, whether or not it was drawn', () => {
      expect(deskStep(leg({ pickupFormDrawn: false }))?.key).toBe('DOCKET')
    })

    it('is never asked of a movement already on the road', () => {
      for (const status of ['DISPATCHED', 'RETURN_IN_TRANSIT', 'DELIVERED', 'IN_USE', 'GRN_RECORDED']) {
        expect(`${status}: ${deskStep(leg({ status, pickupFormDrawn: false }))?.key ?? 'nothing'}`).toBe(`${status}: nothing`)
      }
    })
  })

  // Legs booked before DIMS recorded booking tokens have none, and the desk
  // still owes the same steps on them.
  it('reads the status, not the token, for whether the booking happened', () => {
    expect(deskStep(leg({ carrierToken: null }))?.key).toBe('DOCKET')
  })

  it('owes nothing once everything is done, or off the desk entirely', () => {
    expect(deskStep(leg({ docketSentAt: '2026-09-12T09:00:00Z' }))).toBeNull()
    expect(deskStep(leg({ status: 'DISPATCHED' }))).toBeNull()
    expect(deskStep(leg({ status: 'RETURN_REQUESTED', challanNumber: null }))).toBeNull()
  })
})

/**
 * Sheila's return on UAT: booked, papered, and filed under "With others" on his
 * side and "To ship" on the desk's, when the next act was his.
 */
describe('whose move a booked pickup is', () => {
  const sent = { docketSentAt: '2026-09-12T09:00:00Z' }

  it('is the holder’s to hand over and record, on the way home, once the docket has gone', () => {
    expect(waitsOnTheHolder(leg({ ...sent, direction: 'RETURN', legSequence: 2 }))).toBe('record')
  })

  it('is the holder’s to hand over, onward, while the desk records it', () => {
    expect(waitsOnTheHolder(leg({ ...sent, legSequence: 2, isOnward: true }))).toBe('handOver')
  })

  it('is still the desk’s while it owes the docket or the e-way bill', () => {
    expect(waitsOnTheHolder(leg({ direction: 'RETURN', legSequence: 2 }))).toBeNull()
    const owed = { ...sent, direction: 'RETURN' as const, legSequence: 2, ewayBillRequired: true }
    expect(waitsOnTheHolder(leg(owed))).toBeNull()
    expect(waitsOnTheHolder(leg({ ...owed, ewayBillNumber: '381004988201', ewayBillPartBAttached: true }))).toBe('record')
  })

  it('never waits on anybody but the desk for a box leaving Chennai', () => {
    expect(waitsOnTheHolder(leg(sent))).toBeNull()
  })

  it('waits on nobody once it has gone', () => {
    expect(waitsOnTheHolder(leg({ ...sent, direction: 'RETURN', status: 'RETURN_IN_TRANSIT' }))).toBeNull()
  })
})

describe('the envelope rules, against the server that enforces them', () => {
  /**
   * These rules exist twice: here, so the sheet can say what is wrong as the
   * ticks change without a round trip, and on the API, which refuses a send
   * whose warnings have not been named. Two copies are tolerable only while
   * something compares them — the API is the authority and this reads it.
   */
  const apiSource = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'docket.ts'), 'utf8')

  it('knows the same warnings the server raises', () => {
    const union = /export type DocketWarningCode =([^\n]*)/.exec(apiSource)?.[1] ?? ''
    const theirs = [...union.matchAll(/'([A-Z_]+)'/g)].map((found) => found[1]).sort()
    const ours: DocketWarningCode[] = ['EWAY_COPY_MISSING', 'WAYBILL_SLIP_MISSING', 'REQUEST_PAPERS_INCLUDED']
    expect(theirs).toEqual([...ours].sort())
  })

  it('agrees on which papers travel with the box', () => {
    // `= [` rather than the first bracket: the declaration says `string[]`.
    const block = /TRAVELS_WITH_THE_BOX[\s\S]*?= \[([\s\S]*?)\]/.exec(apiSource)?.[1] ?? ''
    const theirs = [...block.matchAll(/'([A-Z_]+)'/g)].map((found) => found[1])
    expect(theirs).toEqual([...TRAVELS_WITH_THE_BOX])
  })

  it('agrees on what the e-way bill is', () => {
    const eway = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'eway.ts'), 'utf8')
    const paper = /export const EWAY_PAPER = '([A-Z_]+)'/.exec(eway)?.[1]
    const papers = /EWAY_PAPERS[\s\S]*?= \[([\s\S]*?)\]/.exec(eway)?.[1] ?? ''
    expect(paper).toBe(EWAY_PAPER)
    expect([...papers.matchAll(/'([A-Z_]+)'/g)].map((found) => found[1])).toEqual(
      EWAY_PAPERS.filter((code) => code !== EWAY_PAPER),
    )
  })
})

describe('what the envelope opens with', () => {
  const paper = (over: Partial<EnvelopePaper> = {}): EnvelopePaper => ({
    id: 'a1',
    documentTypeCode: 'WAYBILL_SLIP',
    label: 'Waybill slip',
    source: 'DESK',
    ...over,
  })

  /**
   * The envelope arrived with the customer request letter, the authorisation
   * form and the signed evaluation agreement already ticked — internal papers,
   * going to whoever hands over the box, with nothing saying so.
   */
  it('leaves the requestor’s own papers out', () => {
    expect(
      docketDefaults([
        paper({ id: 'slip' }),
        paper({ id: 'agreement', documentTypeCode: 'SIGNED_EVAL_AGREEMENT', source: 'REQUEST' }),
      ]),
    ).toEqual(['slip'])
  })

  it('walls off a consignment over the threshold with no e-way bill in it', () => {
    const found = docketWarnings({
      chosen: [paper({ documentTypeCode: 'WAYBILL_SLIP' })],
      ewayBillRequired: true,
      ewayBillNumber: '123456789012',
      awbNumber: null,
    })
    expect(found.map((one) => one.code)).toEqual(['EWAY_COPY_MISSING'])
    expect(found[0]?.blocking).toBe(true)
    const withIt = docketWarnings({
      chosen: [paper({ documentTypeCode: 'EWAY_BILL_PART_B' })],
      ewayBillRequired: true,
      ewayBillNumber: '123456789012',
      awbNumber: null,
    })
    expect(withIt).toEqual([])
  })

  it("says why a docket is going somewhere unexpected, in the server's words", () => {
    const note = 'The demo room has no mailbox on file, so this goes to Jorja Dornan, the Sales Admin for Arjun Pike.'
    expect(docketRecipientNote({ note })).toBe(note)
  })

  it('says nothing when it is going where it should', () => {
    expect(docketRecipientNote({ note: null })).toBeNull()
  })

  it('names who the To line reaches and the rule that chose them', () => {
    expect(docketToLine({ to: 'murugan@example.com', toName: 'Murugan', rule: 'the demo room contact' })).toBe(
      'Murugan · the demo room contact',
    )
    expect(docketToLine({ to: 'demo.room@example.com', toName: null, rule: 'the demo room contact' })).toBe(
      'demo.room@example.com · the demo room contact',
    )
  })
})

describe('a booking, changed', () => {
  const was = {
    carrierCode: 'BLUEDART',
    carrierToken: 'BD-4411',
    awbNumber: null,
    boxCount: 2,
    approxWeightKg: 34,
    dispatchMode: 'AIR' as const,
    pickupContactName: 'Murugan',
    pickupContactPhone: '9000000003',
    pickupContactEmail: null,
  }
  const same = {
    carrier: 'BLUEDART',
    token: 'BD-4411',
    waybill: '',
    boxCount: '2',
    weight: '34',
    mode: 'AIR' as const,
    contactName: 'Murugan',
    contactPhone: '9000000003',
    contactEmail: '',
  }

  it('sends nothing for a sheet somebody only looked at', () => {
    expect(bookingChanges(was, same)).toEqual({})
  })

  it('sends only what moved, and an empty string for what was cleared', () => {
    expect(bookingChanges(was, { ...same, carrier: 'SAFEXPRESS', token: 'SX-9', weight: '41' })).toEqual({
      carrierCode: 'SAFEXPRESS',
      carrierToken: 'SX-9',
      approxWeightKg: 41,
    })
    expect(bookingChanges({ ...was, awbNumber: '692184' }, { ...same, waybill: ' ' })).toEqual({ awbNumber: '' })
  })
})
