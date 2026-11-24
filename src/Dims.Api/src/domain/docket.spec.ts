/**
 * Three findings from the walk, each of them a decision the screen made
 * silently on somebody's behalf.
 */

import { describe, expect, it } from 'vitest'
import { addressDocket } from './docket-email'
import { TRAVELS_WITH_THE_BOX, docketDefaults, docketWarnings, sentInDocket, type DocketPaperFacts } from './docket'

const paper = (over: Partial<DocketPaperFacts> = {}): DocketPaperFacts => ({
  id: 'a1',
  documentTypeCode: 'WAYBILL_SLIP',
  label: 'Waybill slip',
  source: 'DESK',
  ...over,
})

describe('what starts ticked', () => {
  /**
   * The envelope came with the customer request letter, the authorisation form
   * and the signed evaluation agreement already chosen — internal papers,
   * going to whoever hands over the box, and nothing said so.
   */
  it('leaves the requestor’s own papers out of the courier’s envelope', () => {
    const papers = [
      paper({ id: 'waybill' }),
      paper({ id: 'agreement', documentTypeCode: 'SIGNED_EVAL_AGREEMENT', source: 'REQUEST' }),
      paper({ id: 'authorisation', documentTypeCode: 'AUTHORISATION', source: 'REQUEST' }),
    ]
    expect(docketDefaults(papers)).toEqual(['waybill'])
  })

  it('takes the desk’s papers, which are what the courier is carrying', () => {
    const papers = [
      paper({ id: 'slip', documentTypeCode: 'WAYBILL_SLIP' }),
      paper({ id: 'eway', documentTypeCode: 'EWAY_BILL_PART_B' }),
    ]
    expect(docketDefaults(papers)).toEqual(['slip', 'eway'])
  })

  /**
   * An e-way bill the requestor happened to upload still travels: what decides
   * is whether the paper goes in the box, not who put it in DIMS — and a copy
   * filed before the bill was one paper is still the bill.
   */
  it('takes a travelling paper whoever attached it', () => {
    const papers = [
      paper({ id: 'eway', documentTypeCode: 'EWAY_BILL_PART_B', source: 'REQUEST' }),
      paper({ id: 'old', documentTypeCode: 'EWAY_BILL_COPY', source: 'REQUEST' }),
    ]
    expect(docketDefaults(papers)).toEqual(['eway', 'old'])
  })

  // The list used to name codes nothing can be filed under.
  it('names only papers somebody can attach', () => {
    expect([...TRAVELS_WITH_THE_BOX].sort()).toEqual(
      ['CARRIER_PICKUP_REQUEST', 'EWAY_BILL_COPY', 'EWAY_BILL_PART_B', 'WAYBILL_SLIP'].sort(),
    )
  })
})

describe('what is wrong with this envelope', () => {
  const base = { available: [], ewayBillRequired: false, ewayBillNumber: null, awbNumber: null }

  /**
   * The walk sent a ₹2,01,787 consignment with the e-way bill number recorded
   * and no copy of it in the envelope, and nothing warned. It warns now -- and,
   * since Part B follows the number by a day or two (28-Sep-2026), it lets the
   * sender go on by name rather than holding the box for the paper.
   */
  it('warns of a recorded e-way bill whose paper is not in the envelope, and lets it go', () => {
    const found = docketWarnings({
      ...base,
      chosen: [paper({ documentTypeCode: 'WAYBILL_SLIP' })],
      ewayBillRequired: true,
      ewayBillNumber: '123456789012',
    })
    expect(found.map((one) => one.code)).toEqual(['EWAY_COPY_MISSING'])
    expect(found[0]?.message).toContain('Send it on when Part B is ready')
    expect(found[0]?.blocking).toBe(false)
  })

  it('refuses a consignment over the threshold with no e-way bill number at all', () => {
    const found = docketWarnings({ ...base, chosen: [], ewayBillRequired: true })
    expect(found[0]?.message).toBe('This consignment needs an e-way bill. Record its number before the docket goes.')
    // A wall, not a warning: pressing Send does not wave it through.
    expect(found[0]?.blocking).toBe(true)
  })

  it('is quiet when the bill is there', () => {
    const found = docketWarnings({
      ...base,
      chosen: [paper({ documentTypeCode: 'EWAY_BILL_PART_B' })],
      ewayBillRequired: true,
      ewayBillNumber: '123456789012',
    })
    expect(found.map((one) => one.code)).toEqual([])
  })

  it('takes a copy filed before the bill was one paper', () => {
    const found = docketWarnings({
      ...base,
      chosen: [paper({ documentTypeCode: 'EWAY_BILL_COPY' })],
      ewayBillRequired: true,
    })
    expect(found.map((one) => one.code)).toEqual([])
  })

  it('leaves the other warnings as warnings', () => {
    const found = docketWarnings({ ...base, chosen: [], awbNumber: '69218400461' })
    expect(found.map((one) => one.code)).toEqual(['WAYBILL_SLIP_MISSING'])
    expect(found[0]?.blocking).toBeFalsy()
  })

  it('names an internal paper somebody chose, rather than silently sending it', () => {
    const found = docketWarnings({
      ...base,
      chosen: [paper({ documentTypeCode: 'SIGNED_EVAL_AGREEMENT', label: 'Signed evaluation agreement', source: 'REQUEST' })],
    })
    expect(found[0]?.code).toBe('REQUEST_PAPERS_INCLUDED')
    expect(found[0]?.message).toContain('Signed evaluation agreement')
  })

  it('counts them when there are several', () => {
    const found = docketWarnings({
      ...base,
      chosen: [
        paper({ id: '1', documentTypeCode: 'SIGNED_EVAL_AGREEMENT', source: 'REQUEST' }),
        paper({ id: '2', documentTypeCode: 'AUTHORISATION', source: 'REQUEST' }),
      ],
    })
    expect(found[0]?.message).toBe('2 of these are internal papers. They will go to whoever hands over the box.')
  })

  it('says a waybill slip the carrier gave back is not in the envelope', () => {
    const found = docketWarnings({ ...base, chosen: [], awbNumber: 'BD123456' })
    expect(found.map((one) => one.code)).toEqual(['WAYBILL_SLIP_MISSING'])
  })
})

describe('whether a paper was actually in an envelope', () => {
  const day = (n: number) => new Date(`2026-09-${String(n).padStart(2, '0')}T09:00:00Z`)

  it('says when, from the manifest', () => {
    const verdict = sentInDocket({
      uploadedAt: day(10),
      inSends: [{ sentAt: day(12) }],
      legDocketSentAt: day(12),
      legHasManifest: true,
    })
    expect(verdict).toEqual({ at: day(12), certain: true })
  })

  it('names the first envelope, for a paper that went in two', () => {
    const verdict = sentInDocket({
      uploadedAt: day(10),
      inSends: [{ sentAt: day(14) }, { sentAt: day(12) }],
      legDocketSentAt: day(14),
      legHasManifest: true,
    })
    expect(verdict.at).toEqual(day(12))
  })

  /**
   * The bug: Part B was attached after the docket went and the card said
   * "Sent with the docket". Now it is a paper that was in no envelope.
   */
  it('does not claim a paper attached after the docket went', () => {
    const verdict = sentInDocket({
      uploadedAt: day(14),
      inSends: [],
      legDocketSentAt: day(12),
      legHasManifest: true,
    })
    expect(verdict).toEqual({ at: null, certain: true })
  })

  it('knows a paper was left out, when there is a manifest to leave it out of', () => {
    const verdict = sentInDocket({
      uploadedAt: day(10),
      inSends: [],
      legDocketSentAt: day(12),
      legHasManifest: true,
    })
    expect(verdict).toEqual({ at: null, certain: true })
  })

  /**
   * A movement whose docket went before these tables existed. The one thing
   * still certain is that a paper uploaded afterwards cannot have been in it;
   * for the rest the screen says "probably" rather than claiming.
   */
  it('guesses for a movement that predates the manifest, and admits it', () => {
    expect(
      sentInDocket({ uploadedAt: day(10), inSends: [], legDocketSentAt: day(12), legHasManifest: false }),
    ).toEqual({ at: day(12), certain: false })

    expect(
      sentInDocket({ uploadedAt: day(14), inSends: [], legDocketSentAt: day(12), legHasManifest: false }),
    ).toEqual({ at: null, certain: true })
  })

  it('says nothing about a movement whose docket has not gone', () => {
    expect(
      sentInDocket({ uploadedAt: day(10), inSends: [], legDocketSentAt: null, legHasManifest: false }),
    ).toEqual({ at: null, certain: true })
  })
})

describe('who a docket actually goes to', () => {
  const composed = { to: ['jorja_dornan@example.com'], cc: ['katie.gorman@meridian.example'] }

  it('is DIMS’s choice when the sender typed nothing', () => {
    expect(addressDocket(composed, undefined)).toEqual({ ...composed, to: [...composed.to], cc: [...composed.cc], changed: false })
  })

  it('is whoever the sender typed, any domain, once each and without case', () => {
    const typed = addressDocket(composed, { to: ['Murugan@Carrier.example', 'murugan@carrier.example'], cc: [] })
    expect(typed).toEqual({ to: ['murugan@carrier.example'], cc: [], changed: true })
  })

  it('keeps an address on both lines on To only', () => {
    const both = addressDocket(composed, { to: ['a@example.com'], cc: ['A@example.com', 'b@example.com'] })
    expect(both).toEqual({ to: ['a@example.com'], cc: ['b@example.com'], changed: true })
  })

  it('is not readdressed when the sender typed back exactly what DIMS chose', () => {
    expect(addressDocket(composed, { to: ['JORJA_DORNAN@example.com'], cc: ['katie.gorman@meridian.example'] }).changed).toBe(false)
  })
})
