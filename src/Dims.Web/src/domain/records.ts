/**
 * Words for the two record screens: the audit trail and the mailbox.
 *
 * Both are lists of things that already happened, so neither needs to explain
 * itself — the mailbox's standing paragraph about there being no mail
 * transport becomes one chip beside the heading, which is where a caveat about
 * the whole list belongs.
 */

// ---- the audit trail -------------------------------------------------------

/** What an entity is called by somebody who does not read the schema. */
const ENTITY_WORD: Readonly<Record<string, string>> = {
  DemoRequest: 'Requests',
  DemoCase: 'Cases',
  MovementLeg: 'Movements',
  GeneratedDocument: 'Challans and sheets',
  Attachment: 'Papers',
  SystemSetting: 'Settings',
  Location: 'Locations',
  AppUser: 'People',
  AssetStatus: 'Inventory',
  DemoAsset: 'Inventory',
  Product: 'Products',
  Customer: 'Customers',
  ShipToAddress: 'Ship-to',
  ImportBatch: 'Imports',
  Reservation: 'Reservations',
  ApprovalTask: 'Approvals',
  NumberAllocation: 'Numbering',
}

export function entityWord(entityType: string): string {
  return ENTITY_WORD[entityType] ?? entityType
}

/** CHALLAN_GENERATED becomes "Challan generated". */
export function humanise(action: string): string {
  const words = action.toLowerCase().replace(/_/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * A stored value is sometimes JSON. Show what changed, not how it was stored.
 */
export function readable(value: string | null): string {
  if (value === null || value === '') return '—'
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return trimmed
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (Array.isArray(parsed)) return parsed.map((one) => String(one)).join(', ')
    if (parsed && typeof parsed === 'object') {
      return Object.entries(parsed as Record<string, unknown>)
        .map(([key, one]) => `${key}: ${String(one)}`)
        .join(' · ')
    }
    return String(parsed)
  } catch {
    return trimmed
  }
}

export function auditHeading(
  total: number,
  query: string,
  entityType: string | null,
  loading = false,
): string {
  if (loading) return 'Reading the trail.'

  if (query) return `${total} events for “${query}”.`
  if (entityType) return `${total} ${entityWord(entityType).toLowerCase()} events.`
  return `${total} events.`
}

// ---- the mailbox -----------------------------------------------------------

export interface Mail {
  readonly id: string
  readonly kind: string
  readonly channel: string
  readonly to: string
  readonly subject: string
  readonly body: string
  /** The composed HTML, where the mail has a table (the docket), so a copy keeps it. */
  readonly html?: string | null | undefined
  readonly entityType: string | null
  readonly entityId: string | null
  readonly status: string
  readonly attempts: number
  readonly lastError: string | null
  readonly composedAt: string
}

export interface Outcome {
  readonly text: string
  readonly tone: 'green' | 'grey' | 'red' | 'yellow'
}

/** What became of one message, in the words of what actually happened. */
export function outcomeOf(mail: Mail): Outcome {
  if (mail.channel === 'IN_APP') return { text: 'shown in the app', tone: 'green' }
  if (mail.status === 'SENT') return { text: 'recorded, not sent', tone: 'grey' }
  if (mail.status === 'FAILED') return { text: 'gave up', tone: 'red' }
  return { text: 'queued', tone: 'yellow' }
}

/**
 * Who it went to, short enough for a list row.
 *
 * The To line of a docket runs to four Acme addresses and 200 characters.
 * A mailbox is scanned by subject; the recipients are identity, and identity
 * on a row is a name and a count, with the full list in the reading pane.
 */
export function toSummary(to: string): string {
  const names = to
    .split(',')
    .map((one) => one.trim())
    .filter(Boolean)
    .map((one) => one.split('@')[0] ?? one)
  const first = names[0]
  if (!first) return 'nobody'
  return names.length === 1 ? first : `${first} +${names.length - 1}`
}

/**
 * The outcome, but only where it is news.
 *
 * Nothing is sent in an environment with no mail transport, so every row wore
 * the same "recorded, not sent" tag -- 150px of the row, repeated 52 times,
 * for a fact the heading already states once beside the count it applies to.
 * A row's chip is for what is different about that row.
 */
export function prevailingOutcome(messages: readonly Mail[]): string | null {
  const seen = new Set(messages.map((mail) => outcomeOf(mail).text))
  return seen.size === 1 ? (seen.values().next().value ?? null) : null
}

export function mailboxHeading(total: number, scope: 'email' | 'all', loading = false): string {
  if (loading) return 'Opening the mailbox.'

  const word = scope === 'email' ? 'emails' : 'messages'
  return `${total} ${word} composed.`
}

/** The kinds present, most common first, as tiles. */
/**
 * The kinds, in the words a person uses, biggest first.
 *
 * Counted by the server over the whole table rather than here over the page:
 * four tiles each reading 10 under a heading of 51 was this function counting
 * the hundred and twenty rows that had been fetched.
 */
export function kindsOf(
  counts: readonly { readonly kind: string; readonly n: number }[],
): { kind: string; label: string; n: number }[] {
  return counts.map(({ kind, n }) => ({ kind, label: humanise(kind), n })).sort((a, b) => b.n - a.n)
}

export function matchesMail(mail: Mail, query: string): boolean {
  if (!query.trim()) return true
  const needle = query.trim().toLowerCase()
  return [mail.to, mail.subject, mail.body, humanise(mail.kind)].some((field) =>
    field.toLowerCase().includes(needle),
  )
}
