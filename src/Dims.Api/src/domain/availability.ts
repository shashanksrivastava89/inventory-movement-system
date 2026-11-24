/**
 * What can be promised, and what is merely in stock.
 *
 * These are two different questions and the system answered only one of them.
 * `availableUnits` counted assets at AVAILABLE, which happens after the GRN at
 * Chennai — so an instrument whose demo had finished and which was sitting
 * boxed at a customer in Delhi read as unavailable, and a requestor was told
 * there was no stock when there was. The business promise, made in front of the
 * team on 20 August, was the opposite: "I'll make the inventories available
 * across the entire chain… inventory becomes available as soon as the requester
 * marks return. So everything doesn't start from Chennai."
 *
 * So:
 *
 *   **In stock** — physically at the origin warehouse and free. Minus one when
 *   it first goes out, plus one on the GRN. This is the number the warehouse
 *   reconciles and the one on the business's own case sheet.
 *
 *   **Available to promise** — not committed to a live demo, wherever it is
 *   standing. Everything in stock, plus everything a holder has finished with.
 *   This is the number a requestor should see, and it is larger.
 *
 * The requestor sees only a count — "why should they know where the inventory
 * is available, right? That is up to the system" (14:03). Sales Admin sees each
 * unit and where it is, because that is what decides which one to send.
 *
 * Pure (C-1): the caller supplies custody, this decides what follows.
 */

/** `AssetStatus.status`, as a string so this file needs no Prisma import. */
export type CustodyStatus =
  | 'AVAILABLE'
  | 'RESERVED'
  | 'COMMITTED'
  | 'IN_TRANSIT_OUT'
  | 'AT_DESTINATION'
  | 'IN_TRANSIT_IN'
  | 'BLOCKED'
  | 'WITH_SERVICE'
  | 'INACTIVE'

export interface UnitCustody {
  readonly status: CustodyStatus | string
  /** The case it is out on, when it is out on one. */
  readonly currentCaseId: string | null
  /** Status of the leg it is out on. Null when it is not out. */
  readonly liveLegStatus: string | null
  /** Whether that case is still open. A closed case holds nothing. */
  readonly caseIsOpen: boolean
  /**
   * The status of a return already raised on this case, if there is one.
   *
   * A raised return does not move an instrument: the box stands exactly where
   * the demo ended, sometimes for a week, waiting on a carrier. That unit is
   * still the nearest one to a customer in the same city, and another booking
   * may legitimately take it from there — so a pending return is a fact about
   * bookability, not the end of it.
   */
  readonly pendingReturnStatus?: string | null
  /**
   * The other units on the movement it stands on, by their labels.
   *
   * A booking of two units is one box at one customer, and a released pair is
   * promised as one: another booking taking one of them would hand the
   * movement on and leave the rest on it with no way home (29-Sep-2026,
   * Shashank: refuse the pick; the desk sends the pair on together).
   */
  readonly travelsWith?: readonly string[] | null
}

/**
 * Is this unit physically standing at a customer, free to be taken from there?
 *
 * Exported because three places need the same answer and each had its own copy
 * of `liveLegStatus === 'RELEASED'`: the slots endpoint deciding whether a
 * pickup happens at a lab or at the warehouse, the request projection saying
 * where a bound unit stands, and the one-pickup-point rule. A unit whose return
 * is drawn but uncollected is still in that lab, and a screen that said
 * otherwise would address its docket to Chennai.
 */
export function standsAtCustomer(
  liveLegStatus: string | null | undefined,
  pendingReturnStatus: string | null | undefined,
): boolean {
  if (liveLegStatus === 'RELEASED') return true
  return liveLegStatus === 'RETURN_LEG_RAISED' && RETURN_STILL_REVERSIBLE.includes(pendingReturnStatus ?? '')
}

/**
 * How far a pending return can have got before the unit is genuinely gone.
 *
 * Paper is reversible: a challan can be cancelled and its number burnt, which
 * the business already does. A booked pickup is not — a courier has been
 * given a date, and taking the instrument back out of that arrangement strands
 * a real van at a real address.
 */
const RETURN_STILL_REVERSIBLE: readonly string[] = ['RETURN_REQUESTED', 'CHALLAN_GENERATED']

/**
 * A holder has said they are finished, so it is free to be promised again —
 * from where it stands.
 *
 * Including when its return has been raised but nothing has moved yet. The leg
 * reads RETURN_LEG_RAISED then, which is a terminal status meaning superseded,
 * so this used to make the unit vanish from the slots the day somebody sent it
 * home — the one week when it is standing idle at a customer and most worth
 * offering to the next booking in that city.
 */
export function isReleasedInTheField(unit: UnitCustody): boolean {
  if (!unit.currentCaseId || !unit.caseIsOpen) return false
  return standsAtCustomer(unit.liveLegStatus, unit.pendingReturnStatus)
}

/** Free at the warehouse. The narrower of the two counts. */
export function isInStock(unit: UnitCustody): boolean {
  return unit.status === 'AVAILABLE'
}

/**
 * Free to be promised to a new request, wherever it physically is -- except a
 * unit in the field that travels with others, which goes on with them or not
 * at all.
 */
export function isAvailableToPromise(unit: UnitCustody): boolean {
  return isInStock(unit) || (isReleasedInTheField(unit) && !unit.travelsWith?.length)
}

/** "A", "A and B", "A, B and C". */
function andList(words: readonly string[]): string {
  return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
}

/**
 * What a unit of a released pair is told -- on the picker and in the refusal
 * alike, so the two never disagree: what it travels with, and who moves them.
 */
export function travelsWithSentence(others: readonly string[], caseRef: string | null, unit?: string): string {
  const lead = unit ? `${unit} travels with` : 'Travels with'
  return `${lead} ${andList(others)} on ${caseRef ?? 'its case'}. The desk sends them on together from the case.`
}

/**
 * Why a unit cannot be picked, in the words the screen shows.
 *
 * Null when it can. Naming the reason is the difference between a greyed row
 * somebody rings up about and a greyed row they understand.
 */
export function whyNotPromisable(unit: UnitCustody, caseRef: string | null): string | null {
  if (isAvailableToPromise(unit)) return null
  if (isReleasedInTheField(unit) && unit.travelsWith?.length) return travelsWithSentence(unit.travelsWith, caseRef)

  switch (unit.status) {
    case 'RESERVED':
    case 'COMMITTED':
      return 'Held for another request.'
    case 'BLOCKED':
      return 'Blocked — it cannot go out until it is released.'
    case 'WITH_SERVICE':
      return 'With service.'
    case 'IN_TRANSIT_OUT':
      return 'With the courier on its way out.'
    case 'IN_TRANSIT_IN':
      return 'With the courier on its way back to Chennai.'
    case 'INACTIVE':
      return 'No longer in the register.'
    case 'AT_DESTINATION':
      return caseRef
        ? `In use on ${caseRef}. It comes free when the holder says the demo is finished.`
        : 'In use on a live case. It comes free when the holder says the demo is finished.'
    default:
      return `Currently ${String(unit.status).toLowerCase().replace(/_/g, ' ')}.`
  }
}

/** The statutory clock, as the bookability check needs it. */
export interface BookabilityClock {
  /** Days since first dispatch. Null when the clock has not started. */
  readonly elapsedDays: number | null
  readonly limitDays: number
}

/**
 * Available to promise, and legal to promise.
 *
 * A released unit that has already overstayed its 180 days is still free in
 * custody terms, but booking it would put a new demo on an instrument the GST
 * clock says must come home first. When the switch is on, such a unit is not
 * offered; the days reset the moment its GRN is recorded at the warehouse,
 * which is also the moment it comes back into stock.
 */
export function isBookable(
  unit: UnitCustody,
  clock: BookabilityClock | null,
  blockPastStatutory: boolean,
): boolean {
  if (!isAvailableToPromise(unit)) return false
  if (!blockPastStatutory) return true
  if (!clock || clock.elapsedDays === null) return true
  return clock.elapsedDays < clock.limitDays
}

/**
 * What a requestor is told about a product, without saying where anything is.
 *
 * Deliberately the same sentence whether the free unit is on the Chennai shelf
 * or boxed at a customer in Pune: from the requestor's side those are the same
 * fact, and the difference is Sales Admin's to act on.
 */
export function availabilityLabel(promisable: number, total: number): string {
  if (total === 0) return 'Not in the register'
  if (promisable === 0) return 'All of them are out on demo'
  if (promisable === total) return promisable === 1 ? '1 free' : `all ${total} free`
  return `${promisable} of ${total} free`
}
