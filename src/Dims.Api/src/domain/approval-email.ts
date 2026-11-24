/**
 * The approval request, as an email an approver can act on without signing in.
 *
 * The review was blunt about this: the approver does not need to come into the
 * application at all. "If we just send approval emails, which are actionable
 * within the e-mail only, I don't think they need to come to the application"
 * (1:13:14) — with a read-only history for anyone who wants to see what they
 * decided. Both paths were asked for and both exist; this is the half that was
 * missing, because the token was being issued and nothing composed a message
 * to carry it.
 *
 * What the approver has to be told is not "please approve REQ-2026-00042". It is
 * what they are approving and what it commits Acme to: an instrument worth a
 * figure, going to a named customer, for a number of days, against a statutory
 * limit that does not reset. An approver who has to open three screens to
 * establish that will approve without doing it.
 *
 * Pure (C-1). The token is passed in and never generated here — only the caller
 * that stores its hash should ever hold the raw value.
 */

export interface ApprovalEmailFacts {
  readonly requestRef: string
  readonly approverName: string
  readonly requestorName: string
  /** Set only when somebody filed it for the requestor. */
  readonly raisedByName: string | null
  readonly categoryName: string
  readonly division: string
  readonly customerName: string
  readonly shipToCity: string | null
  readonly units: readonly { readonly description: string; readonly serialNumber: string | null }[]
  /** Formatted for reading, not a raw decimal — the caller owns the currency. */
  readonly movementValue: string
  readonly requiresEwayBill: boolean
  readonly legAllowanceDays: number | null
  readonly statutoryLimitDays: number
  /** How much statutory life the case has already used, for an onward leg. */
  readonly statutoryDaysUsed: number | null
  readonly isOnwardLeg: boolean
  readonly remarks: string | null
  /** Where the one-time links point. */
  readonly approveUrl: string
  readonly rejectUrl: string
  readonly inAppUrl: string
  readonly linkExpiresInHours: number
}

export interface ComposedApprovalEmail {
  readonly subject: string
  readonly body: string
}

export function composeApprovalEmail(facts: ApprovalEmailFacts): ComposedApprovalEmail {
  const units = facts.units.length
    ? facts.units
        .map((u) => `  · ${u.description}${u.serialNumber ? ` (${u.serialNumber})` : ''}`)
        .join('\n')
    : '  · nothing reserved yet'

  /**
   * The statutory line, and it is the one that matters on an onward leg.
   *
   * A fresh 45-day allowance on a case with three weeks of statutory life left
   * looks fine on the leg and is a tax problem on the case. Saying both numbers
   * in one sentence is the only way an approver sees the trap.
   */
  const clockLine =
    facts.isOnwardLeg && facts.statutoryDaysUsed !== null
      ? `This is an onward move. The case has already used ${facts.statutoryDaysUsed} of its ` +
        `${facts.statutoryLimitDays} statutory days and this leg does not reset that — ` +
        `${Math.max(0, facts.statutoryLimitDays - facts.statutoryDaysUsed)} days remain to get it back to Chennai.`
      : `It must be back at Chennai within ${facts.statutoryLimitDays} days of dispatch. That limit is GST law and ` +
        'nothing resets it.'

  const lines = [
    `${facts.approverName},`,
    '',
    `${facts.requestorName} has asked for a demo instrument and it needs your approval.` +
      (facts.raisedByName ? ` (Filed by ${facts.raisedByName} on their behalf.)` : ''),
    '',
    `Request      ${facts.requestRef}`,
    `Purpose      ${facts.categoryName} · ${facts.division}`,
    `Customer     ${facts.customerName}${facts.shipToCity ? `, ${facts.shipToCity}` : ''}`,
    'Instrument',
    units,
    `Value        ${facts.movementValue}${facts.requiresEwayBill ? ' — an e-way bill is required' : ''}`,
    facts.legAllowanceDays
      ? `Allowed      ${facts.legAllowanceDays} days with the customer`
      : 'Allowed      no fixed limit for this purpose',
    '',
    clockLine,
    ...(facts.remarks ? ['', `What they said: ${facts.remarks}`] : []),
    '',
    'Approve:',
    `  ${facts.approveUrl}`,
    '',
    'Decline (you will be asked for a reason):',
    `  ${facts.rejectUrl}`,
    '',
    `Either link works once and expires in ${facts.linkExpiresInHours} hours. After that, or if you would rather see ` +
      `the papers first, open it in DIMS:`,
    `  ${facts.inAppUrl}`,
  ]

  return {
    // The reference last, so it survives a truncated subject line in a phone
    // notification — which is where most of these get read.
    subject: `Demo approval — ${facts.customerName} — ${facts.requestRef}`,
    body: lines.join('\n'),
  }
}
