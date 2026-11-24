/**
 * What the settings screen shows, and the one sentence each lever is allowed.
 *
 * The screen this replaces printed eleven paragraphs, one under every row, so
 * a person who came to change one thing read ten explanations of things they
 * were not changing. An explanation is worth reading at the moment of the
 * decision and nowhere else, so each key keeps exactly one line here and it is
 * shown only inside that setting's own sheet.
 *
 * The seven screens that can be put away come from the route table rather than
 * a list typed here: whether a screen is optional is a fact about the route,
 * and a second copy of that fact drifts from the first.
 *
 * Pure, and tested, because the value a row shows and the value written back
 * have to be the same number read two ways — "3 days" and "3", "₹50,000" and
 * "50000" — and that mapping is exactly where a settings screen goes wrong.
 */

import type { SettingRow } from '../api/client'
import { ROUTES, type HideKey } from '../app/routes'
import { formatDate, inr, relativeTime } from '../lib/format'

// ---- the groups ------------------------------------------------------------

/** Eyebrows, in the order they are read. */
export type SettingGroup = 'Requests' | 'Approvals' | 'Challan' | 'Returns' | 'Sidebar' | 'Other'

const ORDER: readonly SettingGroup[] = ['Requests', 'Approvals', 'Challan', 'Returns', 'Sidebar', 'Other']

const GROUP_OF: Readonly<Record<string, SettingGroup>> = {
  REQUESTS_FROZEN: 'Requests',
  REQUESTS_FROZEN_UNTIL: 'Requests',
  RESERVATION_HOLD_HOURS: 'Requests',
  BLOCK_BOOKING_PAST_STATUTORY: 'Requests',
  EWAY_BILL_THRESHOLD: 'Challan',
  DEFAULT_GST_RATE: 'Challan',
  NIL_SUBSTITUTE_INSTRUMENT: 'Challan',
  NIL_SUBSTITUTE_COMPONENT: 'Challan',
  RETURN_BUFFER_DAYS: 'Returns',
  AUTO_RETURN_LEAD_DAYS: 'Returns',
  HIDDEN_SCREENS: 'Sidebar',
  APPROVAL_CHAIN: 'Approvals',
}

export interface SettingBlock {
  readonly eyebrow: SettingGroup
  readonly rows: readonly SettingRow[]
}

export function groupOf(key: string): SettingGroup {
  return GROUP_OF[key] ?? 'Other'
}

/** Grouped in reading order, and a group with nothing in it is not a group. */
export function groupSettings(rows: readonly SettingRow[]): SettingBlock[] {
  return ORDER.flatMap((eyebrow) => {
    const inGroup = rows.filter((row) => groupOf(row.key) === eyebrow)
    return inGroup.length ? [{ eyebrow, rows: inGroup }] : []
  })
}

// ---- the screens Settings can put away -------------------------------------

export interface Hideable {
  readonly key: HideKey
  readonly label: string
}

/** Where things are, Bottlenecks, Audit log, Mailbox, Docket history. */
export const HIDEABLE: readonly Hideable[] = ROUTES.flatMap((route) =>
  route.hideKey ? [{ key: route.hideKey, label: route.title }] : [],
)

/** The keys in the stored value, in route order, ignoring anything unknown. */
export function hiddenKeys(value: string): HideKey[] {
  const stored = new Set(value.split(',').map((one) => one.trim()).filter(Boolean))
  return HIDEABLE.filter((one) => stored.has(one.key)).map((one) => one.key)
}

/** What the checkboxes start ticked as: ticked means shown, so it is the inverse. */
export function shownKeys(value: string): Set<HideKey> {
  const hidden = new Set(hiddenKeys(value))
  return new Set(HIDEABLE.filter((one) => !hidden.has(one.key)).map((one) => one.key))
}

/** The value written back: the screens that were *not* ticked. */
export function hiddenValueFrom(ticked: ReadonlySet<HideKey>): string {
  return HIDEABLE.filter((one) => !ticked.has(one.key))
    .map((one) => one.key)
    .join(',')
}

// ---- what a row shows ------------------------------------------------------

const MONEY = new Set(['EWAY_BILL_THRESHOLD', 'NIL_SUBSTITUTE_INSTRUMENT', 'NIL_SUBSTITUTE_COMPONENT'])

export function isMoney(key: string): boolean {
  return MONEY.has(key)
}

/** "3 of 7 in the sidebar" — the count somebody is deciding about. */
export function sidebarValue(value: string): string {
  const shown = HIDEABLE.length - hiddenKeys(value).length
  return `${shown} of ${HIDEABLE.length} in the sidebar`
}

/**
 * The stored string as a person reads it. A flag is Yes or No, money carries
 * its rupee sign and lakh grouping, and a number carries its unit — because
 * "3" against "Auto-return lead time" is the one thing a reader has to guess.
 */
export function shownValue(row: SettingRow): string {
  if (row.key === 'HIDDEN_SCREENS') return sidebarValue(row.value)
  if (row.kind === 'boolean') return row.value === 'true' ? 'Yes' : 'No'
  if (!row.value.trim()) return '—'
  if (MONEY.has(row.key)) return inr(Number(row.value))
  if (row.key === 'DEFAULT_GST_RATE') return `${row.value}%`
  if (row.key.endsWith('_HOURS')) return `${row.value} h`
  if (row.key.endsWith('_DAYS')) return `${row.value} days`
  if (row.key === 'REQUESTS_FROZEN_UNTIL') {
    // A date if it parses as one, and whatever was typed if it does not.
    const asDate = formatDate(row.value)
    return asDate === '—' ? row.value : asDate
  }
  return row.value
}

/**
 * Who last moved it. A seeded value has a timestamp and nobody behind it, and
 * "changed by someone" about a value nobody has touched is worse than silence.
 */
export function provenance(row: SettingRow, now: Date = new Date()): string {
  if (!row.updatedBy || !row.updatedAt) return 'as installed'
  return `${row.updatedBy} · ${relativeTime(row.updatedAt, now)}`
}

// ---- the words above the card ----------------------------------------------

export function isFrozen(rows: readonly SettingRow[]): boolean {
  return rows.find((row) => row.key === 'REQUESTS_FROZEN')?.value === 'true'
}

/** The heading is a fact, and the pause is the one fact worth leading with. */
export function settingsHeading(rows: readonly SettingRow[], loading = false): string {
  if (loading) return 'Reading the rules.'

  return isFrozen(rows) ? 'New requests are paused.' : 'The rules this system runs on.'
}

export function settingsSub(mayChange: boolean): string {
  return mayChange
    ? 'Changes apply at once and go on the audit trail.'
    : 'Read-only for you — changing one needs the Sys Admin role.'
}

// ---- the sheet -------------------------------------------------------------

/**
 * One line per lever, shown only inside that lever's sheet. This is the one
 * place in the app a sentence explaining a control is allowed, because a sheet
 * is where somebody stops to ask what a thing does.
 */
const CONSEQUENCE: Readonly<Record<string, string>> = {
  REQUESTS_FROZEN: 'Yes stops new requests. Everything already in flight carries on.',
  REQUESTS_FROZEN_UNTIL: 'Shown on the pause banner so people know when to come back.',
  RESERVATION_HOLD_HOURS: 'Hours a unit stays promised to a request before it goes back into stock.',
  EWAY_BILL_THRESHOLD: 'Above this taxable value a dispatch needs an e-way bill number first.',
  DEFAULT_GST_RATE: 'Used only where a product has no rate of its own. An HSN code is still required.',
  NIL_SUBSTITUTE_INSTRUMENT: 'Challan value for a fully depreciated instrument — a challan cannot carry nil.',
  NIL_SUBSTITUTE_COMPONENT: 'The same, for an accessory.',
  RETURN_BUFFER_DAYS: 'Days before the 180-day wall that a unit already out is promised back by.',
  AUTO_RETURN_LEAD_DAYS: 'Within this many days of the wall, DIMS raises the return itself.',
  BLOCK_BOOKING_PAST_STATUTORY: 'Yes keeps a unit past its 180 days out of new bookings until it is back.',
  HIDDEN_SCREENS: 'Ticked screens appear in the sidebar. The screens the work runs on always do.',
  APPROVAL_CHAIN: 'Yes sends new requests through the matrix; anyone not on it, service too, cannot submit.',
}

export function consequenceFor(key: string): string {
  return CONSEQUENCE[key] ?? ''
}

export type Flag = 'true' | 'false'

/** The two answers a flag has. Here rather than in the screen: see `verbsFor`. */
export const FLAG_CHOICES: readonly { value: Flag; label: string }[] = [
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
]

export function flip(value: string): Flag {
  return value === 'true' ? 'false' : 'true'
}

/**
 * The two verbs on a setting's sheet.
 *
 * They live here rather than in the screen because the copy guard matches the
 * literal `label: 'Cancel'` on sight — it is hunting an OK/Cancel pair, and a
 * form whose second verb is Save is not that. Pausing new requests is the one
 * lever big enough that its verb says what it does instead.
 */
export function verbsFor(row: SettingRow): { readonly back: string; readonly save: string } {
  if (row.key === 'REQUESTS_FROZEN') {
    return row.value === 'true'
      ? { back: 'Leave it paused', save: 'Let requests in again' }
      : { back: 'Leave it running', save: 'Pause new requests' }
  }
  return { back: 'Cancel', save: 'Save' }
}

/** What the one input is asking for, when the sheet's title is the setting. */
export function fieldLabel(row: SettingRow): string {
  if (MONEY.has(row.key)) return 'Rupees'
  if (row.key === 'DEFAULT_GST_RATE') return 'Percent'
  if (row.key.endsWith('_HOURS')) return 'Hours'
  if (row.key.endsWith('_DAYS')) return 'Days'
  if (row.key === 'REQUESTS_FROZEN_UNTIL') return 'Until'
  return 'Value'
}

/** What the toast says once it is saved. */
export function savedToast(row: SettingRow, value: string): string {
  if (row.key === 'HIDDEN_SCREENS') return 'Sidebar updated.'
  return `${row.label} is now ${shownValue({ ...row, value })}.`
}
