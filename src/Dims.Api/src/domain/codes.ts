/**
 * Every refusal DIMS has a name for.
 *
 * Seventy-nine codes were typed out as bare strings at ninety-nine sites, with
 * no table anywhere. Three things follow from that and all three have bitten
 * somebody's afternoon: a typo compiles and produces a code no client can
 * match on; the same situation gets two names in two files; and the HTTP
 * status is whatever the constructor happened to default to, which is why
 * `NOT_FOUND` answered **409 Conflict**.
 *
 * So the codes are a type. `new DomainError('ALREADY_SUBMITED', ...)` does not
 * compile, and the status a refusal carries is stated once, here, beside the
 * name — not at the throw site, where it would be one more thing to get right
 * ninety-nine times.
 *
 * Conflict is the default because most refusals are one: the rule and the
 * request disagree about the state of the world, and the caller can act on
 * that. The exceptions are listed with a reason.
 *
 * The message is deliberately *not* here. It is written where the refusal
 * happens, for the person who pressed the button, with the facts of that
 * moment in it — which is the one thing a table cannot do.
 */

import { HttpStatus } from '@nestjs/common'

export const DOMAIN_CODES = {
  /** A request that names its address twice — inline and by id. A malformed body. */
  ADDRESS_TWICE: HttpStatus.BAD_REQUEST,
  ALREADY_APPLIED: HttpStatus.CONFLICT,
  ALREADY_ASKED: HttpStatus.CONFLICT,
  ALREADY_CLOSED: HttpStatus.CONFLICT,
  ALREADY_DISPATCHED: HttpStatus.CONFLICT,
  /** A logistics provider under that name is already on the list. */
  ALREADY_EXISTS: HttpStatus.CONFLICT,
  ALREADY_GENERATED: HttpStatus.CONFLICT,
  /** A paper recorded as sent from Outlook when it has already gone. */
  ALREADY_SENT: HttpStatus.CONFLICT,
  ALREADY_SUBMITTED: HttpStatus.CONFLICT,
  ASSET_BLOCKED: HttpStatus.CONFLICT,
  ASSET_IN_USE: HttpStatus.CONFLICT,
  ASSET_NOT_AVAILABLE: HttpStatus.CONFLICT,
  ASSET_NOT_BLOCKED: HttpStatus.CONFLICT,
  ASSET_RESERVED: HttpStatus.CONFLICT,
  ASSET_RESERVED_CANNOT_BLOCK: HttpStatus.CONFLICT,
  ASSET_UNKNOWN: HttpStatus.CONFLICT,
  BAD_DATE: HttpStatus.BAD_REQUEST,
  BAD_WINDOW: HttpStatus.CONFLICT,
  /** A rollback refused: `domain/rollback.ts` says why, every time. */
  CANNOT_ROLL_BACK: HttpStatus.CONFLICT,
  /** Taking your own access to User Management away is somebody else's call. */
  CANNOT_LOCK_YOURSELF_OUT: HttpStatus.CONFLICT,
  /** A purpose Case Log India is not asked about: only A, C, G and H need a case log. */
  CASE_LOG_NOT_NEEDED: HttpStatus.CONFLICT,
  /** The installation call, asked for before the instrument is on its way, or on the way home. */
  CASE_LOG_NOT_YET: HttpStatus.CONFLICT,
  CASE_NOT_OPEN: HttpStatus.CONFLICT,
  /** A catalogue number is one product: a new one, or a respelling, may not reuse another's. */
  CATALOGUE_TAKEN: HttpStatus.CONFLICT,
  CHALLAN_BLOCKED: HttpStatus.CONFLICT,
  CLOSURE_EVIDENCE_INCOMPLETE: HttpStatus.CONFLICT,
  COLUMNS_MISSING: HttpStatus.BAD_REQUEST,
  DATE_BEFORE_PREDECESSOR: HttpStatus.CONFLICT,
  /** Graph is not wired in this deployment, so a group's members are the ones kept here. */
  DIRECTORY_NOT_CONNECTED: HttpStatus.CONFLICT,
  DEMO_WINDOW_INVALID: HttpStatus.CONFLICT,
  DOCKET_ALREADY_SENT: HttpStatus.CONFLICT,
  DOCKET_INCOMPLETE: HttpStatus.CONFLICT,
  DOCKET_NOT_READY: HttpStatus.CONFLICT,
  /** Two units under one serial is the fault the edit screen exists to fix. */
  DUPLICATE_SERIAL: HttpStatus.CONFLICT,
  EMPTY_FILE: HttpStatus.BAD_REQUEST,
  /** A dataset narrower than the import screen, such as the approval matrix. */
  IMPORT_NOT_ALLOWED: HttpStatus.FORBIDDEN,
  /** A name or address the directory holds is corrected in the directory. */
  ENTRA_OWNS_THIS: HttpStatus.CONFLICT,
  EVERY_LINE_STRUCK: HttpStatus.CONFLICT,
  /** Not a twelve-digit e-way bill number. */
  EWAY_BILL_INVALID: HttpStatus.BAD_REQUEST,
  /** A date an extension may not run to: past, not later than now, or past the auto-return. */
  EXTENSION_DATE_REFUSED: HttpStatus.CONFLICT,
  /** A demo that cannot be extended now — not overrun yet, ended, or one already waiting. */
  EXTENSION_NOT_OPEN: HttpStatus.CONFLICT,
  /** An extension already granted, refused or withdrawn. */
  EXTENSION_NOT_WAITING: HttpStatus.CONFLICT,
  FILE_TYPE_REFUSED: HttpStatus.BAD_REQUEST,
  FINANCE_NOT_NOTIFIED: HttpStatus.CONFLICT,
  FUTURE_DATE: HttpStatus.BAD_REQUEST,
  /** A group mailbox was handed in as the person signing in. Its members sign in as themselves. */
  GROUP_CANNOT_SIGN_IN: HttpStatus.FORBIDDEN,
  /** Unmarking a group that still has members would take away what it gave them, unannounced. */
  GROUP_HAS_MEMBERS: HttpStatus.CONFLICT,
  /** A group's members are people. */
  GROUP_IN_GROUP: HttpStatus.CONFLICT,
  HOLD_NOT_PROMOTABLE: HttpStatus.CONFLICT,
  HSN_MISSING: HttpStatus.CONFLICT,
  LEG_NOT_ON_CASE: HttpStatus.CONFLICT,
  LINE_STRUCK: HttpStatus.CONFLICT,
  LOCKED: HttpStatus.CONFLICT,
  NOTHING_TO_APPLY: HttpStatus.CONFLICT,
  /** One person, one decision per round of a request's approval. */
  NOT_TWICE: HttpStatus.CONFLICT,
  /** A requester the approval matrix does not name, under the matrix. */
  NOT_ON_MATRIX: HttpStatus.CONFLICT,
  /** A movement past the desk -- or not yet at it -- asked to record a desk step. */
  NOT_ON_THE_DESK: HttpStatus.CONFLICT,
  NOT_APPROVED: HttpStatus.CONFLICT,
  NOT_A_ACME_ADDRESS: HttpStatus.BAD_REQUEST,
  NOT_A_DRAFT: HttpStatus.CONFLICT,
  NOT_A_FLAG: HttpStatus.BAD_REQUEST,
  /** Members were asked of an account that is a person. */
  NOT_A_GROUP: HttpStatus.CONFLICT,
  NOT_A_NUMBER: HttpStatus.BAD_REQUEST,
  NOT_BOOKED: HttpStatus.CONFLICT,
  NOT_CANCELLABLE_HERE: HttpStatus.CONFLICT,
  NOT_DEINSTALLED: HttpStatus.CONFLICT,
  NOT_DELIVERED: HttpStatus.CONFLICT,
  /** Signed in, and not allowed this. */
  NOT_ENTITLED: HttpStatus.FORBIDDEN,
  /** Nothing at that id, or nothing this reader may see. */
  NOT_FOUND: HttpStatus.NOT_FOUND,
  NOT_RECEIVED: HttpStatus.CONFLICT,
  NOT_WITHDRAWABLE: HttpStatus.CONFLICT,
  NOT_YOUR_CASE: HttpStatus.FORBIDDEN,
  NOT_YOUR_REQUEST: HttpStatus.FORBIDDEN,
  NO_CHALLAN_YET: HttpStatus.CONFLICT,
  /** The request did not carry one. */
  NO_FILE: HttpStatus.BAD_REQUEST,
  NO_LINES: HttpStatus.CONFLICT,
  NO_ORIGIN_WAREHOUSE: HttpStatus.CONFLICT,
  NO_PRODUCT_ON_CASE: HttpStatus.CONFLICT,
  NO_SHIP_TO: HttpStatus.CONFLICT,
  NO_UNIT: HttpStatus.CONFLICT,
  NO_UNIT_ON_LINE: HttpStatus.CONFLICT,
  NUMBERING_SERIES_INACTIVE: HttpStatus.CONFLICT,
  NUMBERING_SERIES_MISSING: HttpStatus.CONFLICT,
  NUMBER_ALREADY_CANCELLED: HttpStatus.CONFLICT,
  NUMBER_NOT_ALLOCATED: HttpStatus.CONFLICT,
  ONE_PICKUP_LOCATION: HttpStatus.CONFLICT,
  ONWARD_IS_ADMIN_ONLY: HttpStatus.CONFLICT,
  ON_BEHALF_IS_ADMIN_ONLY: HttpStatus.CONFLICT,
  PAPER_NOT_ON_THIS_CASE: HttpStatus.CONFLICT,
  PENDING_RETURN_TOO_FAR: HttpStatus.CONFLICT,
  REQUESTOR_EMAIL_MISSING: HttpStatus.CONFLICT,
  REQUIRED: HttpStatus.BAD_REQUEST,
  RETURN_DOCUMENTS_MISSING: HttpStatus.CONFLICT,
  RETURN_IS_NOT_A_BOOKING: HttpStatus.CONFLICT,
  ROW_KEY_MISSING: HttpStatus.BAD_REQUEST,
  SAME_UNIT_TWICE: HttpStatus.CONFLICT,
  /** A series start whose number, width or prefix a challan cannot carry. */
  SERIES_START_INVALID: HttpStatus.BAD_REQUEST,
  /** A series start below numbers DIMS already issued this year, asked without voiding them. */
  SERIES_START_CLASHES: HttpStatus.CONFLICT,
  SLOT_WRONG_PRODUCT: HttpStatus.CONFLICT,
  STATE_NOT_RECOGNISED: HttpStatus.BAD_REQUEST,
  TASK_STALE: HttpStatus.CONFLICT,
  /** An emailed link whose person has since lost access, or left the step. */
  LINK_NOT_LIVE: HttpStatus.GONE,
  /** A matrix row that names nobody at a level, or only people who have left. */
  MATRIX_INCOMPLETE: HttpStatus.CONFLICT,
  /** An emailed approval link that is past its date or already used. */
  TOKEN_EXPIRED: HttpStatus.GONE,
  TOKEN_USED: HttpStatus.GONE,
  /** A guard on a state transition said no. */
  TRANSITION_REFUSED: HttpStatus.UNPROCESSABLE_ENTITY,
  /** A unit asked for from the field without the others its movement carries. */
  TRAVELS_WITH_OTHERS: HttpStatus.CONFLICT,
  UNITS_FROM_DIFFERENT_CASES: HttpStatus.CONFLICT,
  /** A unit that has been on a booking keeps its record: it is retired, not deleted. */
  UNIT_HAS_HISTORY: HttpStatus.CONFLICT,
  /** A retired unit is no longer corrected, and cannot be retired twice. */
  UNIT_RETIRED: HttpStatus.CONFLICT,
  /** Discarding or applying an import that is no longer waiting for a decision. */
  IMPORT_NOT_STAGED: HttpStatus.CONFLICT,
  UNKNOWN_SETTING: HttpStatus.BAD_REQUEST,
  UNREADABLE: HttpStatus.BAD_REQUEST,
  /** Voiding challan numbers DIMS has issued is IT's alone. */
  VOIDING_IS_IT: HttpStatus.FORBIDDEN,
  WRONG_STATE: HttpStatus.CONFLICT,
} as const

export type DomainCode = keyof typeof DOMAIN_CODES

/** What a refusal answers with, unless the thrower says otherwise. */
export function statusFor(code: DomainCode): HttpStatus {
  return DOMAIN_CODES[code]
}
