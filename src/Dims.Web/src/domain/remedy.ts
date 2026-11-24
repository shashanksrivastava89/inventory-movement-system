/**
 * What to do about it.
 *
 * The API writes its refusals for the person who pressed the button — "It is
 * still installed at the customer. Record the de-installation and the return
 * challan will draw itself." That sentence is right, and on its own it is the
 * end of the road: the reader has to go and find the de-installation
 * themselves, on the page they are already standing on.
 *
 * So the rule is that no error is shown without the way out of it. This is the
 * one place a refusal becomes one, and `ui/Text.tsx` renders it, so a screen
 * gets the button by handing over the error rather than its message.
 *
 * A remedy is one of three things:
 *   trigger  — an act the screen already has a handler for, named the way the
 *              transition table names it, so the button in the red message
 *              runs the same code as the button above it.
 *   href     — somewhere else, when the answer is not on this page.
 *   REFRESH / RETRY — the two that need no screen knowledge at all, and are
 *              therefore answered by the component itself.
 *
 * Nothing here rewords the server. The sentence stays; the button is added.
 * And nothing here matches on the sentence — the words are the server's to
 * improve, and a screen reading them would break quietly the day somebody did.
 */

import { remedyVerbFor } from './journey/words'

export interface Remedy {
  readonly label: string
  /** An act the screen can run, named the way the transition table names it. */
  readonly trigger?: string | undefined
  /** Somewhere to go instead. */
  readonly href?: string | undefined
}

export interface RemedyContext {
  readonly casePath?: string | undefined
  readonly movePath?: string | undefined
  readonly homePath?: string | undefined
  readonly settingsPath?: string | undefined
  readonly masterDataPath?: string | undefined
  /**
   * Whoever is holding the instrument. A step that is theirs says so on the
   * button -- "Mark the demo finished for Arjun Pike" -- because Sales
   * Admin may take it on their behalf and it is recorded as exactly that act.
   */
  readonly holder?: string | undefined
}

/** What the state machine hands back when it refuses on position. */
interface RefusedStep {
  readonly trigger?: string | undefined
  readonly actor?: string | undefined
}

/**
 * A network failure is the one error with no server sentence behind it and
 * exactly one sensible answer, so it is answered here rather than per screen.
 */
export function isOffline(error: Pick<Refusal, 'status' | 'message'> | null | undefined): boolean {
  if (!error) return false
  if (error.status === 0) return true
  const said = (error.message ?? '').toLowerCase()
  return said.includes('failed to fetch') || said.includes('networkerror') || said.includes('load failed')
}

/** The desk's own walls: each is a step that has not happened yet. */
const STEP: Readonly<Record<string, Remedy>> = {
  NOT_DELIVERED: { label: 'Confirm it arrived', trigger: 'CONFIRM_DELIVERY' },
  NOT_DEINSTALLED: { label: 'Record the de-installation', trigger: 'RECORD_DEINSTALLATION' },
  NOT_BOOKED: { label: 'Record the booking', trigger: 'RECORD_CARRIER_TOKEN' },
  NOT_RECEIVED: { label: 'Record the GRN', trigger: 'RECORD_GRN' },
  // Both of these say the same thing: there is no challan yet to hang it on.
  NO_CHALLAN_YET: { label: 'Draw the challan', trigger: 'GENERATE_RETURN_CHALLAN' },
  DOCKET_NOT_READY: { label: 'Draw the challan', trigger: 'GENERATE_RETURN_CHALLAN' },
  RETURN_DOCUMENTS_MISSING: { label: 'Attach the papers', trigger: 'ATTACH' },
  CLOSURE_EVIDENCE_INCOMPLETE: { label: 'Attach the papers', trigger: 'ATTACH' },
  HSN_MISSING: { label: 'Fill in the HSN', trigger: 'RATES' },
  FINANCE_NOT_NOTIFIED: { label: 'Confirm Finance has been told', trigger: 'FINANCE_TOLD' },
}

/** A unit that went elsewhere, or was never picked. The answer is a unit. */
const UNIT: Readonly<Record<string, Remedy>> = {
  ASSET_NOT_AVAILABLE: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  ASSET_RESERVED: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  ASSET_BLOCKED: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  ASSET_IN_USE: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  PENDING_RETURN_TOO_FAR: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  LINE_STRUCK: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  EVERY_LINE_STRUCK: { label: 'Pick different units', trigger: 'PICK_UNIT' },
  SAME_UNIT_TWICE: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  SLOT_WRONG_PRODUCT: { label: 'Pick a different unit', trigger: 'PICK_UNIT' },
  NO_UNIT: { label: 'Pick a unit', trigger: 'PICK_UNIT' },
  NO_UNIT_ON_LINE: { label: 'Pick a unit', trigger: 'PICK_UNIT' },
  ASSET_RESERVED_CANNOT_BLOCK: { label: 'Release the hold first', trigger: 'PICK_UNIT' },
}

/** A file the store would not take. The answer is another file, not a retry. */
const FILE: Readonly<Record<string, Remedy>> = {
  FILE_TYPE_REFUSED: { label: 'Choose another file', trigger: 'ATTACH' },
  EMPTY_FILE: { label: 'Choose another file', trigger: 'ATTACH' },
  UNREADABLE: { label: 'Choose another file', trigger: 'ATTACH' },
  COLUMNS_MISSING: { label: 'Choose another file', trigger: 'ATTACH' },
  ROW_KEY_MISSING: { label: 'Choose another file', trigger: 'ATTACH' },
  NO_FILE: { label: 'Choose a file', trigger: 'ATTACH' },
}

/** The request's own lifecycle: the act exists, under another name. */
const LIFECYCLE: Readonly<Record<string, Remedy>> = {
  NOT_A_DRAFT: { label: 'Withdraw it instead', trigger: 'WITHDRAW' },
  NOT_CANCELLABLE_HERE: { label: 'Withdraw the request', trigger: 'WITHDRAW' },
  NOT_WITHDRAWABLE: { label: 'Ask for a cancellation', trigger: 'ASK_CANCEL' },
  ONWARD_IS_ADMIN_ONLY: { label: 'Mark the demo finished', trigger: 'RELEASE_FOR_MOVE' },
  RETURN_IS_NOT_A_BOOKING: { label: 'Send it home instead', trigger: 'REQUEST_RETURN' },
  UNITS_FROM_DIFFERENT_CASES: { label: 'Raise one per case', trigger: 'PICK_UNIT' },
  NO_LINES: { label: 'Add an instrument', trigger: 'ADD_LINE' },
  NO_SHIP_TO: { label: 'Add the address', trigger: 'SHIP_TO' },
  STATE_NOT_RECOGNISED: { label: 'Pick the state', trigger: 'PICK_STATE' },
  NOT_A_FLAG: { label: 'Change it', trigger: 'FIX_FIELD' },
  NOT_A_NUMBER: { label: 'Change it', trigger: 'FIX_FIELD' },
  REQUIRED: { label: 'Fill it in', trigger: 'FIX_FIELD' },
  BAD_DATE: { label: 'Change the date', trigger: 'FIX_DATE' },
  BAD_WINDOW: { label: 'Change the dates', trigger: 'FIX_DATE' },
  FUTURE_DATE: { label: 'Change the date', trigger: 'FIX_DATE' },
  DATE_BEFORE_PREDECESSOR: { label: 'Change the date', trigger: 'FIX_DATE' },
  PAPER_NOT_ON_THIS_CASE: { label: 'Choose the papers again', trigger: 'DOCKET' },
  DOCKET_ALREADY_SENT: { label: 'Attach a corrected copy', trigger: 'ATTACH' },
}

/**
 * The screen is out of date: somebody else moved it on, or this tab has been
 * open a while. Nothing is wrong with what was pressed, so the answer is to go
 * and look again — and that needs no screen knowledge, so it is answered by
 * whatever is showing the message.
 */
const STALE = new Set([
  'ALREADY_APPLIED',
  'ALREADY_ASKED',
  'ALREADY_CLOSED',
  'ALREADY_DISPATCHED',
  'ALREADY_GENERATED',
  'ALREADY_SUBMITTED',
  'ASSET_NOT_BLOCKED',
  'CASE_NOT_OPEN',
  'HOLD_NOT_PROMOTABLE',
  'LOCKED',
  'NOTHING_TO_APPLY',
  'NOT_APPROVED',
  'NUMBER_ALREADY_CANCELLED',
  'TASK_STALE',
  'WRONG_STATE',
])

/** Nobody at the desk can fix these; they are somebody's configuration. */
const CONFIG = new Set(['NO_ORIGIN_WAREHOUSE', 'NUMBERING_SERIES_INACTIVE', 'NUMBERING_SERIES_MISSING', 'UNKNOWN_SETTING'])

const BY_CODE: Readonly<Record<string, Remedy>> = { ...STEP, ...UNIT, ...FILE, ...LIFECYCLE }

/** Everything a refusal carries that is worth reading. */
export interface Refusal {
  readonly status?: number | undefined
  readonly code?: string | undefined
  readonly message?: string | undefined
  readonly detail?: Record<string, unknown> | undefined
}

export function remedyFor(error: Refusal | null | undefined, context: RemedyContext = {}): Remedy | null {
  if (!error) return null
  if (isOffline(error)) return { label: 'Try again', trigger: 'RETRY' }
  if (error.status === 401) {
    return context.homePath ? { label: 'Sign in again', href: context.homePath } : { label: 'Try again', trigger: 'RETRY' }
  }
  if (error.status && error.status >= 500) return { label: 'Try again', trigger: 'RETRY' }

  const code = error.code ?? ''

  /*
   * The transition table has already worked out what has to happen first, so
   * there is nothing to look up: it is handed over with the refusal and this
   * only has to name the button. Anything it could not answer gets no button
   * at all -- inventing one is how a refusal became a chain of them.
   */
  if (code === 'TRANSITION_REFUSED') {
    const step = error.detail?.['step'] as RefusedStep | null | undefined
    const verb = remedyVerbFor(step?.trigger)
    if (!verb || !step?.trigger) return null
    return {
      label: step.actor === 'HOLDER' && context.holder ? `${verb} for ${context.holder}` : verb,
      trigger: step.trigger,
    }
  }

  const known = BY_CODE[code]
  if (known) return known
  if (STALE.has(code)) return { label: 'Refresh', trigger: 'REFRESH' }
  if (code === 'TOKEN_EXPIRED' || code === 'TOKEN_USED') {
    return context.homePath ? { label: 'Open DIMS', href: context.homePath } : null
  }
  if (CONFIG.has(code)) {
    return context.settingsPath ? { label: 'Open Settings', href: context.settingsPath } : null
  }

  // Unmapped. A conflict almost always means this screen is behind, and where
  // it is not, looking again costs one click and tells the truth either way.
  if (error.status === 409) return { label: 'Refresh', trigger: 'REFRESH' }
  if (context.movePath) return { label: 'Open the movement', href: context.movePath }
  if (context.casePath) return { label: 'Open the case', href: context.casePath }
  return null
}

/** True when the component showing the error can answer it without the screen. */
export function isUniversal(remedy: Remedy | null): boolean {
  return remedy?.trigger === 'REFRESH' || remedy?.trigger === 'RETRY'
}
