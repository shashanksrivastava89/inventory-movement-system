/**
 * A person's name, guessed from their Acme address.
 *
 * The approval matrix names sixty-nine people by address and by nothing else,
 * and every one of them has to appear on a screen as somebody. The real names
 * come from Entra later, through Graph; until then this is the best reading of
 * what is in front of us, and a row it wrote says so by leaving
 * `entraObjectId` empty — the mark Graph reconciles against.
 *
 * The address is `first_last@`, sometimes with a middle part, sometimes with an
 * initial: `l_stacey_joshi`, `ma_umri`, `bijoy_p`. A part of one or two
 * letters is an initial and is written in capitals; anything longer is a word
 * and is written with one. That is wrong for a two-letter name, and right for
 * every address in the sheet.
 *
 * Pure (C-1).
 */

/** The part of an address before the @, split into its words. */
function partsOf(address: string): string[] {
  const local = address.trim().split('@')[0] ?? ''
  return local.split(/[._-]+/).filter((part) => part.length > 0)
}

function wordFor(part: string): string {
  if (part.length <= 2) return part.toUpperCase()
  return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
}

/** "L Stacey Joshi" for `l_stacey_joshi@example.com`. Empty for an empty address. */
export function nameFromAddress(address: string): string {
  return partsOf(address).map(wordFor).join(' ')
}

/**
 * An address as DIMS keys it: trimmed and lower-cased.
 *
 * The sheet writes `Zoe_Cullinane@` and `MA_Umri@`, and a login arrives in
 * whatever case the directory holds. Two spellings of one mailbox are one
 * person, so the key is the folded form and the display is the name.
 */
export function normaliseAddress(raw: string): string {
  return raw.trim().toLowerCase()
}

/**
 * A Acme mailbox, including a regional subdomain.
 *
 * Everybody with access to DIMS is a colleague: a typo that made a customer
 * contact a requestor would put statutory reminders outside the company.
 */
export const ACME_ADDRESS = /^[^@\s]+@([a-z0-9-]+\.)?example\.com$/

/** Whether a cell holds something shaped like an address at all. */
export function looksLikeAddress(raw: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw.trim())
}
