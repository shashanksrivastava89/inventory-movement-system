/**
 * The movement page's worksheet (28-Sep-2026): each line says its state in
 * words and offers its act, and a gate is the state of a line rather than a
 * refusal behind a button.
 */

import { describe, expect, it } from 'vitest'
import { demoCase, leg, NOW, returnLeg } from './journey/fixtures'
import { goneWithoutLine, worksheetOf, type WorkLine } from './worksheet'

const now = new Date(NOW)
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()
const byKey = (lines: readonly WorkLine[], key: string) => lines.find((line) => line.key === key)

describe('Ship it', () => {
  it('opens on the pickup request, with the rest waiting on it', () => {
    const one = leg()
    const sheet = worksheetOf({ leg: one, one: demoCase({}, [one]), now })
    expect(sheet.title).toBe('Ship it')
    expect(sheet.lines.map((line) => line.key)).toEqual(['pickup', 'booking', 'eway', 'docket', 'dispatch'])
    expect(byKey(sheet.lines, 'pickup')).toMatchObject({ state: 'Next step', act: { label: 'Compose and copy', primary: true }, also: { run: 'pickupOutside' } })
    expect(byKey(sheet.lines, 'booking')).toMatchObject({ state: 'After the pickup request', tone: 'g' })
    expect(byKey(sheet.lines, 'eway')).toMatchObject({ state: 'Not needed', done: true })
    expect(byKey(sheet.lines, 'docket')).toMatchObject({ state: 'After the booking', act: null })
    expect(sheet.progress).toBe('1 of 5 done')
  })

  it('waits on the carrier after the request, and says for how long', () => {
    const one = leg({ pickupRequestedAt: days(-1), pickupFormDrawn: true, carrierCode: 'BLUEDART' })
    const sheet = worksheetOf({ leg: one, one: demoCase({}, [one]), now })
    expect(byKey(sheet.lines, 'pickup')).toMatchObject({ done: true, state: 'Sent 19-Sep', act: { label: 'Send again' } })
    expect(byKey(sheet.lines, 'booking')).toMatchObject({ tone: 'b', state: 'Waiting on Blue Dart · 1 day', act: { label: 'Record' } })
    expect(sheet.progress).toBe('2 of 5 done · waiting on blue dart')
  })

  it('asks for the e-way bill above the threshold and holds the docket behind it', () => {
    const one = leg({ status: 'PICKUP_BOOKED', carrierCode: 'BLUEDART', carrierToken: 'BD-1', pickupBookedAt: days(-1), ewayBillRequired: true })
    const sheet = worksheetOf({ leg: one, one: demoCase({}, [one]), mayChangeBooking: true, now })
    expect(byKey(sheet.lines, 'booking')).toMatchObject({ done: true, act: { label: 'Change it' } })
    expect(byKey(sheet.lines, 'eway')).toMatchObject({ tone: 'y', state: 'To record · over ₹50,000' })
    expect(byKey(sheet.lines, 'docket')).toMatchObject({ state: 'After the e-way bill', act: null })
  })

  it('marks the docket as the next step once it can go, with Outlook as the other way', () => {
    const one = leg({ status: 'PICKUP_BOOKED', carrierCode: 'BLUEDART', carrierToken: 'BD-1', pickupFormDrawn: true })
    const docket = byKey(worksheetOf({ leg: one, one: demoCase({}, [one]), now }).lines, 'docket')
    expect(docket).toMatchObject({ state: 'Next step', act: { label: 'Compose and send', primary: true }, also: { label: 'Sent it from Outlook' } })
  })

  it('reads as a record once the box has gone', () => {
    const one = leg({ status: 'DISPATCHED', carrierCode: 'BLUEDART', carrierToken: 'BD-1', pickupFormDrawn: true, docketSentAt: days(-2), dispatchedAt: days(-1), awbNumber: '7799' })
    const sheet = worksheetOf({ leg: one, one: demoCase({}, [one]), now })
    expect(sheet.lines.every((line) => line.done)).toBe(true)
    expect(byKey(sheet.lines, 'dispatch')?.state).toBe('Dispatched 19-Sep')
  })
})

describe('Bring it back', () => {
  it('starts with the papers and the engineer, and ends with the GRN', () => {
    const out = leg({ status: 'RETURN_LEG_RAISED', installedAt: days(-30), deliveredAt: days(-31), dispatchedAt: days(-33) })
    const back = returnLeg()
    const one = demoCase({ returnDocumentsMissing: [{ documentTypeCode: 'FSR_DEINSTALL', label: 'Field service report' }] }, [out, back])
    const sheet = worksheetOf({ leg: back, one, now })
    expect(sheet.title).toBe('Bring it back')
    expect(sheet.lines.map((line) => line.key)).toEqual(['papers', 'deinstall', 'pickup', 'booking', 'eway', 'docket', 'dispatch', 'grn'])
    expect(byKey(sheet.lines, 'papers')).toMatchObject({ state: 'One missing · pickup on hold', act: { label: 'Chase them', primary: true } })
    expect(byKey(sheet.lines, 'deinstall')).toMatchObject({ state: 'Engineer to book', act: { label: 'Book the engineer' } })
    expect(byKey(sheet.lines, 'pickup')).toMatchObject({ state: 'After the return challan', act: null })
    expect(byKey(sheet.lines, 'grn')).toMatchObject({ state: 'After the dispatch', act: null })
  })

  it('offers the GRN when it is on its way home', () => {
    const back = returnLeg({ status: 'RETURN_IN_TRANSIT', challanNumber: 'RET/001/26', carrierToken: 'BD-2', carrierCode: 'BLUEDART', docketSentAt: days(-3), dispatchedAt: days(-2) })
    const grn = byKey(worksheetOf({ leg: back, one: demoCase({}, [back]), now }).lines, 'grn')
    expect(grn).toMatchObject({ state: 'When it lands at Chennai', act: { label: 'Record the GRN', primary: true } })
  })
})

describe('what a movement recorded after it had gone went without', () => {
  it('says each thing, or nothing when nothing was missing', () => {
    expect(goneWithoutLine([])).toBeNull()
    expect(goneWithoutLine(['NO_DOCKET'])).toBe('Dispatched without a docket on file.')
    expect(goneWithoutLine(['NO_DOCKET', 'NO_EWAY_BILL', 'NO_PART_B'])).toBe(
      'Dispatched without a docket on file, an e-way bill number and the e-way bill with Part B.',
    )
  })
})
