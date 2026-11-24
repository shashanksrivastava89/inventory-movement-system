/**
 * The API client.
 *
 * Blueprint C-8 has this generated from the OpenAPI spec so front-end and
 * back-end cannot drift. Until that spec exists this is hand-written, kept
 * deliberately thin and in one file so replacing it with a generated client is
 * a swap rather than a refactor. Nothing above this file builds a URL.
 *
 * In a deployed environment the SPA and the API are the same origin, so the
 * base is simply /api. In development Vite serves the SPA on its own port and
 * VITE_API_BASE points at the API.
 */

import type { RegisterCount } from '../domain/register'
import { beginWrite } from './activity'

const BASE = import.meta.env.VITE_API_BASE ?? '/api'

/** A refusal the business would recognise, as opposed to a crash. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = 'ApiError'
  }

  /**
   * True when the server refused a *rule* rather than failing.
   *
   * Read off the code, not the status. A refusal that names a rule is one
   * whatever it answers with, and `domain/codes.ts` on the API gave the
   * refusals their honest statuses: a file DIMS will not take is a 400 and a
   * used approval link is a 410, neither of which is a 409. Judged by status,
   * both would have stopped landing beside the button that caused them and
   * started arriving as a toast saying something went wrong.
   *
   * `REQUEST_FAILED` is what this client puts there when the body named
   * nothing, which is a crash or a validation pipe, and neither is a rule.
   */
  get isRefusal(): boolean {
    return this.status >= 400 && this.status < 500 && this.code !== 'REQUEST_FAILED'
  }
}

/**
 * Who the caller is acting as.
 *
 * Where Easy Auth is on, the platform decides and this is ignored. In a UAT
 * environment deliberately left open, the persona switcher sets it so the
 * business team can walk the flow as each role without four accounts.
 */
let actingAs: string | null = null

export function setActingAs(email: string | null): void {
  actingAs = email
}

export function getActingAs(): string | null {
  return actingAs
}

async function parse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/**
 * Posts that are not acts anybody waits on: a preview composed, a route dry-run as the wizard
 * is answered, a notice marked read. Every other write counts as DIMS at work (`activity.ts`).
 */
const QUIET = /\/preview$|\/route-preview$|^\/notifications\//

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (actingAs) headers.set('x-dims-dev-user', actingAs)
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('content-type', 'application/json')
  }

  const writing = (init.method ?? 'GET') !== 'GET' && !QUIET.test(path)
  const ended = writing ? beginWrite() : null
  let response: Response
  let body: Record<string, unknown> | null
  try {
    response = await fetch(`${BASE}${path}`, { ...init, headers })
    body = (await parse(response)) as Record<string, unknown> | null
  } finally {
    ended?.()
  }

  if (!response.ok) {
    const code = (body?.code as string) ?? 'REQUEST_FAILED'
    const message =
      (body?.message as string) ??
      (response.status === 401
        ? 'Sign-in required.'
        : 'Something went wrong. The error has been logged.')
    throw new ApiError(response.status, code, message, (body?.detail as Record<string, unknown>) ?? {})
  }

  return body as T
}

/**
 * `?scope=` and `?status=` on the two big lists.
 *
 * Both are omitted when they are the default, so the URL a screen asks for is
 * the shortest true description of what it wants -- which is also what the
 * server's own defaults say, so the two cannot drift.
 */
function listQuery(scope?: string, life?: string): string {
  const parts = [scope ? `scope=${scope}` : '', life ? `status=${life}` : ''].filter(Boolean)
  return parts.length ? `?${parts.join('&')}` : ''
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    // The key is omitted rather than set to undefined: the SPA compiles with
    // exactOptionalPropertyTypes, where those are not the same thing.
    request<T>(path, body === undefined ? { method: 'POST' } : { method: 'POST', body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  /** Multipart, for attaching a real paper. */
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: 'POST', body: form }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}

// ---------------------------------------------------------------------------
// Shapes the API returns. Hand-maintained until the OpenAPI spec generates them.
// ---------------------------------------------------------------------------

/**
 * One thing the signed-in person has been told.
 *
 * The link is the entity it concerns rather than a URL, because this app has no
 * router: the shell maps entityType to a screen and hands the id over as the
 * row to land on.
 */
export interface Notification {
  id: string
  kind: string
  title: string
  body: string
  entityType: string | null
  entityId: string | null
  createdAt: string
  readAt: string | null
  /** Work, as against news. The registry decides, per kind. */
  needsYou: boolean
}

export interface NotificationFeed {
  /** Everything unread, which is what the panel counts. */
  unread: number
  /**
   * The unread ones that are somebody's next move, which is what the badge
   * counts. The two are different numbers: Jorja had 743 and 11.
   */
  needsYou: number
  rows: Notification[]
}

export interface Me {
  signedIn: boolean
  id: string
  email: string
  displayName: string
  division: 'LSG' | 'CDG' | null
  /** Their own roles and those of every group mailbox they read. */
  roles: string[]
  /** The group mailboxes they act for. */
  groups?: { id: string; email: string; displayName: string }[]
  authMode: 'open' | 'easy-auth'
}

export interface CategoryDocument {
  documentTypeCode: string
  label: string
  isMandatory: boolean
  phase: string
}

export interface Category {
  categoryCode: string
  name: string
  orderType: string | null
  legMaxDurationDays: number | null
  legAgeingBasis: 'DISPATCH' | 'INSTALLATION'
  caseStatutoryLimitDays: number
  onwardLegRequiresApproval: boolean
  /** Some purposes waive the paperwork on an onward leg. */
  onwardLegRequiresDocuments: boolean
  /** Whether Case Log India is asked about this purpose: an evaluation, either stand-by, a tender. */
  needsCaseLog: boolean
  approver: { division: string | null; approverName: string | null; delegateName: string | null; escalateAfterHours: number }[]
  requestDocuments: CategoryDocument[]
  returnDocuments: CategoryDocument[]
}

/** One shipment's paper trail. The unit an audit works in. */
export interface DocketRow {
  legId: string
  caseId: string
  caseRef: string
  /** The instrument, so every movement one unit made can be gathered. */
  assetId: string
  assetNumber: string | null
  /** DIMS's own number, which names a unit with no serial and no asset number. */
  unitNumber: number
  /** Out of Chennai and back again. A property of the journey, not the leg. */
  journeyComplete: boolean
  journeyStarted: boolean
  caseStatus: string
  /** The hero. What every other system and every officer quotes. */
  challanNumber: string
  challanDate: string | null
  direction: 'FORWARD' | 'RETURN'
  legSequence: number
  status: string
  instrument: string
  serialNumber: string | null
  requestor: string
  customer: string | null
  from: string
  to: string
  toCity: string | null
  ewayBillNumber: string | null
  carrierCode: string | null
  awbNumber: string | null
  docketSentAt: string | null
  dispatchedAt: string | null
  grnRecordedAt: string | null
  /** A cancelled number stays allocated and its document stays as issued. */
  cancelledAt: string | null
  movementValue: string | null
  /**
   * Whether this environment's document store holds the challan itself.
   *
   * The number is on the row either way, and saying so is better than a row
   * that silently lists everything except the important one.
   */
  hasChallan: boolean
  /** Everything that travelled, counting the challan, which always does. */
  paperCount: number
}

/**
 * What travelled with one shipment, fetched when its row is opened.
 *
 * It used to ride on every row of the list: 40% of a 903 KB response for 583
 * shipments, none of it drawn until somebody opens one.
 */
export interface DocketPapers {
  challan: {
    documentId: string
    sha256: string
    generatedAt: string
    cancelledAt: string | null
    version: number
  } | null
  papers: {
    id: string
    documentTypeCode: string
    label: string
    fileName: string
    sizeBytes: number
    uploadedAt: string
    sha256: string
  }[]
}

export interface StateRow {
  code: string
  name: string
}

/** One place the master already holds an address in. */
export interface PlaceSuggestion {
  city: string
  stateCode: string
  pincode: string | null
  stateName: string | null
  /** How many addresses in the master say exactly this. */
  seen: number
}

/**
 * One unit behind a pickup point: its id, and since 29-Sep-2026 its name and
 * what it moves at, because a requester may choose the unit.
 */
export interface PickupSlot {
  slotId: string
  returnBy: string | null
  inField: boolean
  /** Colleagues whose bookings also claimed it. Yours can still join. */
  reservedBy: string[]
  /** Its serial, else Finance's number, else DIMS's (`unitLabel`). */
  unit: string | null
  valueForMovement: string | null
}

/**
 * One place a booking would collect from, and everything free standing there.
 *
 * A request cannot straddle two of these — one pickup, one waybill, one docket
 * — so the catalogue row carries them: the first thing added narrows every row
 * after it, and that has to be visible before somebody hits it.
 */
export interface PickupPoint {
  key: string
  label: string
  city: string
  pincode: string | null
  /** The street. A collection point is somewhere a van goes, not a name. */
  addressLines: string | null
  tier: 'SAME_PIN' | 'SAME_CITY' | 'SAME_STATE' | 'HUB' | 'ELSEWHERE'
  free: number
  earliestReturnBy: string | null
  slots: PickupSlot[]
  /**
   * The case a booking from this place would join, and whose it is.
   *
   * Null for the warehouse. A unit released in the field is bookable from
   * where it stands and its movement belongs to the case it is already on,
   * because the statutory clock does not restart when an instrument changes
   * hands out there. It is the largest thing the product does on somebody's
   * behalf without being asked, and until now nothing said it.
   */
  joinsCaseRef: string | null
  joinsCaseOf: string | null
}

export interface ProductRow {
  id: string
  catalogueNumber: string
  description: string
  hsnCode: string | null
  gstRate: string | null
  /** What the demo inventory list calls it: Instrument, Accessories or Software. */
  category: string
  /** One division where the units agree, null where they do not. */
  division: string | null
  /** What a unit moves at. Units of one catalogue number do not always agree. */
  /** What the free units move at: the range they span, from the demo inventory list. */
  movesAt: { low: string; high?: string; varies: boolean } | null
  totalUnits: number
  availableUnits: number
  availabilityLabel: string
  /** Where the free ones stand, nearest the destination first. */
  pickups: PickupPoint[]
  readyForChallan: boolean
}

/**
 * A slot: where a free unit stands and how long it could stay out. What a
 * booking actually picks — the serial underneath is the system's business.
 */
export interface SlotRow {
  slotId: string
  city: string
  stateCode: string | null
  pincode: string | null
  /**
   * Where this unit would be collected from — a warehouse or a customer site.
   * One request has to stay inside one of these, so the form groups by it.
   */
  pickupKey: string
  pickupLabel: string
  tier: 'SAME_PIN' | 'SAME_CITY' | 'SAME_STATE' | 'HUB' | 'ELSEWHERE'
  inField: boolean
  atHub: boolean
  returnBy: string | null
  /** The case this unit is already on, which a booking of it would join. */
  joinsCaseRef: string | null
  joinsCaseOf: string | null
  /** Colleagues whose bookings also claimed this unit. Yours can still join. */
  reservedBy: string[]
}

export interface SlotsResponse {
  productId: string
  catalogueNumber: string
  description: string
  destination: { city: string; stateCode: string | null }
  slots: SlotRow[]
}

export interface AssetRow {
  id: string
  /** Finance's, for a unit on Finance's register; a unit added in DIMS has none. */
  assetNumber: string | null
  unitNumber: number
  catalogueNumber: string | null
  description: string
  serialNumber: string | null
  isSerialised: boolean
  /** Instrument, Accessories or Software: the register's own words. */
  category: string
  division: 'LSG' | 'CDG' | null
  netBookValue: string
  valueForMovement: string | null
  hsnCode: string | null
  gstRate: string | null
  status: string
  location: string | null
  /** The city it stands in — the live destination when out, the shelf's city otherwise. */
  city: string | null
  /**
   * Where a unit being packed is going: the city of the booking holding it. Null for every
   * other unit, and where no booking can be found. Custody names no movement before the
   * dispatch, so `city` is still the shelf's.
   */
  goingTo: string | null
  blockReasonCode: string | null
  blockNote: string | null
  caseRef: string | null
  caseId: string | null
  caseDays: number | null
  caseLimitDays: number | null
  legDays: number | null
  legMaxDurationDays: number | null
}

export interface AvailabilityUnit {
  assetId: string
  serialNumber: string | null
  /** Its serial, else Finance's number, else DIMS's (`unitLabel`). */
  unit: string
  status: string
  location: string
  netBookValue: string
  valueForMovement: string | null
  why: string | null
}

export interface CustomerRow {
  id: string
  sapCustomerCode: string | null
  name: string
  city: string | null
  stateCode: string | null
  gstin: string | null
  addressLines: string | null
  pincode: string | null
  isSapSourced: boolean
  /** Set when only an alias found it — AIIMS matching ALL INDIA INST. */
  matchedByAlias?: boolean
}

export interface CaseClock {
  elapsedDays: number
  limitDays: number
  remainingDays: number
  started: boolean
  stopped: boolean
  breached: boolean
  dueDate: string | null
}

/**
 * One end of an itinerary, whole: whose, the street, the city, the state and
 * the pin code (note 15). See `domain/trip-end.ts`.
 */
export interface AddressBlock {
  name: string
  lines: string | null
  city: string | null
  state: string | null
  pincode: string | null
}

/** One line of a case's history: when, what, who, and which movement it was about. */
export interface HistoryLine {
  at: string
  what: string
  who: string | null
  about: string | null
}

export interface LegSummary {
  id: string
  legSequence: number
  direction: 'FORWARD' | 'RETURN'
  /** On from one customer to the next, said by the server: forward and not out of our own location. */
  isOnward: boolean
  /** Which hop of the journey, among the legs that carried something; null for a cancelled one. */
  hop: number | null
  hops: number | null
  challanNumber: string | null
  status: string
  /** Who approved the booking it came from, read off the decision. On the movement page only. */
  approvedBy?: string | null
  from: string | null
  to: string
  toCity: string | null
  /**
   * The city this movement starts from.
   *
   * `from` is a party name: "Chennai demo room" for the warehouse, and the
   * customer's full registered name for a return or an onward leg -- fifty-odd
   * characters on real data. An itinerary wants the city at that end, the
   * same way it has always had `toCity` at the other.
   */
  fromCity: string | null
  /**
   * Both ends, whole. Where it starts is our own location for a first
   * movement and the previous movement's ship-to for an onward one or a
   * return. On the detail, not on a list row.
   */
  fromAddress?: AddressBlock | null
  toAddress?: AddressBlock
  ewayBillNumber: string | null
  /** When the challan was drawn — the approval's own moment. */
  challanDate: string | null
  /**
   * The number it was first issued as, where the series was started at the
   * paper's number over it. On the movement page only.
   */
  renumberedFrom?: string | null
  /** When the pickup was booked with the carrier. */
  pickupRequestedAt: string | null
  /**
   * Whether this movement needs an e-way bill at all, from its own value
   * against the current threshold. The desk asks this rather than looking for a
   * stamp, so the panel appears whenever the number is genuinely owed.
   */
  ewayBillRequired: boolean
  /** When the portal gave us a number. */
  ewayBillRequestedAt: string | null
  carrierCode: string | null
  /** What the carrier gave at booking. The waybill arrives on the slip, later. */
  carrierToken: string | null
  awbNumber: string | null
  boxCount: number | null
  approxWeightKg: number | null
  dispatchMode: 'AIR' | 'ROAD' | null
  /** Units on this movement: a case is headed by one, a booking can carry more, and an onward move takes them all. */
  unitCount?: number
  pickupContactName: string | null
  pickupContactPhone: string | null
  /** Where the docket reaches whoever hands it over, when the desk recorded somebody. */
  pickupContactEmail: string | null
  /** Whether the pickup request has been drawn for this movement. */
  pickupFormDrawn: boolean
  /** When the carrier's booking was recorded: the rail's "Pick-up booked". */
  pickupBookedAt: string | null
  docketSentAt: string | null
  /**
   * Who the docket reaches, decided by the same rule the send uses — so the
   * desk can name the person before pressing the button.
   */
  docketTo: { to: string; toName: string | null; cc: string[]; spocMissing: boolean; rule: string; note: string | null }
  dispatchedAt: string | null
  deliveredAt: string | null
  installedAt: string | null
  /** A requestor asked to cancel a movement that had already left. */
  cancellationRequestedAt: string | null
  cancellationNote: string | null
  /** When the demo ended and DIMS asked for the engineer to take it out. */
  deInstallRequestedAt: string | null
  deInstalledAt: string | null
  caseLogRequestedAt: string | null
  /** Case Log India's number for the installation call, once it has come back. */
  serviceCaseNumber: string | null
  /** Set when the holder declared the demo finished. Nothing has moved yet. */
  releasedAt: string | null
  /** When this movement was raised. A return raised by the desk ends the demo there (28-Sep). */
  raisedAt?: string | null | undefined
  releaseNote: string | null
  grnRecordedAt: string | null
  legDueDate: string | null
  /** The challan's taxable total. Null until a challan is stamped. */
  movementValue: string | null
  /** Part B of the e-way bill — the vehicle — attached to this movement. */
  ewayBillPartBAttached: boolean
  /** Every paper riding on this movement, by type. */
  documentTypeCodes: string[]
  /** More time asked for on this demo, newest first. The movement page's; a list row never has it. */
  extensions?: LegExtension[]
  /** The pickup request went from Outlook, recorded after the event. */
  pickupRequestOutside?: boolean
  /** The day the carrier said it would collect: "Blue Dart collects 28-Sep". A plan. */
  pickupDate: string | null
  /** The docket went from Outlook and was recorded as sent ("It has already gone"). */
  docketSentOutside: boolean
  /** What a movement recorded after it had gone went without: NO_DOCKET, NO_EWAY_BILL, NO_PART_B. */
  goneWithout: string[]
  /** The engineer asked for to take it out again, and when. */
  deInstallCaseLogRequestedAt: string | null
  /** More time asked for and not yet decided: "14 more days asked · with Feargal Butala". */
  waitingExtension: { days: number; askedAt: string; waitingOn: string | null } | null
}

/**
 * Whether an overrun demo may be given more time.
 *
 * Always an answer while the demo runs, so the button stays on the screen with
 * the sentence beside it rather than going missing.
 */
export type ExtensionAsk = { may: true; runsTo: string; latest: string } | { may: false; why: string }

export type ExtensionStatus = 'PENDING' | 'GRANTED' | 'REFUSED' | 'WITHDRAWN'

/** One ask for more time, as the movement it hangs on carries it. */
export interface LegExtension {
  id: string
  status: ExtensionStatus
  /** The day the demo ran to when it was asked, and the day asked for. */
  runsTo: string
  askedTo: string
  /** What is kept: days on top of the allowance, so they travel with the clock. */
  days: number
  reason: string
  askedAt: string
  askedBy: string
  decidedAt: string | null
  decidedBy: string | null
  decisionNote: string | null
  /** Who it is waiting on, while it waits. */
  waitingOn: string | null
}

/** One ask for more time, as the person deciding it sees it — everything the decision needs. */
export interface ExtensionView extends Omit<LegExtension, 'waitingOn'> {
  legId: string
  caseId: string
  caseRef: string
  instrument: string
  serialNumber: string | null
  categoryName: string
  customer: string
  city: string | null
  /** The person the demo is for, who may not be who asked. */
  requestor: string
  /** The allowance as it stands now, with any earlier grant already in it. */
  allowanceDays: number | null
  elapsedDays: number
  statutoryDueDate: string | null
  /** The latest day any extension may run to: the auto-return. */
  latest: string | null
  waitingOn: string | null
  ageHours: number
  /** Whether it is this person's to decide, now. */
  yours: boolean
}

/**
 * One rung of a leg's stage ladder — a dated event with the gap to the last one.
 *
 * After approval this replaces the status chip: both roles read the same rungs,
 * and the days between them are the answer to "counted from picked up, from
 * delivered, or from installed" without needing three clocks.
 */
export interface Stage {
  key: string
  label: string
  at: string | null
  reached: boolean
  daysFromPrevious: number | null
  /** This rung's date is earlier than the rung before it — a data problem. */
  outOfOrder: boolean
  daysSince: number | null
  optional: boolean
  current: boolean
  clockStartsHere: boolean
  note: string | null
}

/**
 * One movement, as a row in a list of cases reads it.
 *
 * Three quarters of a 927 KB `GET /cases` response at three hundred cases was
 * `legs` — every movement of every case, all thirty-eight fields, when a list
 * draws one. Most of those fields belong to the movement page: who the docket
 * reached, the carrier's token, the boxes and the weight, the pickup contact.
 * A list never asks.
 *
 * `LegSummary` is a superset of this, so anything holding a full movement can
 * be passed wherever a row is wanted, and the domain functions the lists share
 * take this narrower shape. That is the whole enforcement: a list screen that
 * reaches for `docketTo` stops compiling.
 */
export interface CaseLegRow {
  id: string
  legSequence: number
  direction: 'FORWARD' | 'RETURN'
  /** On from one customer to the next. Asked of the server rather than counted from `legSequence`. */
  isOnward: boolean
  /** "Leg 2 of 3", among the legs that carried something. The desk's words only. */
  hop: number | null
  hops: number | null
  status: string
  challanNumber: string | null
  /**
   * When the challan was drawn: the approval's own moment.
   *
   * `LegSummary` has always declared it and `GET /cases` has never sent it, so
   * every list row held `undefined` behind a type that said `string | null` -
   * and `lastStamp`, which answers "how long has this sat there", fell through
   * to nothing for a movement that has a challan and no wheels yet. Sent now.
   *
   * `pickupRequestedAt` was the other one, and it goes the other way: only the
   * rail reads it, and a rail is drawn on a movement.
   */
  challanDate: string | null
  from: string | null
  to: string
  fromCity: string | null
  toCity: string | null
  docketSentAt: string | null
  dispatchedAt: string | null
  deliveredAt: string | null
  installedAt: string | null
  releasedAt: string | null
  /** When this movement was raised. A return raised by the desk ends the demo there (28-Sep). */
  raisedAt?: string | null | undefined
  deInstalledAt: string | null
  grnRecordedAt: string | null
  cancellationRequestedAt: string | null
  legDueDate: string | null
  /** Searched for on the case list, which is where somebody types one. */
  ewayBillNumber: string | null
  awbNumber: string | null
  /**
   * What the desk's own queue needs to say what to do next.
   *
   * `domain/desk.ts` works out the next step for every row on Today — book the
   * pickup, record the e-way bill, send the docket — and these are what it
   * reads. Carried because a row says it, not because a movement page does.
   */
  carrierCode: string | null
  carrierToken: string | null
  /** When the booking was recorded. */
  pickupBookedAt: string | null
  dispatchMode: 'AIR' | 'ROAD' | null
  ewayBillRequired: boolean
  ewayBillPartBAttached: boolean
  /**
   * Whether the carrier pickup request has been drawn.
   *
   * The form comes before the booking — it is what somebody sends to *be*
   * given a booking token — and it was only reachable from inside a sheet
   * titled "Record the pickup booking", which is the step after it. A row that
   * has not drawn one now says so, in both directions.
   */
  pickupFormDrawn: boolean
  /** Units on this movement. A case is headed by one; a booking can carry more. */
  unitCount?: number
  /**
   * What the journey's words need on a row (28-Sep): how long the carrier has
   * had the request, whether the engineer has been asked for at either end,
   * what the holder said when the demo ended.
   */
  pickupRequestedAt: string | null
  caseLogRequestedAt: string | null
  serviceCaseNumber: string | null
  deInstallRequestedAt: string | null
  releaseNote: string | null
  /** The day the carrier said it would collect: "Blue Dart collects 28-Sep". A plan. */
  pickupDate: string | null
  /** The docket went from Outlook and was recorded as sent ("It has already gone"). */
  docketSentOutside: boolean
  /** What a movement recorded after it had gone went without: NO_DOCKET, NO_EWAY_BILL, NO_PART_B. */
  goneWithout: string[]
  /** The engineer asked for to take it out again, and when. */
  deInstallCaseLogRequestedAt: string | null
  /** More time asked for and not yet decided: "14 more days asked · with Feargal Butala". */
  waitingExtension: { days: number; askedAt: string; waitingOn: string | null } | null
}

export interface LegLadder {
  stages: Stage[]
  /** Which date the allowance counts from, and why — said out loud. */
  clockFrom: { stage: string; at: string | null; because: string }
  daysAtCurrentStage: number | null
}

/**
 * One movement, in full: everything a list row carries plus this endpoint's
 * own narrative.
 *
 * It extends `LegSummary` rather than restating it, which is the type-level
 * half of the same change on the server. The two used to be separate shapes
 * that had quietly diverged — the detail had no `ewayBillRequired`, no
 * `docketTo`, no carrier — so a screen wanting one movement had to load every
 * case and find it.
 */
export interface CaseLegDetail extends LegSummary {
  challanDate: string | null
  /** The movement's own stamps, so a route can carry its dates. */
  pickupRequestedAt: string | null
  totalTaxable: string
  totalInclTax: string
  legClock: {
    elapsedDays: number
    maxDurationDays: number | null
    remainingDays: number | null
    started: boolean
    overdue: boolean
    dueDate: string | null
    basisUsed: 'DISPATCH' | 'INSTALLATION' | 'DELIVERY' | null
  }
  /**
   * Whether more time may be asked for, and if not, why not. Null outside a
   * running demo, on the way home, and while the business matrix is off.
   */
  extension: ExtensionAsk | null
  ladder: LegLadder
  lines: {
    lineNumber: number
    description: string
    serialNumber: string | null
    hsnCode: string
    gstRate: string
    taxableValue: string
    valuationSource: string
    lineTotal: string
  }[]
}

/**
 * One case, in full. A `CaseSummary` with the case page's extras, so a screen
 * that has this never needs the list as well — which is what five of them
 * used to do.
 */
export interface CaseDetail extends Omit<CaseSummary, 'legs'> {
  categoryCode: string
  originLocation: string
  legs: CaseLegDetail[]
  /** The reminders that went to the requester, by rule, newest last (28-Sep). See `domain/told.ts`. */
  told?: { rule: string; at: string }[]
}

export interface CaseSummary {
  id: string
  caseRef: string
  status: string
  categoryName: string
  division: string
  requestor: string
  /**
   * The holder's id, and the default owner of any booking that moves it on.
   *
   * An onward move is a booking and somebody owns it. Without an id the screen
   * could only pass nothing, which made the case belong to whichever desk typed
   * it rather than to a person.
   */
  requestorUserId: string
  requestorEmail: string
  instrument: string
  serialNumber: string | null
  /** Its serial, else Finance's asset number, else DIMS's own number: what the case is headed with. */
  unitLabel: string
  currentlyAt: string
  /** Location is a city first, everywhere. The party's name is the fourth fact. */
  currentCity: string | null
  caseClock: CaseClock
  legCount: number
  /** When the case was opened. */
  createdAt: string
  /** When anything last happened to the case or any of its movements. */
  lastActivityAt: string
  /**
   * Whether an engineer has to install it before the demo starts. Null until
   * the asset register says, and silence reads as "yes" wherever it decides
   * anything — a clock that starts late is a promise kept, one that starts
   * early is a promise broken.
   */
  requiresInstallation: boolean | null
  /**
   * The date the requestor gave at booking, which is what the customer was
   * told. Half of the return promise; the other half is the category's
   * allowance from installation, on the leg as `legDueDate`.
   */
  plannedReturnDate: string | null
  /**
   * How far granted extensions let the demo run, where any were granted. The
   * booking's own date stops binding then — `plannedReturnDate` goes null and
   * the lengthened allowance on the leg is the promise.
   */
  extendedTo?: string | null
  /**
   * Return papers this purpose wants that the case does not have yet.
   *
   * Said before the button is pressed rather than after it is refused, so the
   * desk can attach what is missing where the block actually is.
   */
  returnDocumentsMissing: { documentTypeCode: string; label: string }[]
  legs: CaseLegRow[]
}

export interface RequestAttachment {
  id: string
  documentTypeCode: string
  label: string
  fileName: string
  contentType: string
  sizeBytes: number
  uploadedAt: string
  validatedAt: string | null
}

/** What the requestor typed, so it can be read back by them and by everyone
 *  acting on it. Captured and never shown is how a wrong address survives. */
export interface EnteredShipTo {
  name: string
  addressLines: string | null
  city: string | null
  state: string | null
  pincode: string | null
  gstin: string | null
  /** Who receives it at that address. Entered per case, never from the master —
   *  "we don't use the same name and all, so it will not go for the same
   *  person". */
  contactName: string | null
  contactPhone: string | null
}

export interface RequestSummary {
  id: string
  requestRef: string
  status: string
  categoryCode: string
  categoryName: string
  division: string
  requestor: string
  /** Whose booking it is, by id: what a draft carried on is rebuilt around. */
  requestorUserId: string | null
  customer: string | null
  city: string | null
  isOnwardLeg: boolean
  /** Set once a leg exists, so a screen can stop treating it as a request. */
  demoCaseId: string | null
  caseRef: string | null
  createdAt: string
  submittedAt: string | null
  /** When anything last happened to the booking itself; its case says the rest. */
  lastActivityAt: string
  requiredByDate: string | null
  /** The promise the booking was made against — the only clock this side shows. */
  returnByDate: string | null
  /**
   * The plan, as opposed to the promise: the day the requestor means to run
   * the demo and the day they expect to hand it back. Typed in the wizard and,
   * until this pass, never shown to anybody again — not on their own card, not
   * to the reviewer, not to the approver.
   */
  plannedDemoDate: string | null
  plannedReturnDate: string | null
  requestingFunction: string
  shipToPartyType: string
  endUserLocation: string | null
  /** Category H only: a tender demonstration is booked to a date and a venue. */
  tenderNumber: string | null
  demonstrationAt: string | null
  venue: string | null
  boxCount: number | null
  approxWeightKg: number | null
  dispatchMode: 'AIR' | 'ROAD' | null
  pickupContactName: string | null
  pickupContactPhone: string | null
  pickupContactEmail: string | null
  remarks: string | null
  requestorEmail: string
  /** Set only when somebody raised it for somebody else. */
  raisedBy: string | null
  /** The Sales Admin who has held a unit against it, once one has. */
  heldBy: string | null
  shipTo: EnteredShipTo | null
  /** Enough to put an unfinished form back on the screen. */
  customerId: string | null
  shipToAddressId: string | null
  clonedFromRequestId: string | null
  /**
   * When the requestor's part ended: the return was raised, or somebody else's
   * booking took the instrument onward. The case can still be open.
   */
  fulfilledAt: string | null
  lines: {
    id: string
    productId: string
    catalogueNumber: string
    description: string
    quantity: number
    /** The slot the requestor picked. Never a serial. */
    slotId: string | null
    /** Where this unit would be collected from, when it is bound to one. */
    pickedFrom: {
      city: string
      stateCode: string | null
      pincode: string | null
      pickupKey: string
      pickupLabel: string
      inField: boolean
    } | null
    /** Set when this line lost its unit to a competing booking at review. */
    struckAt: string | null
    struckReason: string | null
  }[]
  reservedSerials: (string | null)[]
  approver: string | null
  approvalStatus: string | null
  /** The step it is waiting on now: the FAS cross-check, the desk or the manager. */
  currentStep: StepNow | null
  /** How it was routed when it was sent: the category table, or the business's matrix. */
  routingMode: 'CATEGORY' | 'MATRIX'
  currentRound: number
  attachments: RequestAttachment[]
}

/** The level a step of the approval matrix's chain sits at. */
export type StepLevel = 'REVIEW' | 'DESK' | 'APPROVE'

export interface StepNow {
  taskId: string
  round: number
  level: StepLevel
  status: string
  names: string | null
  since: string | null
}

/** One step of the round a request is on, for the card that draws the chain. */
export interface ChainStepRow {
  taskId: string
  level: StepLevel
  status: string
  names: string | null
  skipReason: string | null
  since: string | null
  decision: { decision: string; reason: string | null; by: string; at: string } | null
}

/** A reviewer's correction, as the people after them see it. */
export interface CorrectionRow {
  field: string
  from: unknown
  to: unknown
  by: string
  at: string
}

export interface RequestDetail extends RequestSummary {
  /** The round it is on, step by step. Empty for a draft. */
  chain: ChainStepRow[]
  /** What the sender said changed, on a request sent again. */
  changeNote: string | null
  /** The last time it was sent back, by whom and why. */
  sentBack: { round: number; by: string | null; at: string | null; reason: string | null } | null
  corrections: CorrectionRow[]
  missingDocuments: { documentTypeCode: string; label: string }[]
  missingReturnDocuments: { documentTypeCode: string; label: string }[]
  valuation: {
    lines: {
      assetId: string
      serialNumber: string | null
      description: string
      catalogueNumber: string | null
      hsnCode: string | null
      gstRate: string | null
      source: string
      explanation: string
      unitValue: string
    }[]
    totalTaxable: string
    requiresEwayBill: boolean
    ewayBillThreshold: string
    missingHsn: (string | null)[]
  }
}

/** Everything the review screen needs that the requestor must never see. */
export interface PickupFacts {
  boxCount: number | null
  approxWeightKg: number | null
  dispatchMode: 'AIR' | 'ROAD' | null
  pickupContactName: string | null
  pickupContactPhone: string | null
  pickupContactEmail?: string | null
}

export interface ReviewPanel {
  requestId: string
  /** Who a pass sends it to, said by the server. */
  approverWillBe: string | null
  routingMode: 'CATEGORY' | 'MATRIX'
  pickup: PickupFacts
  /** Who stands at the pickup: the demo room's person on a first leg, the holder on an onward one. */
  pickupDefault: { contactName: string | null; contactPhone: string | null; contactEmail?: string | null }
  readiness: {
    everyLineHasHsnAndGst: boolean
    linesMissingRates: string[]
    placeOfSupplyDerivable: boolean
    issuerGstinResolved: boolean
    templateActive: boolean
  }
  lines: {
    lineId: string
    catalogueNumber: string
    description: string
    struckAt: string | null
    struckReason: string | null
    unit: { assetId: string; serialNumber: string; place: string | null; city: string | null; onCase: string | null } | null
    contention: { requestRef: string; requestor: string; city: string | null; askedAt: string | null }[]
    master: { hsnCode: string | null; gstRate: string | null }
    reviewed: { hsnCode: string; gstRate: string | null; reason: string | null } | null
  }[]
}

/**
 * A legal next move, decided by the server's transition table rather than by a
 * list of statuses written into a screen. `blockedReason` is the useful half:
 * the button stays visible and says what is stopping it.
 */
export interface LegAction {
  trigger: string
  to: string
  label: string
  blockedReason: string | null
  actor: 'HOLDER' | 'SALES_ADMIN'
  /**
   * Whether doing this moves the movement on, or only records something about
   * where it already is.
   *
   * The screen used to take the first runnable action as its primary button,
   * and the stay actions happened to come first — so "Log the installation
   * call" was the big green button at every stage of every journey.
   */
  kind: 'transition' | 'stay'
  /** Where this sits in the journey. The smallest runnable number is next. */
  priority: number
  /**
   * The movement this is recorded against, when that is not the one it is
   * offered on — the de-installation, once the return has been raised.
   */
  targetLegId?: string
}

export interface AttentionFlag {
  code: string
  severity: 'RED' | 'AMBER'
  headline: string
  detail: string
  chase: string | null
}

export interface Hop {
  legSequence: number
  direction: 'FORWARD' | 'RETURN'
  status: string
  from: string | null
  to: string
  toCity: string | null
  challanNumber: string | null
  dispatchedAt: string | null
  deliveredAt: string | null
  releasedAt?: string | null
  grnRecordedAt: string | null
  dueDate: string | null
  isLive: boolean
}

export interface FollowUpRow {
  id: string
  kind: string
  note: string | null
  raisedAt: string
  raisedByName: string | null
  recipients: string
}

export interface ChaseRow {
  caseId: string
  caseRef: string
  caseStatus: string
  categoryName: string
  division: string
  instrument: string
  serialNumber: string
  requestor: string
  requestorEmail: string
  customer: string | null
  legId: string
  legSequence: number
  legCount: number
  legStatus: string
  legDirection: 'FORWARD' | 'RETURN'
  /** On from one customer to the next, said by the server. */
  legIsOnward: boolean
  /** Which hop, among the legs that carried something: "leg 2 of 3". */
  legHop: number | null
  legHops: number
  challanNumber: string | null
  from: string
  place: string
  city: string | null
  stateCode: string | null
  stateName: string | null
  releasedAt: string | null
  releaseNote: string | null
  /** The requestor asked to cancel; Sales Admin resolves it from here. */
  cancellationRequestedAt: string | null
  cancellationNote: string | null
  /** What is moving, in rupees. Null until a challan exists. */
  movementValue: string | null
  /** Null for a case out and on track, which only `?all=1` returns. */
  severity: 'RED' | 'AMBER' | null
  flags: AttentionFlag[]
  /**
   * The date it is promised back by -- the day the requestor gave, or the
   * purpose's allowance, whichever is first -- and which one it is.
   */
  promise: {
    dueDate: string
    kind: 'planned' | 'allowance'
    daysLeft: number
    overdue: boolean
    otherDate: string | null
    otherKind: 'planned' | 'allowance' | null
  } | null
  /** What the requestor typed at booking, whether or not it still binds. */
  plannedReturnDate: string | null
  caseClock: CaseClock
  legClock: { elapsedDays: number | null; remainingDays: number | null; overdue: boolean } | null
  actions: LegAction[]
  followUpCount: number
  lastFollowUpAt: string | null
  followUps: FollowUpRow[]
  hops: Hop[]
}

export interface ChaseBoard {
  total: number
  red: number
  amber: number
  neverChased: number
  /** Out and inside every clock and promise; only on the board with everything. */
  onTrack?: number
  rows: ChaseRow[]
}

/** One row of a master, as the business supplied it. */
export type MasterRow = Record<string, unknown>

/** What came of a master correction: how many fields actually moved. */
export interface MasterEdit {
  id: string
  changed: number
}

/**
 * A unit of the demo inventory, as the edit sheet sends it.
 *
 * Every field optional, and only what was touched is sent: a field left out
 * is left alone, so two people correcting different columns of one row do not
 * undo each other and the audit records exactly what moved.
 */
export interface UnitEdit {
  /** Files the unit under another catalogue number DIMS carries. */
  catalogueNumber?: string
  category?: string
  division?: string
  serialNumber?: string
  description?: string
  netBookValue?: number
  movementValue?: number | null
}

/**
 * A unit DIMS did not have, as the Add sheet sends it: of a catalogue number
 * DIMS carries (`productId`), or of a new one (`newProduct`) -- one of the two.
 */
export interface NewUnit {
  productId?: string
  newProduct?: {
    catalogueNumber: string
    description: string
    hsnCode?: string
    gstRate?: number | null
    requiresInstallation?: boolean | null
  }
  serialNumber?: string
  description?: string
  category?: string
  division?: string
  netBookValue?: number
  movementValue?: number | null
}

export interface UnitAdded {
  id: string
  unitNumber: number
  /** Its serial, or its DIMS number where it has none. */
  label: string
  productId: string
}

/** Somebody named on a route: enough to show and to pick. */
export interface RoutePerson {
  readonly id: string
  readonly displayName: string
  readonly email: string
  /** A group mailbox rather than a person. */
  readonly isGroup: boolean
  readonly isActive: boolean
}

/** A member of a group mailbox, and who said so. */
export interface GroupMemberRow {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly isActive: boolean
  readonly source: 'DIMS' | 'DIRECTORY'
}

/** A group mailbox a person reads, and what it lets them do. */
export interface GroupRef {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly isActive: boolean
  readonly roles: readonly string[]
}

/** One row of the approval matrix, as User Management shows it. */
export interface RouteRow {
  readonly id: string
  readonly division: 'LSG' | 'CDG'
  readonly team: string
  readonly region: string
  readonly sheetRow: number | null
  readonly isActive: boolean
  readonly reviewer: RoutePerson | null
  readonly desk: RoutePerson | null
  readonly manager: RoutePerson | null
  readonly extension: RoutePerson | null
}

/** A person with access to DIMS, as IT sees them. */
export interface PersonRow {
  readonly id: string
  readonly email: string
  readonly displayName: string
  readonly division: 'LSG' | 'CDG' | null
  readonly isActive: boolean
  /** Entra holds their name and address; DIMS shows them and does not change them. */
  readonly knownToEntra: boolean
  readonly roles: readonly string[]
  /** A group mailbox: it never signs in, and its members act for it. */
  readonly isGroup: boolean
  readonly groupSyncedAt: string | null
  /** For a group, who reads it. */
  readonly members: readonly GroupMemberRow[]
  /** For a person, the groups they read. */
  readonly groups: readonly GroupRef[]
  /** Their own routes, as a requester. Two for Balendra Gillies. */
  readonly routes: readonly RouteRow[]
  readonly reviews: number
  readonly desks: number
  readonly approves: number
  readonly extends: number
}

/** One lane of the approval matrix: a row of the business's workbook. */
export interface MatrixLane {
  readonly id: string
  readonly sheetRow: number | null
  /** Which of the requester's rows this is: "Lane 2". */
  readonly lane: number
  readonly division: 'LSG' | 'CDG'
  readonly team: string
  readonly region: string
  readonly isActive: boolean
  readonly requester: RoutePerson
  readonly reviewer: RoutePerson | null
  readonly desk: RoutePerson | null
  readonly manager: RoutePerson | null
  readonly extension: RoutePerson | null
}

export interface ApprovalMatrixView {
  readonly source: { fileName: string | null; appliedAt: string | null; by: string | null } | null
  /** Lanes changed in User Management since that file. */
  readonly editsSince: number
  readonly levels: readonly { key: 'reviewer' | 'desk' | 'manager' | 'extension'; title: string; kind: string; says: string }[]
  readonly lanes: readonly MatrixLane[]
}

/** Everyone the switcher can become, as the one list (open environments only). */
export interface Switchable {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly division: 'LSG' | 'CDG' | null
  readonly roles: readonly string[]
  readonly groups: readonly { displayName: string; email: string }[]
  /** How many active lanes name them, at each column. */
  readonly matrix: { requester: number; reviewer: number; desk: number; manager: number; extension: number }
}

/** A person, as the edit sheet sends them: only what moved. */
export interface PersonEdit {
  displayName?: string
  email?: string
  division?: 'LSG' | 'CDG' | ''
  isActive?: boolean
  roles?: string[]
  /** Mark the address as a group mailbox, or as a person again. */
  isGroup?: boolean
}

/** A route, the same way. An empty string clears a column. */
export interface RouteEdit {
  reviewerUserId?: string
  deskUserId?: string
  managerUserId?: string
  extensionUserId?: string
  isActive?: boolean
}

/** A catalogue number, the same way. Its rates reach every unit of it. */
export interface ProductEdit {
  /** A respelling, which every unit of it follows. */
  catalogueNumber?: string
  description?: string
  hsnCode?: string
  gstRate?: number | null
  cessRate?: number | null
  requiresInstallation?: boolean | null
}

/**
 * An earlier stage of a movement, and what going back to it would take.
 *
 * The server decides all of it; the screen only draws the answer. A screen
 * that worked out for itself whether a button should be there is a screen
 * that disagrees with the server the first time a rule moves.
 */
export interface RollbackTarget {
  /** The rail stop it belongs to. */
  key: string
  label: string
  may: boolean
  /** Why not, as the person pressing it should read it. */
  why?: string
  /** Everything it takes away, one sentence each. */
  loses: string[]
}

export interface RollbackPlan {
  targets: RollbackTarget[]
  /** Why nothing on this movement can be rolled back, where that is the answer. */
  why?: string
}

export interface MasterPage {
  dataset: string
  total: number
  page: number
  pageSize: number
  rows: MasterRow[]
}

export interface CaseDocument {
  id: string
  documentTypeCode: string
  label: string
  fileName: string
  contentType: string
  sizeBytes: number
  sha256: string
  uploadedAt: string
  uploadedBy: string | null
  validatedAt: string | null
  /** "Request REQ-2026-00031" or "Leg 2" — where the paper came in. */
  arrivedWith: string
  /** Whose paper it is: the requestor's, or the desk's. Never mix the two. */
  source: 'REQUEST' | 'DESK'
  legSequence: number
  /**
   * When this paper actually went out in a docket, from the manifest.
   *
   * Null means it was in no envelope — which is the right answer for a paper
   * attached after the docket went, and used to be reported as "Sent with the
   * docket" because the label came off the movement rather than off the paper.
   */
  sentInDocketAt: string | null
  /**
   * False for a movement whose docket went before the manifest existed: all
   * that is certain there is that a paper uploaded afterwards was not in it.
   */
  sentCertain: boolean
}

/** What the docket would say, and what is wrong with it, before it goes. */
export interface DocketPreview {
  to: string
  cc: string[]
  subject: string
  body: string
  /** The whole mail as HTML, the facts as a table. */
  html: string
  /** The message: the part the sender may rewrite. The send puts the rows under it. */
  intro: string
  /** The facts, rendered from the movement and the papers chosen — never typed. */
  rows: { label: string; value: string }[]
  spocMissing: boolean
  papers: { label: string; fileName: string }[]
  /**
   * Who it reaches and why: the rule that chose the address ("the demo room
   * contact"), and the server's sentence when somebody stood in for a missing
   * one — chosen silently until now, which is how a docket for a box in
   * Chennai went to Ahmedabad.
   */
  recipient: {
    to: string
    toName: string | null
    rule: string
    note: string | null
    fallbackReason: 'WAREHOUSE_MAILBOX_MISSING' | null
  }
  /** Warnings the sender has to name before the send will go through. */
  warnings: { code: string; message: string }[]
}

/** One hit from the global search, and where it lives. */
export interface SearchHit {
  kind: 'request' | 'case' | 'challan' | 'unit' | 'customer'
  id: string
  label: string
  detail: string
  /** Which field the query matched, in words — an alias hit says so. */
  matchedOn: string
  screen: string
  focusId: string
}

export interface SearchResult {
  query: string
  /** Stated rather than inferred, so a surprising hit explains itself. */
  scope: string
  tooShort: boolean
  total: number
  hits: SearchHit[]
}

export interface ApprovalRow {
  taskId: string
  /** A FAS cross-check or an approval: what the person is being asked for. */
  level: StepLevel
  round: number
  requestId: string
  requestRef: string
  categoryName: string
  legMaxDurationDays: number | null
  statutoryLimitDays: number
  division: string
  requestor: string
  customer: string | null
  shipTo: string | null
  shipToCity: string | null
  isOnwardLeg: boolean
  ageHours: number
  withDelegate: boolean
  units: { serialNumber: string | null; description: string; catalogueNumber: string | null }[]
  documents: { label: string; fileName: string }[]
  requestorExposure: { openCases: number; overdueCases: number; worst: string | null }
}

export interface LocationRow {
  id: string
  code: string
  name: string
  type: string
  addressLines: string
  city: string
  state: string
  stateCode: string
  pincode: string | null
  gstin: string | null
  contactName: string | null
  contactPhone: string | null
  contactEmail: string | null
  /** Who is expecting what comes back. A different person from the one above. */
  returnsContactEmail: string | null
  isOriginWarehouse: boolean
  /** Legacy: the per-carrier account code lives on the logistics provider now. */
  carrierClientCode: string | null
  /** The letterhead a delivery challan prints at its head. */
  legalName: string | null
  legalNote: string | null
  phone: string | null
  salesEmail: string | null
  supportPhones: string | null
  website: string | null
  cin: string | null
  drugLicence: string | null
  certification: string | null
  /** Printed under "Issuer of Delivery Challan". Starts as the letterhead's company. */
  challanIssuerName: string | null
}

/** A challan series as Master data shows it: its format this year and what comes next. */
export interface ChallanSeries {
  seriesCode: 'DEMO_FWD' | 'DEMO_RET'
  label: string
  prefix: string
  sequenceWidth: number
  suffixPattern: string | null
  /** What a number ends with this year — 26 — so a number can be shown as it is typed. */
  yearSuffix: string | null
  periodKey: string
  nextValue: number
  nextNumber: string
  lastIssued: { number: string; at: string } | null
  /** Numbers standing this year, voided ones apart. */
  issued: number
  voided: number
  lastStart: {
    startValue: number
    prefix: string
    sequenceWidth: number
    setAt: string
    setBy: string | null
    reason: string
    voidedNumbers: string[]
  } | null
}

/** A number DIMS issued below a proposed start, and what the start does to it. */
export interface SeriesClash {
  allocationId: string
  formattedNumber: string
  legId: string | null
  caseRef: string | null
  reissuedAs: string | null
  /** In a sentence, for the list the sheet shows before anybody presses. */
  note: string
}

export interface SeriesStartPlan {
  periodKey: string
  problems: string[]
  clashes: SeriesClash[]
  continuesAt: number
  /** The number the next new challan carries once the clashes are reissued. */
  nextNumber: string
  nextValue: number
  /** Whether this person may void the clashes, and the server's sentence where not. */
  voiding: { may: boolean; why?: string }
}

export interface SeriesStarted {
  seriesCode: string
  periodKey: string
  nextNumber: string
  voided: string[]
  reissued: { from: string; to: string; legId: string; caseRef: string | null; paper: boolean }[]
}

export interface OperationalSettings {
  requestsFrozen: boolean
  requestsFrozenUntil: string
  reservationHoldHours: number
  ewayBillThreshold: string
  /** Screen keys kept out of the sidebar. Settings decides; the shell obeys. */
  hiddenScreens: string[]
  /** Whether a new request goes through the business's approval matrix. */
  approvalChain: boolean
}

/** What sending would reach, before anybody presses Send. */
export interface RoutePreview {
  routingMode: 'CATEGORY' | 'MATRIX'
  steps?: { level: StepLevel; names: string | null; skipped: string | null; skipIfUnchanged: string | null }[]
  refused?: string
}

/** A change to a request: only what moved. */
export type RequestEdit = Partial<
  Record<
    | 'remarks'
    | 'endUserLocation'
    | 'demoDate'
    | 'expectedReturnDate'
    | 'requiredByDate'
    | 'tenderNumber'
    | 'venue'
    | 'demonstrationAt'
    | 'pickupContactName'
    | 'pickupContactPhone'
    | 'pickupContactEmail',
    string | null
  >
> & {
  /** A new address, written with the change in one transaction. See `ship-to.ts` on the API. */
  shipTo?: Record<string, unknown>
}

// ---------------------------------------------------------------------------
// Endpoints, grouped the way the screens use them.
// ---------------------------------------------------------------------------

export const dims = {
  me: () => api.get<Me>('/me'),
  settings: () => api.get<OperationalSettings>('/reference/settings'),
  locations: () => api.get<LocationRow[]>('/reference/locations'),
  updateLocation: (id: string, body: Partial<Omit<LocationRow, 'id' | 'code' | 'type' | 'isOriginWarehouse'>>) =>
    api.patch<LocationRow>(`/reference/locations/${id}`, body),

  /** The bell: what this person has been told, newest first. */
  notifications: (scope: 'unread' | 'all' = 'unread') =>
    api.get<NotificationFeed>(`/notifications?scope=${scope}`),
  markNotificationRead: (id: string) => api.post<{ id: string; readAt: string | null }>(`/notifications/${id}/read`, {}),
  markAllNotificationsRead: () => api.post<{ marked: number }>('/notifications/read-all', {}),
  /**
   * The master as it stands, as a workbook to edit and send back.
   *
   * A list of column names is a blank sheet, and changing nine customers out
   * of five thousand meant retyping five thousand.
   */
  importTemplateUrl: (dataset: string) => `${BASE}/imports/datasets/${encodeURIComponent(dataset)}/template`,
  /** The refused rows of a file, in its own columns with a Why beside each. */
  importRejectedUrl: (batchId: string) => `${BASE}/imports/${encodeURIComponent(batchId)}/rejected`,
  /**
   * Everything said about one thing, read.
   *
   * Landing on the case a notice is about is the clearest signal it has been
   * received; leaving it unread afterwards is how a bell reaches 743.
   */
  markNoticesAboutRead: (entityType: string, entityId: string) =>
    api.post<{ marked: number }>(
      `/notifications/read-about/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`,
      {},
    ),
  categories: (shipToPartyType?: string) =>
    api.get<Category[]>(`/reference/categories${shipToPartyType ? `?shipToPartyType=${encodeURIComponent(shipToPartyType)}` : ''}`),
  reasonCodes: (domain: string) => api.get<{ code: string; label: string }[]>(`/reference/reason-codes?domain=${domain}`),
  states: () => api.get<StateRow[]>('/reference/states'),

  /** Every shipment DIMS has papered, with everything that travelled with it. */
  dockets: () => api.get<DocketRow[]>('/dockets'),

  /** What travelled with one shipment. Asked for when a row is opened. */
  docketPapers: (legId: string) => api.get<DocketPapers>(`/dockets/${legId}/papers`),

  /**
   * Everything that moved in a window, as one file.
   *
   * The other bundle answers "give me this shipment". This answers "give me
   * March" — whole journeys, their papers, and a workbook with a sheet for the
   * logistics question and a sheet for the usage one.
   */
  auditExport: async (from: string, to: string, completedOnly: boolean) => {
    const response = await fetch(`${BASE}/dockets/export`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(actingAs ? { 'x-dims-dev-user': actingAs } : {}),
      },
      body: JSON.stringify({ from, to, completedOnly }),
    })
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { message?: string } | null
      throw new ApiError(response.status, 'EXPORT_FAILED', detail?.message ?? 'The export could not be built.')
    }
    const disposition = response.headers.get('content-disposition') ?? ''
    const named = /filename="([^"]+)"/.exec(disposition)
    return { blob: await response.blob(), filename: named?.[1] ?? 'dims-audit.zip' }
  },

  /**
   * The papers for one or many shipments, as one zip.
   *
   * Fetched rather than linked because the selection is a list and a list does
   * not belong in a query string. The filename the server chose is honoured, so
   * what lands on disk says which shipments are in it.
   */
  docketBundle: async (legIds: string[]) => {
    const response = await fetch(`${BASE}/dockets/bundle`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // The same persona header every other call sends; this one bypasses the
        // JSON wrapper because the answer is bytes, not an object.
        ...(actingAs ? { 'x-dims-dev-user': actingAs } : {}),
      },
      body: JSON.stringify({ legIds }),
    })
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { message?: string } | null
      throw new ApiError(response.status, 'BUNDLE_FAILED', detail?.message ?? 'The bundle could not be built.')
    }
    const disposition = response.headers.get('content-disposition') ?? ''
    const named = /filename="([^"]+)"/.exec(disposition)
    return { blob: await response.blob(), filename: named?.[1] ?? 'dims-dockets.zip' }
  },

  /**
   * Places the master already knows, for the pin/city/state type-ahead.
   *
   * Suggestions, never a gate: what this cannot offer can still be typed. A new
   * site with a pin code nothing has shipped to is normal.
   */
  places: (q: string) => api.get<PlaceSuggestion[]>(`/reference/places?q=${encodeURIComponent(q)}`),
  /** Acme accounts, for choosing who a request is being raised for. */
  /** Everything in DIMS: references, challans, serials, customers, people. */
  search: (q: string) => api.get<SearchResult>(`/search?q=${encodeURIComponent(q)}`),

  /**
   * Name a colleague DIMS has not seen before, by name and Acme address.
   *
   * A find-or-create: naming somebody already here returns them untouched. The
   * stand-in for a directory lookup until Entra is wired in, at which point
   * this becomes a people picker over an AD query and the rows it created are
   * the ones with no object id to reconcile.
   */
  addPerson: (name: string, email: string, division?: 'LSG' | 'CDG') =>
    api.post<{
      id: string
      displayName: string
      email: string
      division: 'LSG' | 'CDG' | null
      created: boolean
    }>('/reference/people', { name, email, ...(division ? { division } : {}) }),

  /**
   * One master, a page at a time. Read-only: the import is the only way in.
   */
  master: (
    dataset: string,
    options: { q?: string; lens?: string; page?: number; sort?: string; dir?: string; standing?: string } = {},
  ) => {
    const query = new URLSearchParams()
    if (options.q) query.set('q', options.q)
    if (options.lens && options.lens !== 'all') query.set('lens', options.lens)
    if (options.standing) query.set('standing', options.standing)
    if (options.page) query.set('page', String(options.page))
    // Only when a column is named: a table with no sort asks for none, and
    // the server answers with the order the table was designed in.
    if (options.sort) {
      query.set('sort', options.sort)
      if (options.dir === 'desc') query.set('dir', 'desc')
    }
    const text = query.toString()
    return api.get<MasterPage>(`/admin/master/${dataset}${text ? `?${text}` : ''}`)
  },

  /** User Management. IT only. */
  adminUsers: () => api.get<PersonRow[]>('/admin/users'),
  addUser: (body: { email: string; displayName?: string; division?: 'LSG' | 'CDG'; roles?: string[]; isGroup?: boolean }) =>
    api.post<{ id: string; email: string; displayName: string }>('/admin/users', body),
  editUser: (id: string, body: PersonEdit) => api.patch<{ id: string }>(`/admin/users/${id}`, body),
  editRoute: (id: string, body: RouteEdit) => api.patch<{ id: string }>(`/admin/routes/${id}`, body),
  addRoute: (body: {
    requesterUserId: string
    division: 'LSG' | 'CDG'
    team: string
    region: string
    reviewerUserId?: string
    deskUserId?: string
    managerUserId: string
    extensionUserId?: string
  }) => api.post<{ id: string }>('/admin/routes', body),
  /** Somebody who reads a group mailbox, and so acts for it. */
  addMember: (groupId: string, userId: string) =>
    api.post<{ groupId: string; memberId: string }>(`/admin/users/${groupId}/members`, { userId }),
  removeMember: (groupId: string, memberId: string) =>
    api.del<{ groupId: string; memberId: string }>(`/admin/users/${groupId}/members/${memberId}`),
  /** Ask the directory who is in it. Refused, in words, until Graph is connected. */
  syncMembers: (groupId: string) =>
    api.post<{ kind: 'group' | 'mailbox' | 'unknown'; added: number; removed: number; said: string }>(
      `/admin/users/${groupId}/members/sync`,
      {},
    ),
  /** The approval matrix, a row per lane. The desk reads it; IT changes it. */
  approvalMatrix: () => api.get<ApprovalMatrixView>('/admin/approval-matrix'),
  matrixNamed: (userId: string) =>
    api.get<{
      person: { id: string; displayName: string; email: string; isActive: boolean; isGroup: boolean; roles: string[] }
      named: { laneId: string; sheetRow: number | null; requester: string; as: string }[]
    }>(`/admin/approval-matrix/people/${userId}`),
  replaceInMatrix: (body: { fromUserId: string; toUserId: string; preview?: boolean }) =>
    api.post<{ replaced: number; lanes: number; from: string; to: string }>('/admin/approval-matrix/replace', body),
  /** The switcher's one list: everybody, their roles and where the matrix names them. */
  everyone: () => api.get<Switchable[]>('/reference/people/everyone'),

  editUnit: (id: string, body: UnitEdit) => api.patch<MasterEdit>(`/admin/master/assets/${id}`, body),
  editProduct: (id: string, body: ProductEdit) => api.patch<MasterEdit>(`/admin/master/products/${id}`, body),
  addUnit: (body: NewUnit) => api.post<UnitAdded>('/admin/master/assets', body),
  /** A unit that was never booked: gone. One with a history is refused, and retired instead. */
  removeUnit: (id: string) => api.del<{ id: string; removed: 'deleted' }>(`/admin/master/assets/${id}`),
  retireUnit: (id: string, reason: string) =>
    api.post<{ id: string; removed: 'retired' }>(`/admin/master/assets/${id}/retire`, { reason }),

  /** Every earlier stage of a movement, and what going back to each would take. The desk's and IT's. */
  rollbackPlan: (legId: string) => api.get<RollbackPlan>(`/legs/${legId}/rollback`),
  rollBack: (legId: string, to: string, reason: string) =>
    api.post<{ legId: string; to: string; label: string; status: string; loses: string[] }>(`/legs/${legId}/rollback`, {
      to,
      reason,
    }),

  people: (q?: string) =>
    api.get<{ id: string; displayName: string; email: string; division: 'LSG' | 'CDG' | null }[]>(
      `/reference/people${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),

  /** The register counted by its one rule (`domain/register.ts`), every active unit once. */
  fleet: () =>
    api.get<{
      total: number
      onTheShelf: number
      out: number
      beingPacked: number
      onTheRoad: number
      atCustomers: number
      outOfAction: number
    }>('/assets/fleet'),

  /**
   * The catalogue, answered against where the booking is going.
   *
   * The destination is what makes the rows useful rather than decorative: each
   * one says where its free units stand, nearest first, which is the fact that
   * decides whether it can join this request at all.
   */
  products: (
    q?: string,
    destination?: { city?: string | undefined; stateCode?: string | undefined; pincode?: string | undefined },
    browse?: { category?: string | null | undefined; limit?: number | undefined },
  ) => {
    const search = new URLSearchParams()
    if (q) search.set('q', q)
    if (browse?.category) search.set('category', browse.category)
    if (browse?.limit) search.set('limit', String(browse.limit))
    if (destination?.city) search.set('city', destination.city)
    if (destination?.stateCode) search.set('stateCode', destination.stateCode)
    if (destination?.pincode) search.set('pincode', destination.pincode)
    const qs = search.toString()
    return api.get<ProductRow[]>(`/products${qs ? `?${qs}` : ''}`)
  },
  assets: (params: { q?: string; status?: string } = {}) => {
    const search = new URLSearchParams()
    if (params.q) search.set('q', params.q)
    if (params.status && params.status !== 'All') search.set('status', params.status)
    const qs = search.toString()
    return api.get<{ total: number; shown: number; rows: AssetRow[] }>(`/assets${qs ? `?${qs}` : ''}`)
  },
  availability: (catalogueNumber: string) =>
    api.get<{ catalogueNumber: string; total: number; available: number; units: AvailabilityUnit[] }>(
      `/assets/availability/${encodeURIComponent(catalogueNumber)}`,
    ),
  blockAsset: (id: string, reasonCode: string, note?: string) => api.post(`/assets/${id}/block`, { reasonCode, note }),
  unblockAsset: (id: string, note?: string) => api.post(`/assets/${id}/unblock`, { note }),

  customers: (q: string) => api.get<CustomerRow[]>(`/customers?q=${encodeURIComponent(q)}`),
  createCustomer: (body: Record<string, unknown>) => api.post<CustomerRow>('/customers', body),
  createShipTo: (body: Record<string, unknown>) => api.post<{ id: string; stateCode: string }>('/customers/ship-to', body),

  requests: (scope?: 'mine', life?: 'live' | 'over') =>
    api.get<RequestSummary[]>(`/requests${listQuery(scope, life)}`),
  request: (id: string) => api.get<RequestDetail>(`/requests/${id}`),
  createRequest: (body: Record<string, unknown>) => api.post<{ id: string; requestRef: string }>('/requests', body),
  /** Where each free unit stands, nearest the destination first. Never a serial. */
  /**
   * Where free stock stands, nearest the destination first. The purpose is no
   * longer part of the question: it used to set each slot's return-by date from
   * the category allowance, and that allowance measures a demo that begins at
   * an installation nobody has done yet.
   */
  slots: (productId: string, city?: string, stateCode?: string, pincode?: string) => {
    const q = new URLSearchParams()
    if (city) q.set('city', city)
    if (stateCode) q.set('stateCode', stateCode)
    if (pincode) q.set('pincode', pincode)
    const query = q.toString()
    return api.get<SlotsResponse>(`/products/${productId}/slots${query ? `?${query}` : ''}`)
  },
  /**
   * Park a booking until stock exists. The honest answer when every unit of a
   * product is already out and the review cannot award one.
   */
  holdForStock: (id: string) => api.post<{ status: string }>(`/requests/${id}/hold-for-stock`),

  /** The requestor changes their mind before a decision. Stage-aware. */
  withdrawRequest: (id: string) => api.post<{ status: string }>(`/requests/${id}/withdraw`),
  /**
   * Start a second request from this one — the way out of "these units stand in
   * two different places". Everything but the lines copies across.
   */
  cloneRequest: (id: string) =>
    api.post<{ id: string; requestRef: string; papersCopied: number }>(`/requests/${id}/clone`),

  /** A draft dies completely; only the audit line remains of it. */
  deleteDraft: (id: string) => api.del<{ deleted: boolean; requestRef: string }>(`/requests/${id}`),
  attach: (id: string, documentTypeCode: string, file: File) => {
    const form = new FormData()
    form.append('documentTypeCode', documentTypeCode)
    form.append('file', file)
    return api.upload<RequestAttachment>(`/requests/${id}/attachments`, form)
  },
  removeAttachment: (id: string, attachmentId: string) => api.post(`/requests/${id}/attachments/${attachmentId}/remove`),
  submitRequest: (id: string, changeNote?: string) =>
    api.post<{ status: string; returnByDate?: string | null; autoReview?: { passed: boolean; note?: string } }>(
      `/requests/${id}/submit`,
      changeNote ? { changeNote } : {},
    ),
  /** Change a request: its people on a draft or a send-back, its reviewer while they have it. */
  editRequest: (id: string, body: RequestEdit) => api.patch<{ id: string; status: string }>(`/requests/${id}`, body),
  discardCorrections: (id: string) => api.post<{ id: string }>(`/requests/${id}/corrections/discard`),
  /** The desk sends it back, instead of passing it or declining it. */
  sendBackRequest: (id: string, reason: string) =>
    api.post<{ status: string }>(`/requests/${id}/send-back`, { reason }),
  routePreview: (body: { requestorUserId?: string; categoryCode?: string; division?: string; isOnwardLeg?: boolean }) =>
    api.post<RoutePreview>('/requests/route-preview', body),
  /** Pass awards the units and routes for approval in one act; reject frees every claim. */
  reviewRequest: (id: string, body: Record<string, unknown>) =>
    api.post<{ routed: boolean; taskId?: string; autoApproved?: boolean; request: { status: string } }>(
      `/requests/${id}/review`,
      body,
    ),
  /** What the reviewer sees and the requestor never does: serials, contention, readiness. */
  reviewPanel: (id: string) => api.get<ReviewPanel>(`/requests/${id}/review-panel`),

  approvals: () => api.get<ApprovalRow[]>('/approvals'),
  /** Approving IS issuing: the response carries the challan drawn in the same act. */
  decide: (taskId: string, decision: 'APPROVE' | 'REJECT' | 'PASS' | 'SEND_BACK', reason?: string) =>
    api.post<{
      requestId: string
      decision: string
      challanNumber?: string
      caseRef?: string
      caseId?: string
      legId?: string
    }>(`/approvals/${taskId}/decide`, { decision, reason }),

  cases: (scope?: 'mine', life?: 'open' | 'shut') => api.get<CaseSummary[]>(`/cases${listQuery(scope, life)}`),
  /** The bookings behind one case, asked for by the case. */
  requestsForCase: (caseId: string) => api.get<RequestSummary[]>(`/requests?caseId=${encodeURIComponent(caseId)}`),
  case: (id: string) => api.get<CaseDetail>(`/cases/${id}`),

  /** How many are open and how many are shut, without sending either. */
  caseCount: (scope?: 'mine') =>
    api.get<{ open: number; shut: number }>(`/cases/count${scope ? `?scope=${scope}` : ''}`),

  /**
   * One movement, by its own id, with the case around it.
   *
   * The desk works in movements and had no way to ask for one, so `Move.tsx`
   * loaded every case the reader could see and searched them — 46 KB to render
   * a page about a single box.
   */
  leg: (id: string) => api.get<{ case: CaseDetail; leg: CaseLegDetail }>(`/legs/${id}`),

  /**
   * The e-way bill: its number, and the portal's paper when it has come.
   * Recording again corrects the number (28-Sep-2026: Part B follows later).
   */
  recordEwayBill: (legId: string, ewayBillNumber: string, file?: File | null) => {
    const form = new FormData()
    form.append('ewayBillNumber', ewayBillNumber)
    if (file) form.append('file', file)
    return api.upload<{ ewayBillNumber: string; attachment: RequestAttachment | null }>(`/legs/${legId}/eway-bill`, form)
  },
  /** The pickup as booked with the carrier: who carries it, under which waybill. */
  bookPickup: (legId: string, carrierCode: string, carrierToken: string, awbNumber?: string, pickupDate?: string) =>
    api.post(`/legs/${legId}/pickup`, {
      carrierCode,
      carrierToken,
      ...(awbNumber ? { awbNumber } : {}),
      ...(pickupDate ? { pickupDate } : {}),
    }),
  /** A pickup request or a docket sent from Outlook, recorded as sent on the day it went. */
  sentOutside: (legId: string, what: 'pickup-request' | 'docket', sentOn?: string) =>
    api.post(`/legs/${legId}/${what}/outside`, sentOn ? { sentOn } : {}),
  /**
   * "It has already gone": booked and papered outside DIMS, recorded after the
   * box left. Only the day it left is required; the answer says what it went without.
   */
  recordGone: (
    legId: string,
    body: {
      pickupRequestSentOn?: string
      carrierCode?: string
      carrierToken?: string
      pickupDate?: string
      ewayBillNumber?: string
      docketSentOn?: string
      dispatchedOn: string
      awbNumber?: string
    },
  ) => api.post<{ legId: string; status: string; dispatchedAt: string; without: string[] }>(`/legs/${legId}/gone`, body),
  /** Draw the pickup request with the facts the form carries; drawing again supersedes. */
  drawPickupForm: (
    legId: string,
    facts: {
      boxCount?: number
      approxWeightKg?: number
      dispatchMode?: 'AIR' | 'ROAD'
      pickupContactName?: string
      pickupContactPhone?: string
      pickupContactEmail?: string
      /** Who is being asked. The form prints our account code with them. */
      carrierCode?: string
    },
  ) => api.post<{ legId: string; challanNumber: string; version: number }>(`/legs/${legId}/pickup-form`, facts),
  /**
   * The booking, changed before the docket goes: absent leaves a field, an
   * empty string clears it. The answer says what moved, and warns where a
   * recorded e-way bill names the old carrier.
   */
  changeBooking: (
    legId: string,
    body: Partial<
      Record<
        | 'carrierCode'
        | 'carrierToken'
        | 'awbNumber'
        | 'pickupContactName'
        | 'pickupContactPhone'
        | 'pickupContactEmail'
        | 'pickupDate',
        string
      > & { boxCount: number; approxWeightKg: number; dispatchMode: 'AIR' | 'ROAD' }
    >,
  ) =>
    api.post<{ legId: string; changes: { field: string; from: string | null; to: string | null }[]; warnings: string[] }>(
      `/legs/${legId}/booking`,
      body,
    ),
  /**
   * The carriers DIMS can book with, as the master holds them.
   *
   * A hard-coded table in two files until Expeditors needed adding, which
   * meant a deployment — and its account code, which prints on every pickup
   * request, had nowhere to live.
   */
  carriers: () => api.get<{ id: string; key: string; name: string; accountCode: string | null }[]>('/reference/carriers'),
  allCarriers: () =>
    api.get<
      { id: string; key: string; name: string; accountCode: string | null; isActive: boolean; sortOrder: number }[]
    >('/reference/carriers/all'),
  addCarrier: (body: { name: string; accountCode?: string }) => api.post('/reference/carriers', body),
  updateCarrier: (id: string, body: { name?: string; accountCode?: string; isActive?: boolean }) =>
    api.patch(`/reference/carriers/${id}`, body),
  pickupFormUrl: (legId: string) => `${BASE}/legs/${legId}/pickup-request.html`,
  /**
   * The same sheet, sent as a file.
   *
   * This is the one paper whose purpose is to leave DIMS — somebody attaches
   * it to a mail asking the carrier for a booking token — and opening it in a
   * tab left them to find the browser's own save, which nobody did.
   */
  /** The same sheet as a PDF, to save and attach to the mail (27-Sep-2026: the HTML opened as a page, not a paper). */
  pickupFormDownloadUrl: (legId: string) => `${BASE}/legs/${legId}/pickup-request.pdf?download=1`,
  /** The pickup request as the body of a mail, from the same snapshot as the printable. */
  pickupRequestMail: (legId: string) =>
    api.get<{ subject: string; body: string; html: string }>(`/legs/${legId}/pickup-request/mail`),
  /** The waybill from the slip, once it is to hand. */
  recordWaybill: (legId: string, awbNumber: string) => api.post(`/legs/${legId}/waybill`, { awbNumber }),
  /** Dispatch with the date it actually left — never in the future. */
  confirmDispatch: (legId: string, body: { dispatchConfirmationRef?: string; at?: string; awbNumber?: string } = {}) =>
    api.post(`/legs/${legId}/dispatch`, body),
  /** Confirmed by the person who received it, with the date it actually arrived. */
  /** Arrived, dated — with Case Log India's number, where it has come by now. */
  confirmDelivery: (legId: string, at?: string, serviceCaseNumber?: string, installedOn?: string) =>
    api.post(`/legs/${legId}/deliver`, {
      ...(at ? { at } : {}),
      ...(serviceCaseNumber ? { serviceCaseNumber } : {}),
      ...(installedOn ? { installedOn } : {}),
    }),
  /** The number Case Log India gave back, for a call logged without one. */
  addCaseNumber: (legId: string, serviceCaseNumber: string) =>
    api.post(`/legs/${legId}/case-number`, { serviceCaseNumber }),
  /**
   * The printable papers, straight off the stored snapshots.
   *
   * The pickup-request and e-way-bill sheets are gone from here: DIMS no longer
   * draws them, because it never booked the pickup or raised the bill. Their
   * routes remain on the API for legs stamped while it did.
   */
  challanPrintUrl: (legId: string) => `${BASE}/legs/${legId}/challan.html`,
  /** The challan as a file: what the viewer's Download hands over, and what the docket bundle holds. */
  challanPdfUrl: (legId: string) => `${BASE}/legs/${legId}/challan.pdf?download=1`,
  docketUrl: (legId: string) => `${BASE}/legs/${legId}/docket.html`,
  recordInstallation: (legId: string, body: { at?: string; workOrderNumber?: string } = {}) =>
    api.post(`/legs/${legId}/install`, body),
  /**
   * Two stages that are not transitions: the instrument is at the customer
   * before and after, so neither moves the leg anywhere.
   */
  recordDeInstallation: (legId: string, at?: string) =>
    api.post(`/legs/${legId}/de-install`, at ? { at } : {}),
  /**
   * The case-log request, composed from what is already on file.
   *
   * A GET: it writes nothing and hands back the exact subject and body, so the
   * requestor sees what they are about to send. Recording that it went is
   * logServiceCall.
   */
  /** `call` says which it is; absent, the server guesses the way it used to. */
  caseLogEmail: (legId: string, call?: 'install' | 'deinstall') =>
    api.get<{
      caseRef: string
      purpose: 'INSTALLATION' | 'DE_INSTALLATION' | 'TENDER_DEMONSTRATION'
      alreadyLoggedAt: string | null
      serviceCaseNumber: string | null
      email: { to: string; cc: string[]; subject: string; body: string }
      mailto: string
    }>(`/legs/${legId}/case-log-email${call ? `?call=${call}` : ''}`),

  logServiceCall: (legId: string, body: { at?: string; serviceCaseNumber?: string } = {}) =>
    api.post(`/legs/${legId}/service-call`, body),
  /**
   * The second call, to book the engineer who takes it out.
   *
   * Its own door because it is its own booking with its own number — one pair
   * of columns meant this could not be logged once the installation call had
   * been, and the de-installation then waited on an engineer nobody had asked
   * for.
   */
  logDeInstallCall: (legId: string, body: { at?: string; serviceCaseNumber?: string } = {}) =>
    api.post(`/legs/${legId}/deinstall-call`, body),
  enterUse: (legId: string) => api.post(`/legs/${legId}/in-use`),
  recordGrn: (legId: string, body: Record<string, unknown>) => api.post(`/legs/${legId}/grn`, body),
  attachToLeg: (legId: string, documentTypeCode: string, file: File) => {
    const form = new FormData()
    form.append('documentTypeCode', documentTypeCode)
    form.append('file', file)
    return api.upload<RequestAttachment>(`/legs/${legId}/attachments`, form)
  },
  /**
   * Take a paper back off, while the movement has still told nobody. The API
   * refuses once the docket has gone, because from then on the list is a
   * record of what was sent.
   */
  removeFromLeg: (legId: string, attachmentId: string) =>
    api.post<unknown>(`/legs/${legId}/attachments/${attachmentId}/remove`, {}),
  /**
   * Send the docket, with the papers the desk chose. Re-sending is allowed —
   * the first waybill slip is sometimes the wrong one.
   */
  /**
   * What the docket would say, before it says it.
   *
   * The same composer answers this and the send, so what is previewed is what
   * goes out — unless the sender edits it, which is the point.
   */
  previewDocket: (legId: string, attachmentIds: string[], body?: string) =>
    api.post<DocketPreview>(`/legs/${legId}/docket/preview`, { attachmentIds, ...(body ? { body } : {}) }),

  sendDocket: (
    legId: string,
    attachmentIds: string[],
    written?: {
      subject?: string
      body?: string
      acknowledge?: readonly string[]
      /** Who it goes to, when the sender typed somebody else. Any address. */
      to?: readonly string[]
      cc?: readonly string[]
    },
  ) =>
    api.post<{
      legId: string
      challanNumber: string
      docketSentAt: string
      resent: boolean
      edited: boolean
      /** Whether it went to somebody other than DIMS's own choice. */
      readdressed: boolean
      recipients: string[]
      papers: { label: string; fileName: string }[]
      spocMissing: boolean
    }>(`/legs/${legId}/docket`, { attachmentIds, ...(written ?? {}) }),

  requestReturn: (legId: string) =>
    api.post<{
      caseId: string
      caseRef: string
      returnLegId: string
      legSequence: number
      direction: string
      challanNumber: string | null
      challanBlockedOn: string | null
    }>(
      `/legs/${legId}/request-return`,
    ),
  /** Re-attempts a blocked return challan; it normally draws itself. */
  generateReturnChallan: (legId: string) =>
    api.post<{ challanNumber: string; seriesCode: string; direction: string }>(`/legs/${legId}/return-challan`),
  /** A post-dispatch change of mind. Sales Admin resolves it. */
  requestCancellation: (legId: string, note?: string) =>
    api.post<{ legId: string; caseRef: string }>(`/legs/${legId}/cancellation-request`, note ? { note } : {}),
  /**
   * Cancels a leg and keeps its challan as a cancelled record.
   *
   * The acknowledgement is required because DIMS cannot cancel the e-way bill
   * or the carrier pickup — both live outside it.
   */
  cancelLeg: (legId: string, body: { reasonCode: string; note?: string; externalCancellationsDone: boolean }) =>
    api.post<{ challanNumber: string | null; cancelledAt: string; documentsKept: number }>(
      `/legs/${legId}/cancel`,
      body,
    ),

  /** The challan as issued — written once, readable even after cancellation. */
  challanDocumentUrl: (legId: string) => `${BASE}/legs/${legId}/challan-document`,

  cancelledChallans: () =>
    api.get<{
      total: number
      rows: {
        legId: string
        caseRef: string
        challanNumber: string | null
        direction: 'FORWARD' | 'RETURN'
        challanDate: string | null
        cancelledAt: string | null
        cancelledReasonCode: string | null
        instrument: string
        serialNumber: string
        requestor: string
        wasGoingTo: string
        totalTaxable: string
        documentSha256: string | null
        documentCancelledReason: string | null
      }[]
    }>('/admin/cancelled-challans'),

  closeCase: (caseId: string) => api.post<{ caseRef: string; status: string }>(`/cases/${caseId}/close`),

  /**
   * The instrument is not coming back. Closes the case without a return and
   * takes the unit off the register.
   *
   * `financeNotified` is the acknowledgement the business asked for — the API
   * refuses without it, because writing an asset off is Finance's entry to make
   * and this only records that it happened.
   */
  writeOffCase: (caseId: string, body: { reasonCode: string; note?: string; financeNotified: boolean }) =>
    api.post<{
      caseRef: string
      status: string
      closedReasonCode: string | null
      assetNumber: string | null
      /** Every unit that left the register with the case, by its label, the case's own first. */
      units: string[]
      lastKnownPlace: string
    }>(`/cases/${caseId}/write-off`, body),

  /**
   * The holder's one movement action, and it moves nothing. No destination is
   * sent because none is accepted: where it goes next is Sales Admin's call.
   */
  /**
   * The demo is over. Moves nothing and picks no destination — and where the
   * instrument was installed, this is also what asks for the de-installation.
   */
  release: (
    legId: string,
    note?: string,
    deInstalledOnSite?: boolean,
    days: { finishedOn?: string | undefined; deInstalledOn?: string | undefined } = {},
  ) =>
    api.post<{
      caseRef: string
      status: string
      releasedAt: string
      currentlyAt: string | null
      deInstallationRequested: boolean
      deInstalledOnSite: boolean
    }>(`/legs/${legId}/release`, {
      ...(note ? { note } : {}),
      ...(deInstalledOnSite ? { deInstalledOnSite: true } : {}),
      ...(days.finishedOn ? { finishedOn: days.finishedOn } : {}),
      ...(days.deInstalledOn ? { deInstalledOn: days.deInstalledOn } : {}),
    }),

  /** The email a chase would send — same composer as the send itself. */
  chaseEmail: (caseId: string, kind: string, note?: string) =>
    api.get<{ to: string; subject: string; body: string }>(
      `/cases/${caseId}/chase-email?kind=${encodeURIComponent(kind)}${note ? `&note=${encodeURIComponent(note)}` : ''}`,
    ),

  followUp: (caseId: string, body: { kind: string; legId?: string; note?: string }) =>
    api.post<FollowUpRow & { totalOnThisCase: number }>(`/cases/${caseId}/follow-up`, body),

  caseDocuments: (caseId: string) =>
    api.get<{ caseRef: string; documents: CaseDocument[] }>(`/cases/${caseId}/documents`),
  /** What happened on a case, newest first: its events and every field somebody changed. */
  caseHistory: (caseId: string) => api.get<HistoryLine[]>(`/cases/${caseId}/history`),

  caseActions: (caseId: string) => api.get<Record<string, LegAction[]>>(`/cases/${caseId}/actions`),

  chaseBoard: () => api.get<ChaseBoard>('/admin/follow-ups'),
  /** One case's row of the board, for the case page: its flags and when it was last chased. */
  chaseFor: (caseId: string) => api.get<ChaseBoard>(`/admin/follow-ups?caseId=${encodeURIComponent(caseId)}`),
  /** The board with every case still out, the ones on track as well: Ageing, folded in. */
  chaseEverything: () => api.get<ChaseBoard>('/admin/follow-ups?all=1'),

  /**
   * A URL rather than a fetch: the browser opens the paper in a tab, which is
   * what a person wants, and the identity header only matters where the API is
   * on another origin. In every deployed environment it is the same origin.
   */
  attachmentUrl: (attachmentId: string) => `${BASE}/attachments/${attachmentId}/file`,

  runJob: (name: string) => api.post<{ job: string; ranForMs: number }>(`/admin/jobs/${name}/run`),

  continuity: (seriesCode: string) =>
    api.get<{
      seriesCode: string
      periodKey: string
      issued: number
      cancelled: number
      voided: number
      startedAt: number | null
      gaps: number[]
    }>(`/numbering/continuity?seriesCode=${seriesCode}`),

  /** The Forward and Return series, and starting one where the paper stopped. */
  challanSeries: () => api.get<ChallanSeries[]>('/numbering/challan-series'),
  previewSeriesStart: (code: string, ask: { startValue: number; prefix: string; sequenceWidth: number }) =>
    api.post<SeriesStartPlan>(`/numbering/series/${code}/start/preview`, ask),
  startSeries: (
    code: string,
    body: { startValue: number; prefix: string; sequenceWidth: number; voidClashes: boolean; reason: string },
  ) => api.post<SeriesStarted>(`/numbering/series/${code}/start`, body),

  decided: (take = 100) => api.get<DecidedRow[]>(`/approvals/decided?take=${take}`),
  /** One decision this person took, to open from Decided. */
  decision: (decisionId: string) => api.get<DecidedRow>(`/approvals/decisions/${decisionId}`),

  /** More time on an overrun demo: asked by the owner or the desk, decided by whom the matrix names. */
  askForMoreTime: (legId: string, body: { askedTo: string; reason: string }) =>
    api.post<ExtensionView>(`/legs/${legId}/extensions`, body),
  extensions: () => api.get<ExtensionView[]>('/extensions'),
  extensionsDecided: (take = 100) => api.get<ExtensionView[]>(`/extensions/decided?take=${take}`),
  extension: (id: string) => api.get<ExtensionView>(`/extensions/${id}`),
  decideExtension: (id: string, decision: 'GRANT' | 'REFUSE', note?: string) =>
    api.post<ExtensionView>(`/extensions/${id}/decide`, { decision, ...(note ? { note } : {}) }),
  withdrawExtension: (id: string) => api.post<ExtensionView>(`/extensions/${id}/withdraw`, {}),

  ageing: (scope?: 'open') => api.get<AgeingReport>(`/admin/ageing${scope ? `?scope=${scope}` : ''}`),

  whereabouts: () => api.get<Whereabouts>('/admin/whereabouts'),
  journey: (caseId: string) => api.get<CaseJourney>(`/admin/whereabouts/${caseId}`),

  auditTrail: (params: { q?: string; entityType?: string; take?: number; skip?: number } = {}) => {
    const query = new URLSearchParams()
    if (params.q) query.set('q', params.q)
    if (params.entityType) query.set('entityType', params.entityType)
    query.set('take', String(params.take ?? 100))
    query.set('skip', String(params.skip ?? 0))
    return api.get<AuditPage>(`/admin/audit?${query.toString()}`)
  },

  /**
   * The mailbox: every email DIMS composed, and what became of it. There is no
   * mail transport in this environment, so this is the only place the words
   * exist to be read.
   */
  mailbox: (scope?: 'email') =>
    api.get<{
      transport: string
      /** Every message of every kind, not the page below. */
      total: number
      /** True counts per kind, so a tile cannot count its own page. */
      kinds: { kind: string; n: number }[]
      messages: {
        id: string
        kind: string
        channel: string
        to: string
        subject: string
        body: string
        /** The composed HTML, where the mail has a table: the docket. */
        html: string | null
        entityType: string | null
        entityId: string | null
        status: string
        attempts: number
        lastError: string | null
        composedAt: string
        handledAt: string | null
      }[]
    }>(`/admin/mailbox${scope ? `?scope=${scope}` : ''}`),

  /**
   * Where the days go, and who is holding each one. The headline is
   * booked-to-working: the stretch where an instrument earns nothing and a
   * customer waits.
   */
  stageTimes: () =>
    api.get<{
      measuredCases: number
      tiles: { key: string; label: string; n: number; p50: number | null; p90: number | null; worst: number | null }[]
      stages: {
        key: string
        label: string
        owner: 'REQUESTOR' | 'SALES_ADMIN' | 'APPROVER' | 'THIRD_PARTY'
        n: number
        p50: number | null
        p90: number | null
        worst: { caseRef: string; caseId: string; days: number } | null
        outOfOrder: number
      }[]
      stuck: {
        caseId: string
        caseRef: string
        instrument: string
        requestor: string
        stage: string
        stageLabel: string
        owner: 'REQUESTOR' | 'SALES_ADMIN' | 'APPROVER' | 'THIRD_PARTY'
        days: number
      }[]
    }>('/admin/stage-times'),

  /** What each instrument did with its time: working, travelling, idle. */
  utilization: () =>
    api.get<{
      fleet: number
      neverMoved: number
      fleetUtilisation: number | null
      rows: {
        assetId: string
        assetNumber: string | null
        unitNumber: number
        serialNumber: string | null
        instrument: string
        status: string
        city: string | null
        trips: number
        observedDays: number
        inUseDays: number
        onRoadDays: number
        idleDays: number
        utilisation: number | null
      }[]
    }>('/admin/utilization'),

  adminSettings: () => api.get<SettingRow[]>('/admin/settings'),
  changeSetting: (key: string, value: string) =>
    api.post<{ key: string; value: string; label: string }>('/admin/settings', { key, value }),

  importDatasets: () =>
    api.get<{ code: string; label: string; requiredColumns: string[]; columns: string[] }[]>('/imports/datasets'),
  importHistory: (take = 25) => api.get<ImportBatchRow[]>(`/imports?take=${take}`),
  importExceptions: (batchId: string) => api.get<ImportExceptionRow[]>(`/imports/${batchId}/exceptions`),
  stageImport: (sourceType: string, file: File) => {
    const form = new FormData()
    form.append('sourceType', sourceType)
    form.append('file', file)
    return api.upload<StagedImport>('/imports', form)
  },
  applyImport: (batchId: string) =>
    api.post<{ batchId: string; sourceType: string; rowsWritten: number; status: string; refused: number }>(
      `/imports/${batchId}/apply`,
    ),
  discardImport: (batchId: string) => api.post<{ batchId: string; status: string }>(`/imports/${batchId}/discard`),
}

export interface DecidedRow {
  decisionId: string
  /** The step it decided. */
  taskId: string
  /** A review passed on or sent back, or an approval given or refused. */
  level: StepLevel
  /** The round it decided, and the round the request is on now: sent again since, if they differ. */
  round: number
  currentRound: number
  requestId: string
  requestRef: string
  decision: string
  reason: string | null
  channel: string
  decidedAt: string
  decidedBy: string
  onBehalfOf: string | null
  waitedHours: number
  categoryName: string
  division: string
  requestor: string
  customer: string | null
  isOnwardLeg: boolean
  requestStatus: string
  caseRef: string | null
  caseId: string | null
  caseStatus: string | null
}

export interface AgeingRow {
  caseId: string
  caseRef: string
  status: string
  categoryName: string
  ageingBasis: string
  division: string
  requestor: string
  customer: string | null
  instrument: string
  serialNumber: string | null
  currentlyAt: string
  /** Location is a city first, everywhere. */
  currentCity: string | null
  legSequence: number | null
  legStatus: string | null
  legDirection: 'FORWARD' | 'RETURN' | null
  /** On from one customer to the next, said by the server. */
  legIsOnward: boolean
  /** Which hop, among the legs that carried something: "leg 2 of 3". */
  legHop: number | null
  legHops: number
  legCount: number
  caseClock: CaseClock
  legClock: {
    elapsedDays: number
    remainingDays: number | null
    overdue: boolean
    dueDate: string | null
    basis: string
  } | null
}

export interface AgeingReport {
  total: number
  breached: number
  nearLimit: number
  legOverdue: number
  rows: AgeingRow[]
}

export interface WhereaboutsItem {
  /** The unit this row is: a movement carrying two units is two rows. */
  assetId: string
  caseId: string
  caseRef: string
  status: string
  instrument: string
  serialNumber: string | null
  assetNumber: string | null
  unitNumber: number
  requestor: string
  customer: string | null
  categoryName: string
  place: string
  city: string | null
  stateCode: string | null
  stateName: string | null
  legSequence: number
  legCount: number
  legStatus: string
  legDirection: 'FORWARD' | 'RETURN'
  /** On from one customer to the next, said by the server. */
  legIsOnward: boolean
  /** Which hop, among the legs that carried something: "leg 2 of 3". */
  legHop: number | null
  legHops: number
  challanNumber: string | null
  /** How long it has been at this place, as distinct from the case age. */
  daysAtThisPlace: number | null
  caseClock: CaseClock
}

export interface Whereabouts {
  /** On the shelf, out of action and being packed, counted by the register's one rule. */
  warehouse: { name: string; city: string; stateCode: string; available: number; blocked: number; packing: number }
  register: RegisterCount
  /** Units at a customer and on the road, by custody: one row each. */
  outCount: number
  inTransitCount: number
  /** Out by custody with no open case to say where: counted and said, never dropped. */
  unplaced: number
  states: {
    stateCode: string
    stateName: string
    count: number
    worstRemainingDays: number
    breached: boolean
    cities: string[]
    items: WhereaboutsItem[]
  }[]
  inTransit: WhereaboutsItem[]
}

export interface CaseJourney {
  caseId: string
  caseRef: string
  status: string
  instrument: string
  serialNumber: string
  categoryName: string
  caseClock: CaseClock
  origin: string
  hops: {
    legSequence: number
    direction: 'FORWARD' | 'RETURN'
    status: string
    from: string | null
    to: string
    toCity: string | null
    toState: string | null
    challanNumber: string | null
    dispatchedAt: string | null
    deliveredAt: string | null
    grnRecordedAt: string | null
    dueDate: string | null
    isLive: boolean
  }[]
}

export interface AuditRow {
  id: string
  occurredAt: string
  actorName: string
  action: string
  entityType: string
  entityId: string
  fieldName: string | null
  oldValue: string | null
  newValue: string | null
}

export interface AuditPage {
  total: number
  shown: number
  skip: number
  entityTypes: { entityType: string; count: number }[]
  rows: AuditRow[]
}

export interface SettingRow {
  key: string
  label: string
  kind: 'boolean' | 'number' | 'text'
  value: string
  updatedAt: string | null
  updatedBy: string | null
}

export interface ImportBatchRow {
  id: string
  sourceType: string
  label: string
  fileName: string
  receivedAt: string
  appliedAt: string | null
  status: string
  uploadedBy: string
  rowCount: number
  acceptedCount: number
  rejectedCount: number
  unchangedCount: number
  exceptionCount: number
}

export interface ImportExceptionRow {
  id: string
  rowNumber: number | null
  exceptionType: string
  severity: string
  message: string
}

export interface StagedImport {
  batchId: string
  sourceType: string
  label: string
  fileName: string
  rowCount: number
  acceptedCount: number
  /** Of those, the rows that add something DIMS has not got. */
  newCount: number
  rejectedCount: number
  unchangedCount: number
  preview: {
    rowNumber: number
    key: string
    outcome: 'NEW' | 'CHANGED' | 'UNCHANGED' | 'REJECTED'
    message: string | null
    changes: { field: string; from: string | null; to: string | null }[]
  }[]
}
