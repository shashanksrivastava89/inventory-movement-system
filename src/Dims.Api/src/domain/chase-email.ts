/**
 * The chase, as the email it actually is.
 *
 * A follow-up was recorded as a kind and a note, and the person pressing the
 * button never saw the words that would go out under their name. Now the words
 * are composed here — pure, facts in, subject and body out (C-1) — shown to
 * the sender before anything is recorded, and carried in the outbox payload so
 * the transport sends exactly what was approved.
 *
 * The situational sentence is the useful part. "Please return the instrument"
 * teaches people to ignore reminders; "day 201 of 180" does not.
 */

export interface ChaseFacts {
  readonly kind: string
  readonly caseRef: string
  readonly challanNumber: string | null
  readonly instrument: string
  readonly serialNumber: string | null
  /** Where the instrument stands, in the reader's words ("at AIIMS Delhi"). */
  readonly wherePhrase: string
  readonly requestorName: string
  readonly requestorEmail: string
  /** The statutory clock. Null when the case has not been dispatched. */
  readonly elapsedDays: number | null
  readonly limitDays: number
  readonly breached: boolean
  /** What the sender typed, if anything. Quoted verbatim. */
  readonly note?: string | null | undefined
  readonly senderName: string
}

export interface ChaseEmail {
  readonly to: string
  readonly subject: string
  readonly body: string
}

/** The subject leads with the number everybody quotes. */
function subjectFor(facts: ChaseFacts): string {
  const ref = facts.challanNumber ?? facts.caseRef
  switch (facts.kind) {
    case 'STATUTORY_LIMIT':
      return facts.breached
        ? `${ref} — past the 180-day limit, return needed now`
        : `${ref} — approaching the 180-day limit`
    case 'DEMO_STATUS':
      return `${ref} — is the demo finished?`
    case 'RETURN_PICKUP':
      return `${ref} — return pickup needs arranging`
    case 'DELIVERY_CONFIRMATION':
      return `${ref} — did the instrument arrive?`
    case 'DOCUMENTS':
      return `${ref} — papers needed to move this on`
    default:
      return `${ref} — a reminder about your demo instrument`
  }
}

function situation(facts: ChaseFacts): string {
  const clock =
    facts.elapsedDays === null
      ? null
      : facts.breached
        ? `The case is on day ${facts.elapsedDays}, past the ${facts.limitDays}-day GST limit — it has to come back to Chennai now.`
        : `The case is on day ${facts.elapsedDays} of ${facts.limitDays}.`

  switch (facts.kind) {
    case 'STATUTORY_LIMIT':
      return clock ?? `This case runs against a ${facts.limitDays}-day statutory limit.`
    case 'DEMO_STATUS':
      return `Could you confirm whether the demo is finished? ${clock ?? ''}`.trim()
    case 'RETURN_PICKUP':
      return `The return is raised and waiting on a pickup. ${clock ?? ''}`.trim()
    case 'DELIVERY_CONFIRMATION':
      return 'The courier has had it for a while and no delivery has been confirmed. Could you check it arrived?'
    case 'DOCUMENTS':
      return 'Papers this movement needs are still missing, and nothing can move on until they are on file.'
    default:
      return clock ?? 'A reminder about this demo instrument.'
  }
}

export function composeChaseEmail(facts: ChaseFacts): ChaseEmail {
  const serial = facts.serialNumber ? ` (${facts.serialNumber})` : ''
  const lines = [
    `Hello ${facts.requestorName},`,
    '',
    `About ${facts.caseRef}${facts.challanNumber ? ` — challan ${facts.challanNumber}` : ''}: the ${facts.instrument}${serial}, currently ${facts.wherePhrase}.`,
    '',
    situation(facts),
  ]
  if (facts.note?.trim()) {
    lines.push('', facts.note.trim())
  }
  lines.push('', `${facts.senderName}`, 'Sales Admin · Acme DIMS')

  return { to: facts.requestorEmail, subject: subjectFor(facts), body: lines.join('\n') }
}
