/**
 * What one stop of a movement actually holds.
 *
 * A stop that opens to "When: 14-Sep-2026" is a stop that was not worth
 * pressing. Each of these is the thing somebody goes looking for when they
 * press that word: who approved it, what the carrier said, which number is on
 * the box. Everything comes off the leg itself, so a stop can only ever say
 * what DIMS actually holds, and a fact it has no stamp for is left out rather
 * than guessed at.
 */

import type { LegSummary } from '../../api/client'
import { formatDate, inr } from '../../lib/format'
import { carrierName, shortPlaceName } from './names'

export interface StopRow {
  readonly k: string
  readonly v: string
}

export interface StopWho {
  readonly requestor?: string | undefined
  readonly approver?: string | undefined
  readonly caseRef?: string | undefined
}

export function stopRows(key: string, leg: LegSummary, who: StopWho = {}): StopRow[] {
  const rows: StopRow[] = []
  const add = (k: string, v: string | number | null | undefined) => {
    if (v !== null && v !== undefined && String(v).trim() !== '') rows.push({ k, v: String(v) })
  }
  const on = (at: string | null) => (at ? formatDate(at) : null)
  const going = leg.toCity ? `${shortPlaceName(leg.to)}, ${leg.toCity}` : shortPlaceName(leg.to)
  const value = leg.movementValue ? inr(Number(leg.movementValue)) : null

  switch (key) {
    case 'available':
      add('At', shortPlaceName(leg.from))
      add('Movement value', value)
      break
    case 'requested':
      add('Case', who.caseRef)
      add('For', who.requestor)
      add('Going to', going)
      break
    case 'approved':
      add('Approved by', who.approver)
      add('On', on(leg.challanDate))
      add('Challan', leg.challanNumber)
      add('Taxable value', value)
      break
    case 'challan':
      add('Challan', leg.challanNumber)
      add('Drawn', on(leg.challanDate))
      add('Taxable value', value)
      break
    case 'pickup':
      add('Asked', on(leg.pickupRequestedAt))
      add('Carrier', carrierName(leg.carrierCode))
      add('Booking token', leg.carrierToken)
      add('Booked', on(leg.pickupBookedAt))
      add('Boxes', leg.boxCount)
      add('Weight', leg.approxWeightKg ? `${leg.approxWeightKg} kg` : null)
      add('By', leg.dispatchMode === 'AIR' ? 'Air' : leg.dispatchMode === 'ROAD' ? 'Road' : null)
      add('Ask for', leg.pickupContactName)
      add('On', leg.pickupContactPhone)
      break
    case 'picked':
      add('Left', on(leg.dispatchedAt))
      add('Waybill', leg.awbNumber)
      add('E-way bill', leg.ewayBillNumber)
      add('Docket sent', on(leg.docketSentAt))
      add('To', leg.docketSentAt ? leg.docketTo.toName ?? leg.docketTo.to : null)
      break
    case 'transit':
      add('Carrier', carrierName(leg.carrierCode))
      add('Waybill', leg.awbNumber)
      add('Left', on(leg.dispatchedAt))
      add('Going to', going)
      break
    case 'delivered':
      add('Arrived', on(leg.deliveredAt))
      add('At', going)
      add('Installed', on(leg.installedAt))
      add('Back by', on(leg.legDueDate))
      break
    case 'released':
      add('Demo finished', on(leg.releasedAt))
      add('Note', leg.releaseNote)
      add('De-installation asked for', on(leg.deInstallRequestedAt))
      add('De-installed', on(leg.deInstalledAt))
      break
    case 'received':
      add('Received at Chennai', on(leg.grnRecordedAt))
      add('Challan', leg.challanNumber)
      add('Waybill', leg.awbNumber)
      break
    default:
      break
  }
  return rows
}
