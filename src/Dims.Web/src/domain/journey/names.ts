/**
 * What things are called when a person reads them.
 *
 * Three of these were loose in the codebase and one of them reached a
 * customer: the docket email said "BLUEDART will collect the consignment",
 * because the table that turns a carrier code into a carrier's name lived in
 * the SPA twice and in the API not at all.
 *
 * The rule the walk produced: a code is a key, never a word. If a string came
 * out of a database column that holds an enum, it does not go on a screen
 * without passing through here.
 */

/**
 * The names DIMS knew before it asked.
 *
 * **Not the list of carriers.** That is `LogisticsProvider`, edited on Master
 * data, and the picker fetches it — adding one should not be a deployment.
 * This is what a code resolves to before the list has loaded, and what an old
 * movement's code resolves to when its row has since been retired: a
 * two-year-old challan still has to say who carried it.
 *
 * Mirrored in `src/Dims.Api/src/domain/carriers.ts`, which `carriers.spec.ts`
 * holds against this file.
 */
export const CARRIERS: Readonly<Record<string, string>> = {
  BLUEDART: 'Blue Dart',
  DTDC: 'DTDC',
  SAFEXPRESS: 'Safexpress',
  TCI: 'TCI',
  OTHER: 'Other',
}

/**
 * What the master has said, once it has been asked.
 *
 * Module state on purpose, and write-only from one place: `carrierName` is
 * called from pure functions that draw a rail or a stop detail, and those
 * cannot fetch. The alternative was threading a lookup through every one of
 * them for a string that is the same on every screen.
 */
const known = new Map<string, string>()

/** Called once when the carrier list arrives. Names only — nothing decides on it. */
export function rememberCarriers(rows: readonly { key: string; name: string }[]): void {
  for (const row of rows) known.set(row.key, row.name)
}

/**
 * A carrier's name. An unknown code comes back as itself rather than as
 * "Unknown": a code on screen is a bug worth seeing, and a blank is a bug
 * nobody notices.
 */
export function carrierName(code: string | null | undefined): string {
  if (!code) return ''
  return known.get(code) ?? CARRIERS[code] ?? code
}

/**
 * The name of a place, short enough to say.
 *
 * Acme's demo room is "Acme Life Sciences India Pvt Ltd — Chennai demo
 * room" on its GST registration, and that fifty-character string appeared
 * three times on one step of the wizard and twice under one rail. The legal
 * name belongs on the challan, which is a tax document; everywhere else the
 * part after the dash is what a person calls it.
 *
 * Splits on an em dash or an en dash only — a hyphen is part of plenty of real
 * names ("ALL INDIA INST OF DIABETES &RES-AHM") and taking the tail off those
 * loses the bit that identifies the site.
 */
export function shortPlaceName(name: string | null | undefined): string {
  if (!name) return ''
  const parts = name.split(/\s+[—–]\s+/)
  const tail = parts[parts.length - 1]
  return (tail ?? name).trim() || name.trim()
}

/**
 * A pickup point's name, without the city said twice.
 *
 * The catalogue labels a point "<name>, <city>", which reads well for a
 * customer site -- "ALL INDIA INST OF DIABETES &RES-AHM DR INA PATEL,
 * Ahmedabad" -- and badly for the warehouse, whose own name is the city:
 * "Chennai demo room, Chennai". The suffix comes off only when the name
 * already carries the city, because for everywhere else it is the half of
 * the label that says where in the country this is.
 */
export function pickupName(label: string | null | undefined, city?: string | null | undefined): string {
  const short = shortPlaceName(label)
  const comma = short.lastIndexOf(',')
  // With no city given, the tail after the last comma is the candidate: the
  // rule below then decides whether it is a repetition or the locating half.
  const tail = (city ?? (comma < 0 ? '' : short.slice(comma + 1))).trim()
  if (!tail) return short
  if (!short.toLowerCase().endsWith(`, ${tail.toLowerCase()}`)) return short
  const head = short.slice(0, -(tail.length + 2)).trim()
  return head.toLowerCase().includes(tail.toLowerCase()) ? head : short
}

/** The name somebody is called by the people who work with them. */
export function firstNameOf(displayName: string | null | undefined): string {
  return (displayName ?? '').trim().split(/\s+/)[0] ?? ''
}
