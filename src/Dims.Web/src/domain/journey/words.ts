/**
 * What each act is called, in the two places a screen names one.
 *
 * There were two tables and they disagreed. The page's button said "Demo
 * finished"; the button inside a refusal said "Mark the demo finished". Both
 * are right for where they stand — a button under a heading has the context,
 * a button inside a red sentence has to read as an instruction — but the two
 * tables were not aware of each other, so the difference was an accident
 * rather than a decision, and three triggers appeared in one and not the
 * other. A refusal naming one of those three offered no button at all: the
 * reader was told what had to happen and left to find it themselves, which is
 * the exact failure `remedy.ts` exists to prevent.
 *
 * One entry per trigger. `verb` is the button; `remedy` is the button in a
 * sentence and falls back to `verb` where the two are the same word.
 */

/** The trigger names come from the API's transition table, verbatim. */
export interface ActionWords {
  /** The button, where the page around it already says what this is about. */
  readonly verb: string
  /** The same act inside a refusal, where it has to read as an instruction. */
  readonly remedy?: string
}

export const ACTION_WORDS: Readonly<Record<string, ActionWords>> = {
  // ---- the booking, before there is a movement ----
  SUBMIT: { verb: 'Send the request' },
  SUBMIT_FOR_REVIEW: { verb: 'Send the request' },
  PASS_REVIEW: { verb: 'Pass it on', remedy: 'Open the review' },
  VALIDATE_AND_RESERVE: { verb: 'Review it', remedy: 'Open the review' },
  ROUTE_FOR_APPROVAL: { verb: 'Send it for approval', remedy: 'Open the review' },
  APPROVE: { verb: 'Approve it', remedy: 'Open the approval' },
  AUTO_APPROVE: { verb: 'Approve it', remedy: 'Open the approval' },

  // ---- the desk ----
  // The booking is what the carrier answers; asking for it is "Send the pickup request".
  RECORD_CARRIER_TOKEN: { verb: 'Record the booking' },
  CONFIRM_DISPATCH: { verb: 'Record the dispatch' },
  RECORD_RETURN_DISPATCH: { verb: 'Record the dispatch' },
  GENERATE_RETURN_CHALLAN: { verb: 'Draw the return challan' },
  RECORD_GRN: { verb: 'Record the GRN' },

  // ---- the person holding it ----
  CONFIRM_DELIVERY: { verb: 'Confirm it arrived' },
  RECORD_INSTALLATION: { verb: 'Record the installation' },
  ENTER_USE: { verb: 'Start the demo' },
  LOG_SERVICE_CALL: { verb: 'Log the installation call' },
  LOG_DEINSTALL_CALL: { verb: 'Book the engineer to take it out' },
  ADD_CASE_NUMBER: { verb: 'Add the case log number' },
  RECORD_DEINSTALLATION: { verb: 'Record the de-installation' },
  /**
   * "Demo finished" under a heading that already says whose demo; "Mark the
   * demo finished" inside "It is still with the customer — …", where the
   * sentence needs a verb to hang on.
   */
  RELEASE_FOR_MOVE: { verb: 'Demo finished', remedy: 'Mark the demo finished' },
  REQUEST_RETURN: { verb: 'Send it home' },
  RAISE_ONWARD_LEG: { verb: 'Send it to another customer' },

  CANCEL: { verb: 'Cancel this movement' },
}

/**
 * The words for a button on the page.
 *
 * A trigger with no entry keeps the server's own label, which is always
 * present and always says something — better a server word on a button than a
 * button that says nothing at all.
 */
export function verbFor(action: { readonly trigger: string; readonly label: string }): string {
  return ACTION_WORDS[action.trigger]?.verb ?? action.label
}

/**
 * The words for the button inside a refusal, or null when this is not an act
 * a person can be pointed at.
 *
 * Null rather than a guess: a refusal that offers a button leading nowhere is
 * worse than one that offers none, because the reader presses it.
 */
export function remedyVerbFor(trigger: string | null | undefined): string | null {
  if (!trigger) return null
  const words = ACTION_WORDS[trigger]
  if (!words) return null
  return words.remedy ?? words.verb
}

/**
 * Why a stay action is worth doing, for the person being asked.
 *
 * A requestor has no idea what Case Log India is or why DIMS wants them to
 * ring it, and the button said only "Log the installation call" — a piece of
 * internal process presented as a personal task. A stay action is never the
 * next step, so it has to justify itself in one line or it is noise.
 */
export const STAY_WHY: Readonly<Record<string, string>> = {
  LOG_SERVICE_CALL: 'Service books an engineer from a queue — the earlier this goes in, the sooner they come.',
  LOG_DEINSTALL_CALL: 'The same queue takes it out again, and the return waits on that engineer.',
  ADD_CASE_NUMBER: 'The engineer’s visit is booked under it, and it is what Service asks for.',
  RECORD_DEINSTALLATION: 'The return challan cannot be drawn until the instrument is physically out of the rack.',
}

/** What a reminder is called, by the thing it is chasing. */
export const CHASE_VERBS: Readonly<Record<string, string>> = {
  RETURN_PICKUP: 'Chase the pickup',
  DOCUMENTS: 'Chase the papers',
  DELIVERY_CONFIRMATION: 'Ask if it arrived',
  DEMO_STATUS: 'Ask if the demo is finished',
  STATUTORY_LIMIT: 'Warn about the 180 days',
  GENERAL: 'Send a reminder',
}

export function chaseVerb(kind: string): string {
  return CHASE_VERBS[kind] ?? CHASE_VERBS['GENERAL'] ?? 'Send a reminder'
}
