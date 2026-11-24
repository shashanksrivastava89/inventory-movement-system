/**
 * The approval matrix's chain, in words: what each step is called, what
 * state it is in, and what a request is waiting on now.
 *
 * Pure, and the only place the screens learn these words, so the card, the
 * queue and the decided list say the same thing about the same step.
 */

import type { ChainStepRow, CorrectionRow, DecidedRow, RoutePreview, StepLevel, StepNow } from '../api/client'
import type { Tone } from '../ui/Row'

/** What each level is, as the people doing it would say. */
const LEVEL_WORDS: Readonly<Record<StepLevel, string>> = {
  REVIEW: 'FAS cross-check',
  DESK: 'Sales Admin',
  APPROVE: 'Approval',
}

export function levelWord(level: StepLevel): string {
  return LEVEL_WORDS[level] ?? level
}

/** A step's state as a tone and a word: green settled, yellow needs a person, red blocked, grey inert. */
export function stepState(step: Pick<ChainStepRow, 'status' | 'level'>): { tone: Tone; word: string } {
  switch (step.status) {
    case 'PASSED':
      return { tone: 'green', word: step.level === 'REVIEW' ? 'Passed on' : 'Checked' }
    case 'APPROVED':
      return { tone: 'green', word: 'Approved' }
    case 'PENDING':
      return { tone: 'yellow', word: 'Waiting' }
    case 'WAITING':
      return { tone: 'grey', word: 'Next' }
    case 'SKIPPED':
      return { tone: 'grey', word: 'Skipped' }
    case 'SENT_BACK':
      return { tone: 'yellow', word: 'Sent back' }
    case 'REJECTED':
      return { tone: 'red', word: 'Declined' }
    default:
      return { tone: 'grey', word: 'Not needed' }
  }
}

export interface ChainLine {
  readonly key: string
  readonly level: string
  readonly who: string
  readonly tone: Tone
  readonly word: string
  /** Why it was skipped, or what the person who decided it said. */
  readonly note: string | null
}

/** The chain, as the card draws it. */
export function chainLines(chain: readonly ChainStepRow[]): ChainLine[] {
  return chain.map((step) => {
    const state = stepState(step)
    const said = step.decision?.reason?.trim()
    return {
      key: step.taskId,
      level: levelWord(step.level),
      who: step.decision && step.status !== 'CANCELLED' ? step.decision.by : (step.names ?? 'Nobody named'),
      tone: state.tone,
      word: state.word,
      note: step.skipReason ?? (said ? `“${said}”` : null),
    }
  })
}

/**
 * What a request is waiting on, in one line: "With Beauden Ganga Kerlin for
 * the FAS cross-check". Null when it is waiting on nobody.
 */
export function waitingOn(step: StepNow | null): string | null {
  if (!step || step.status !== 'PENDING') return null
  const who = step.names ?? (step.level === 'DESK' ? 'Sales Admin' : 'the approver')
  if (step.level === 'REVIEW') return `With ${who} for the FAS cross-check`
  if (step.level === 'DESK') return `With ${who} for the desk check`
  return `With ${who} for approval`
}

/** A correction as a line: "Remarks: was “x”, now “y”". */
export function correctionLine(correction: CorrectionRow): string {
  const shown = (value: unknown) => {
    if (value === null || value === undefined || value === '') return 'nothing'
    const text = String(value)
    // A date comes back as an ISO string; the day is what anybody reads.
    return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 10) : `“${text}”`
  }
  return `${fieldWord(correction.field)}: was ${shown(correction.from)}, now ${shown(correction.to)}`
}

const FIELD_WORDS: Readonly<Record<string, string>> = {
  remarks: 'Remarks',
  endUserLocation: 'Where it will be used',
  demoDate: 'Demo date',
  expectedReturnDate: 'Expected back',
  requiredByDate: 'Needed by',
  lines: 'Instruments',
  tenderNumber: 'Tender number',
  venue: 'Venue',
  demonstrationAt: 'Demonstration',
  pickupContactName: 'Pickup contact',
  pickupContactPhone: 'Pickup phone',
}

export function fieldWord(field: string): string {
  return FIELD_WORDS[field] ?? field
}

// ---- decisions ---------------------------------------------------------------

/** A decision as a word, whichever step it was taken on. */
export function decisionWord(row: Pick<DecidedRow, 'decision'>): { tone: Tone; word: string } {
  switch (row.decision) {
    case 'APPROVE':
      return { tone: 'green', word: 'Approved' }
    case 'PASS':
      return { tone: 'green', word: 'Passed on' }
    case 'SEND_BACK':
      return { tone: 'yellow', word: 'Sent back' }
    default:
      return { tone: 'red', word: 'Declined' }
  }
}

/** A yes, of either kind: an approval, or a cross-check passed on. */
export function isYes(row: Pick<DecidedRow, 'decision'>): boolean {
  return row.decision === 'APPROVE' || row.decision === 'PASS'
}

// ---- the route, before anybody presses Send ------------------------------------

export interface RouteChip {
  readonly key: string
  readonly tone: Tone
  readonly text: string
}

/**
 * Who a request will reach, as the chips under the purpose: the reviewer and
 * the manager by name, and a skipped cross-check said as one. The server's
 * answer, drawn; the browser keeps no copy of the rules.
 */
export function routeChips(preview: RoutePreview | null | undefined): RouteChip[] {
  if (!preview || preview.refused) return []
  return (preview.steps ?? []).flatMap((step): RouteChip[] => {
    if (step.level === 'REVIEW') {
      return [
        step.skipped
          ? { key: 'review', tone: 'grey', text: 'No cross-check needed' }
          : { key: 'review', tone: 'blue', text: `${step.names ?? 'The FAS reviewer'} cross-checks` },
      ]
    }
    if (step.level === 'DESK') {
      return step.skipIfUnchanged ? [{ key: 'desk', tone: 'grey', text: 'Your desk check is skipped if nothing changes' }] : []
    }
    return [{ key: 'approve', tone: 'blue', text: `${step.names ?? 'The approver'} approves` }]
  })
}
