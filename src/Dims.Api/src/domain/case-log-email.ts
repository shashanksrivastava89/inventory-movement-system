/**
 * The case-log request, composed rather than typed.
 *
 * Two threads were forwarded after the 20 August review and between them they
 * fix the format exactly. Both go to Case Log India, both come back with a case
 * number, and both are currently written by hand by whichever account manager
 * remembers all the fields.
 *
 * The first shape — an instrument at a customer site:
 *
 *   Subject: Case Log request for D-100(Demo) At Lucid medical Diagnostics
 *            Pvt Ltd--DT7F222901
 *   Dear Caselog team,
 *   Please log the case for D-100 (Demo) installation and Application training at
 *   Sr.NO . DT7F222901
 *   Lucid Medical Diagnostics Pvt Ltd
 *   Rd Number 68, Jubilee Hills, Hyderabad, Telangana 500034
 *   Contact Person: Dr.Arvind Menon
 *   Contact Number: 9000000005
 *   Email: contact-7316a9@outside.example
 *
 * The second — a tender demonstration, which is a booking rather than an
 * address:
 *
 *   Please log a service and application support call for the demonstration of
 *   the following equipment as per the KMSCL schedule
 *   Tender No - T583(R)
 *   Item - VARIANTnbs newborn screening system
 *   Date of Demonstration: 14/07/2026
 *   Time - 11:00 AM
 *   Venue - Government Medical college, MRU unit, Kozhikode
 *
 * One detail worth keeping from the first thread: Case Log India replied "kindly
 * check and confirm is this a demo instrument", costing a day. So the body says
 * it outright.
 *
 * Pure (C-1): facts in, subject and body out. Nothing here sends anything.
 */

export const CASE_LOG_MAILBOX = 'caselog_india@example.com'

/** Why the call is being logged. Both appear in the forwarded threads. */
export type CaseLogPurpose = 'INSTALLATION' | 'DE_INSTALLATION' | 'TENDER_DEMONSTRATION'

export interface CaseLogFacts {
  readonly purpose: CaseLogPurpose
  /** How the business names the instrument — "D-100", not the SAP description. */
  readonly instrument: string
  readonly serialNumber: string | null
  readonly customerName: string
  readonly address: string
  readonly contactName: string | null
  readonly contactPhone: string | null
  readonly contactEmail: string | null
  /** Tender demonstrations only. */
  readonly tenderNumber?: string | null
  readonly demonstrationAt?: Date | null
  readonly venue?: string | null
  /** Who is asking, so the reply comes back to a person. */
  readonly raisedByName: string
  readonly raisedByEmail: string
  /** Copied in, so Sales Admin sees the reply carrying the case number. */
  readonly copyTo: readonly string[]
}

export interface ComposedEmail {
  readonly to: string
  readonly cc: readonly string[]
  readonly subject: string
  readonly body: string
}

/**
 * `14/07/2026` and `11:00 AM`, because that is what the thread carries and what
 * the service desk reads. Rendered in IST — the demonstration is at a place, and
 * a UTC time on a schedule invites somebody to arrive five and a half hours out.
 */
function indianDate(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(at)
  return parts
}

function indianTime(at: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
    .format(at)
    .toUpperCase()
}

export function composeCaseLogEmail(facts: CaseLogFacts): ComposedEmail {
  const serial = facts.serialNumber ?? 'serial not recorded'

  if (facts.purpose === 'TENDER_DEMONSTRATION') {
    const schedule = facts.tenderNumber ? `the ${facts.tenderNumber}` : 'the tender'
    const lines = [
      'Hi,',
      '',
      'Please log a service and application support call for the demonstration of the following equipment as per ' +
        `${schedule} schedule. This is a Acme demo instrument.`,
      '',
      `Tender No - ${facts.tenderNumber ?? 'not quoted'}`,
      `Item - ${facts.instrument}`,
      `Sr.NO . ${serial}`,
      facts.demonstrationAt ? `Date of Demonstration: ${indianDate(facts.demonstrationAt)}` : 'Date of Demonstration: to be confirmed',
      facts.demonstrationAt ? `Time - ${indianTime(facts.demonstrationAt)}` : 'Time - to be confirmed',
      `Venue - ${facts.venue ?? facts.address}`,
      '',
      contactBlock(facts),
      '',
      'Thanks and regards,',
      facts.raisedByName,
    ]
    return {
      to: CASE_LOG_MAILBOX,
      cc: facts.copyTo,
      subject: `${facts.tenderNumber ? `${facts.tenderNumber} ` : ''}Demo — case log request for ${facts.instrument}`,
      body: lines.filter((l) => l !== null).join('\n'),
    }
  }

  const what =
    facts.purpose === 'INSTALLATION'
      ? `${facts.instrument} (Demo) installation and Application training`
      : `${facts.instrument} (Demo) de-installation`

  const lines = [
    'Dear Caselog team,',
    '',
    `Please log the case for ${what} at`,
    '',
    `Sr.NO . ${serial}`,
    facts.customerName,
    facts.address,
    contactBlock(facts),
    '',
    // The question the thread shows them asking, answered before it is asked.
    'This is a Acme demo instrument.',
    '',
    'Thanks and regards,',
    facts.raisedByName,
  ]

  return {
    to: CASE_LOG_MAILBOX,
    cc: facts.copyTo,
    subject: `Case Log request for ${facts.instrument}(Demo) At ${facts.customerName}--${serial}`,
    body: lines.join('\n'),
  }
}

/**
 * The three contact lines, and what to say when they are missing.
 *
 * A blank "Contact Person:" reads as an oversight and gets a reply asking for
 * it. Saying it is not on file at least says whose problem it is.
 */
function contactBlock(facts: CaseLogFacts): string {
  return [
    `Contact Person: ${facts.contactName ?? 'not recorded on the request'}`,
    `Contact Number: ${facts.contactPhone ?? 'not recorded on the request'}`,
    facts.contactEmail ? `Email: ${facts.contactEmail}` : null,
  ]
    .filter((l): l is string => l !== null)
    .join('\n')
}

/**
 * A mailto: link for the composed message.
 *
 * There is no mail transport yet, so the requestor sends it from their own
 * Outlook — which is what they do today anyway, except they also have to
 * remember the fields. When Graph lands the same composed body goes through the
 * outbox and this becomes a fallback rather than the path.
 */
export function mailtoLink(email: ComposedEmail): string {
  const params = new URLSearchParams({
    subject: email.subject,
    body: email.body,
    ...(email.cc.length ? { cc: email.cc.join(',') } : {}),
  })
  // URLSearchParams encodes spaces as '+', which mailto: bodies render
  // literally. Percent-encoding is what mail clients actually expect here.
  return `mailto:${email.to}?${params.toString().replace(/\+/g, '%20')}`
}
