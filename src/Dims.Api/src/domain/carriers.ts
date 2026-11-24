/**
 * What a carrier is called when a person reads it.
 *
 * The docket email said "BLUEDART will collect the GelImager from Chennai demo
 * room" — a database enum in a sentence somebody at a customer site reads. The
 * table that turns a code into a name lived in the SPA twice and here not at
 * all, so the API had nothing to use even if it had wanted to.
 *
 * **This is the fallback, not the list.** The carriers DIMS offers are rows in
 * `LogisticsProvider`, edited on Master data, because adding Expeditors should
 * not be a deployment and its account code — which prints on every pickup
 * request — had nowhere to live. What is left here is the answer for a code
 * stored on a movement whose row somebody has since removed: a two-year-old
 * challan still has to say who carried it.
 */

export const CARRIERS: Readonly<Record<string, string>> = {
  BLUEDART: 'Blue Dart',
  DTDC: 'DTDC',
  SAFEXPRESS: 'Safexpress',
  TCI: 'TCI',
  OTHER: 'Other',
}

/**
 * A carrier's name, or the code back when it is one nobody has named.
 *
 * The code rather than "Unknown", because a code on a screen is a bug worth
 * seeing and a blank is a bug nobody notices.
 */
export function carrierName(code: string | null | undefined): string {
  if (!code) return 'The carrier'
  return CARRIERS[code] ?? code
}

/**
 * The name of a place, short enough to say in a sentence.
 *
 * Acme's demo room is "Acme Life Sciences India Pvt Ltd — Chennai demo
 * room" on its GST registration, and that fifty-character string was the
 * subject of a sentence in an email to a colleague. The legal name belongs on
 * the challan, which is a tax document; a message to a person says "Chennai
 * demo room".
 *
 * Splits on an em or en dash only. A hyphen is part of plenty of real names
 * ("ALL INDIA INST OF DIABETES &RES-AHM") and taking the tail off those loses
 * the part that identifies the site. Mirrors the SPA's `journey/names.ts`.
 */
export function shortPlaceName(name: string | null | undefined): string {
  if (!name) return ''
  const parts = name.split(/\s+[—–]\s+/)
  const tail = parts[parts.length - 1]
  return (tail ?? name).trim() || name.trim()
}

/**
 * The company a place belongs to: the other half of `shortPlaceName`.
 *
 * "Acme Life Sciences India Pvt Ltd — Chennai demo room" is who the carrier
 * bills, and the pickup request's Client row printed all of it. The company
 * is the part before the dash; a name without one is its own company.
 */
export function legalPartyName(name: string | null | undefined): string {
  if (!name) return ''
  const [head] = name.split(/\s+[—–]\s+/)
  return (head ?? name).trim() || name.trim()
}

