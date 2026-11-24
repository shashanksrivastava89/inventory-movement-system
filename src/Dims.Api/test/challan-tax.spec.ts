/**
 * Where a challan says the supply took place, over every challan there is.
 *
 * `domain.spec.ts` holds the rule; this holds it against the real ones. The
 * invariant is one line — **the place of supply is the leg's own destination**
 * — and it is worth asserting over rows rather than over a function because
 * the two ways it has been got wrong were both a matter of where the value was
 * copied from, not of what the rule says.
 *
 * The visible consequence is the pair: the same instrument goes out on IGST
 * and comes home on CGST plus SGST. That reads like a fault and is not one.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { prisma } from './fixtures'
import { stateNameFor, supplyType } from '../src/domain/tax'

interface Papered {
  challanNumber: string
  direction: string
  issuer: string
  posCode: string
  posState: string
  toCode: string
  toCity: string
  cgst: number
  sgst: number
  igst: number
}

let papered: Papered[] = []

beforeAll(async () => {
  const legs = await prisma.movementLeg.findMany({
    where: { challanNumber: { not: null }, cancelledAt: null },
    orderBy: { challanNumber: 'asc' },
    select: {
      challanNumber: true,
      direction: true,
      issuerGstin: true,
      placeOfSupplyCode: true,
      placeOfSupplyState: true,
      totalCgst: true,
      totalSgst: true,
      totalIgst: true,
      shipToAddress: { select: { city: true, stateCode: true } },
    },
  })
  papered = legs.map((leg) => ({
    challanNumber: leg.challanNumber ?? '',
    direction: leg.direction,
    issuer: leg.issuerGstin.slice(0, 2),
    posCode: leg.placeOfSupplyCode,
    posState: leg.placeOfSupplyState,
    toCode: leg.shipToAddress.stateCode,
    toCity: leg.shipToAddress.city,
    cgst: Number(leg.totalCgst),
    sgst: Number(leg.totalSgst),
    igst: Number(leg.totalIgst),
  }))
}, 60_000)

describe('every challan that has been drawn', () => {
  it('there are some, or this file is asserting over nothing', () => {
    expect(papered.length).toBeGreaterThan(5)
  })

  /**
   * The invariant. A leg's place of supply is the state its ship-to address is
   * in — the address it is going to, whichever way it is pointing.
   */
  it('states the supply where the movement ends, not where it began', () => {
    const wrong = papered
      .filter((one) => one.posCode !== one.toCode)
      .map((one) => `${one.challanNumber} (${one.direction}) to ${one.toCity} [${one.toCode}] says ${one.posCode}`)
    expect(wrong).toEqual([])
  })

  it('prints the state name that code spells', () => {
    const wrong = papered
      .filter((one) => one.posState !== stateNameFor(one.posCode))
      .map((one) => `${one.challanNumber}: ${one.posState} against code ${one.posCode}`)
    expect(wrong).toEqual([])
  })

  /**
   * And the split follows from it: one tax or two, never both, never neither.
   * `supplyType` is asked the same question the challan renderer asks.
   */
  it('splits the tax the way the two state codes require', () => {
    const wrong = papered
      .filter((one) => {
        const inter = supplyType(one.issuer, one.posCode) === 'INTER_STATE'
        return inter ? one.igst <= 0 || one.cgst > 0 : one.cgst <= 0 || one.igst > 0
      })
      .map((one) => `${one.challanNumber}: issuer ${one.issuer} to ${one.posCode} — ${one.cgst}/${one.sgst}/${one.igst}`)
    expect(wrong).toEqual([])
  })

  it('never splits CGST and SGST unequally', () => {
    const wrong = papered.filter((one) => one.cgst !== one.sgst).map((one) => one.challanNumber)
    expect(wrong).toEqual([])
  })
})

describe('the pair', () => {
  /**
   * The thing that reads like a fault: the same instrument, out on IGST and
   * home on CGST plus SGST. Both are right, because the place of supply is
   * where each movement terminates and the two movements terminate in
   * different states.
   */
  it('taxes a journey out of Tamil Nadu one way and back the other', () => {
    const away = papered.filter((one) => one.direction === 'FORWARD' && one.posCode !== '33')
    const home = papered.filter((one) => one.direction === 'RETURN')
    expect(away.length).toBeGreaterThan(0)
    expect(home.length).toBeGreaterThan(0)

    expect(away.every((one) => one.igst > 0 && one.cgst === 0)).toBe(true)
    // Every return in the seeded world comes back to Chennai, which is where
    // the issuer is registered — so the way home is intra-state.
    expect(home.every((one) => one.posCode === '33' && one.cgst > 0 && one.igst === 0)).toBe(true)
  })
})
