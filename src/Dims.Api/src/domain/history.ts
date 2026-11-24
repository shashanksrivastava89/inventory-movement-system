/**
 * A case's history, in words (note 16).
 *
 * The case page answered "what is happening" and never "what happened": the
 * events were recorded -- every transition writes a LegEvent, every correction
 * an audit row -- and nothing read them back. This turns both into lines a
 * person reads: when, what, who, and which movement it was about, newest
 * first.
 *
 * Pure (C-1): rows in, lines out.
 */

/** What each recorded event is called when it is read back: past tense, the words of the screens. */
const WORDS: Readonly<Record<string, string>> = {
  APPROVE: 'Approved',
  AUTO_APPROVE: 'Approved without a step',
  CANCEL: 'Cancelled',
  CONFIRM_DELIVERY: 'Arrived',
  CONFIRM_DISPATCH: 'Dispatched',
  CREATE_DRAFT: 'Drafted',
  ENTER_USE: 'In use',
  EXTEND_ALLOWANCE: 'More time granted',
  GENERATE_CHALLAN: 'Challan drawn',
  GENERATE_RETURN_CHALLAN: 'Return challan drawn',
  HOLD_FOR_STOCK: 'Held for stock',
  MARK_DUE_SOON: 'Due back soon',
  MARK_OVERDUE: 'Past its return date',
  PASS_REVIEW: 'Checked',
  RAISE_ONWARD_LEG: 'Sent on to another customer',
  RECORD_CARRIER_TOKEN: 'Pickup booked',
  RECORD_GRN: 'Received at Chennai',
  RECORD_INSTALLATION: 'Installed',
  RECORD_RETURN_DISPATCH: 'Handed to the carrier, on its way home',
  REINSTATE_HOLDER: 'Back with the holder',
  REJECT: 'Declined',
  RELEASE_FOR_MOVE: 'Demo finished',
  REQUEST_RETURN: 'Return raised',
  ROUTE_FOR_APPROVAL: 'Sent for approval',
  SEND_BACK: 'Sent back',
  STOCK_AVAILABLE: 'Stock came free',
  SUBMIT: 'Sent',
  SUBMIT_FOR_REVIEW: 'Sent for checking',
  UPLOAD_SIGNED: 'Signed copy attached',
  VALIDATE_AND_RESERVE: 'Unit held',
  LEG_CREATED: 'Movement opened',
  CHALLAN_GENERATED: 'Challan drawn',
  CHALLAN_REISSUED: 'Challan reissued under a new number',
  BOOKING_CHANGED: 'Booking changed',
  ROLLED_BACK: 'Rolled back',
  CASE_OPENED: 'Case opened',
  CASE_CLOSED: 'Case closed',
  CASE_AT_RISK: 'Near the 180-day limit',
  FOLLOW_UP_RAISED: 'Reminder sent',
  ASSET_WRITTEN_OFF: 'Written off',
}

/** An event's words, or its own name made readable where nobody has written them yet. */
export function eventWords(eventType: string): string {
  const said = WORDS[eventType]
  if (said) return said
  const plain = eventType.toLowerCase().replace(/_/g, ' ').trim()
  return plain ? `${plain.charAt(0).toUpperCase()}${plain.slice(1)}` : 'Something happened'
}

/** A field an audit row names, in the words a person uses for it. */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  carrierCode: 'carrier',
  carrierToken: 'booking token',
  awbNumber: 'airway bill',
  ewayBillNumber: 'e-way bill',
  boxCount: 'boxes',
  approxWeightKg: 'weight',
  dispatchMode: 'air or road',
  pickupContactName: 'who hands it over',
  pickupContactPhone: 'their mobile',
  pickupContactEmail: 'their mail',
  legDueDate: 'return-by date',
  serviceCaseNumber: 'case log number',
}

/**
 * Fields whose change an event already tells: every transition writes its
 * status and its stamp to the audit trail as well as an event, and reading
 * both back said each step twice -- once in words, once as an enum.
 */
const SAID_BY_AN_EVENT = new Set([
  'status',
  'pickupRequestedAt',
  'pickupBookedAt',
  'docketSentAt',
  'dispatchedAt',
  'deliveredAt',
  'installedAt',
  'releasedAt',
  'deInstallRequestedAt',
  'deInstalledAt',
  'grnRecordedAt',
])

export interface HistoryLine {
  /** ISO time it happened. */
  readonly at: string
  readonly what: string
  readonly who: string | null
  /** Which movement it was about, where it was about one: a challan number, or "the return". */
  readonly about: string | null
}

export interface HistoryInput {
  readonly events: readonly { eventType: string; occurredAt: Date; who: string | null; about: string | null }[]
  readonly changes: readonly {
    action: string
    fieldName: string
    oldValue: string | null
    newValue: string | null
    occurredAt: Date
    who: string | null
    about: string | null
  }[]
}

/**
 * Every event and every field that moved, newest first. A change says what the
 * field said before and what it says now; a blank is "nothing", not an empty
 * pair of quotes.
 */
export function historyLines(input: HistoryInput): HistoryLine[] {
  const shown = (value: string | null) => (value && value.trim() ? value.trim() : 'nothing')
  const lines: HistoryLine[] = [
    ...input.events.map((event) => ({
      at: event.occurredAt.toISOString(),
      what: eventWords(event.eventType),
      who: event.who,
      about: event.about,
    })),
    ...input.changes.filter((change) => !SAID_BY_AN_EVENT.has(change.fieldName)).map((change) => ({
      at: change.occurredAt.toISOString(),
      what: `${capital(FIELD_WORDS[change.fieldName] ?? words(change.fieldName))}: ${shown(change.oldValue)} to ${shown(change.newValue)}`,
      who: change.who,
      about: change.about,
    })),
  ]
  return lines.sort((a, b) => b.at.localeCompare(a.at))
}

/** "legDueDate" read as "leg due date": a field nobody has named yet, still readable. */
function words(fieldName: string): string {
  return fieldName.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
}

function capital(text: string): string {
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text
}
