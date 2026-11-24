/**
 * What arrives in a spreadsheet, and what a person should read.
 *
 * Three defects, all of them from the import and all of them visible on
 * screen today:
 *
 *  - **CSV-doubled quotes.** `PEEK TUBING GREEN 0.03"ID` is a real product
 *    name with an inch mark in it. The extract escapes that the way CSV does
 *    — doubling it and wrapping the field — and the parser stored the escaping
 *    rather than removing it, so the catalogue reads
 *    `THERMAL CYCLER Z902`.
 *
 *  - **Mangled symbols.** `GEL DOCUMENTATION UNIT Z593` was `CELLSEQ™`: UTF-8
 *    bytes read as latin1 and then written back as UTF-8, once too often.
 *
 *  - **A city column holding two things.** 182 customer rows say
 *    `Gandiprt,Hyderabad` or `CHENNAI, TAMIL NADU`. The nearness ranking
 *    compares that whole string against a unit's city, so "same city" can
 *    never match Hyderabad stock for a Hyderabad customer — a silent wrong
 *    answer on the one question the catalogue exists to answer.
 *
 * Pure, and applied in three places: the seed, the import, and a repair
 * migration for rows already stored. A cleaner that only runs on the way in
 * leaves the existing rows wrong for ever.
 */

import { STATE_CODES } from './tax'

/**
 * Undo CSV's own escaping, where a parser left it in.
 *
 * `"a""b"` is one field containing `a"b`. Only unwraps when the whole value is
 * wrapped, because a value that merely *contains* a doubled quote may well
 * mean it — and guessing is how a repair becomes a second defect.
 */
export function unescapeCsvQuotes(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"')
  }
  return trimmed.includes('""') ? trimmed.replace(/""/g, '"') : trimmed
}

/**
 * Symbols that arrived mangled, and what they were.
 *
 * An explicit list rather than a clever re-decode. The general fix — read the
 * bytes back as latin1 and re-interpret — works on a string that was mangled
 * exactly once, and silently destroys a string that was not. These four are
 * what the extracts actually contain, confirmed against the source files, and
 * a fifth needs somebody to look at the file rather than a better heuristic.
 */
export const KNOWN_BAD: readonly (readonly [string, string])[] = [
  // Written as escapes on purpose. One of these sequences carries U+0084, a
  // control character that is invisible in an editor and survives a copy only
  // by luck: a literal here is a table that quietly stops matching one day.
  ['\u00c2\u00bf\u00a2', '\u2122'], // a trademark sign, mangled
  ['\u00e2\u0084\u00a2', '\u2122'], // and the other shape that takes
  ['\u00c2\u00ae', '\u00ae'], // a registered sign
  ['\u00c2\u00b0', '\u00b0'], // a degree sign
  ['\u00c3\u00a9', '\u00e9'], // an e-acute
]

export function repairMojibake(value: string): string {
  let out = value
  for (const [bad, good] of KNOWN_BAD) out = out.split(bad).join(good)
  return out
}

/**
 * A value fit to put on a screen: repaired, unescaped, normalised, and with
 * its whitespace collapsed.
 *
 * NFC because two strings that look identical and compare unequal are how a
 * search stops finding a product somebody can see.
 */
export function cleanText(value: string | null | undefined): string {
  if (value === null || value === undefined) return ''
  return repairMojibake(unescapeCsvQuotes(String(value)))
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---- the city column -------------------------------------------------------

const STATE_NAMES_LIST = Object.keys(STATE_CODES)
const STATE_NAMES = new Set(STATE_NAMES_LIST)

/**
 * The short forms the extracts actually use for a state.
 *
 * Only the unambiguous ones. "MP" is Madhya Pradesh in every row of this
 * extract, but it is also a perfectly good start to a place name, so it is
 * matched only as a whole trailing part.
 */
const STATE_SHORT: Readonly<Record<string, string>> = {
  UP: 'UTTAR PRADESH',
  MP: 'MADHYA PRADESH',
  AP: 'ANDHRA PRADESH',
  TN: 'TAMIL NADU',
  WB: 'WEST BENGAL',
  MH: 'MAHARASHTRA',
  KA: 'KARNATAKA',
  TS: 'TELANGANA',
  HR: 'HARYANA',
  PB: 'PUNJAB',
  GJ: 'GUJARAT',
  RJ: 'RAJASTHAN',
  KL: 'KERALA',
  OR: 'ODISHA',
  JK: 'JAMMU AND KASHMIR',
}

/**
 * Names that are a city when they stand on their own.
 *
 * "GOA" in the city column of a row whose state is Goa means the city of Goa,
 * not a row with no city at all, so a bare one is left where it is.
 */
const PLACE_AND_STATE: ReadonlySet<string> = new Set([
  'NEW DELHI',
  'NEW CHANDIGARH',
  'DELHI',
  'GOA',
  'PUDUCHERRY',
  'CHANDIGARH',
  'SIKKIM',
  'LAKSHADWEEP',
  'LADAKH',
])

/**
 * Cities whose *name ends with* a state's name.
 *
 * Only these two, and each is a town somebody would post a parcel to. They
 * matter because they are the exception to the rule below: where one of them
 * is the tail, it is the city and whatever came before it is the locality, so
 * "VASANT KUNJ New Delhi" is Vasant Kunj, in New Delhi.
 *
 * The bare names above are not exceptions, and treating them as if they were
 * is how "New Delhi Delhi" became the city *Delhi* with New Delhi as its
 * locality, and how four Goan customers came to live in the city of Goa. A
 * single-word state at the end of a longer value is a state. That this was
 * wrong showed up as a round trip of the customer template emptying the
 * locality of eight rows: the parse and its own inverse disagreed, and where
 * they disagree one of them is wrong.
 */
const CITY_ENDING_IN_A_STATE: ReadonlySet<string> = new Set(['NEW DELHI', 'NEW CHANDIGARH'])

/**
 * Everything that can appear glued to the end of a city, longest first.
 *
 * Longest first matters: "New Delhi" has to be tried before "Delhi", or
 * "VASANT KUNJ New Delhi" becomes the city "Vasant Kunj New".
 */
const TRAILING_PLACES: readonly string[] = [...STATE_NAMES_LIST, ...CITY_ENDING_IN_A_STATE].sort(
  (a, b) => b.length - a.length,
)

/**
 * A state's name stuck to the end of a city, with no comma to separate them.
 *
 * 545 rows of the customer master read "GUWAHATI ASSAM" or "Ludhiana Punjab" —
 * the same defect as the comma, wearing no punctuation, and with the same
 * consequence: the nearness ranking compares the whole string to a unit's
 * city and never matches.
 */
export function stripTrailingState(value: string): { city: string; locality: string | null; state: string | null } {
  const said = value.trim()
  const upper = said.toUpperCase()
  if (PLACE_AND_STATE.has(upper)) return { city: said, locality: null, state: null }

  for (const place of TRAILING_PLACES) {
    if (!upper.endsWith(` ${place}`)) continue
    const rest = said.slice(0, said.length - place.length - 1).trim()
    if (!rest) continue

    // A city whose name ends in a state's name is the city, and the rest is
    // the locality. Anything else at the end is the state.
    if (CITY_ENDING_IN_A_STATE.has(place)) {
      return { city: said.slice(said.length - place.length), locality: rest, state: null }
    }
    return { city: rest, locality: null, state: place }
  }
  return { city: said, locality: null, state: null }
}

/** Whether a fragment names a state rather than a place. */
export function looksLikeState(part: string): boolean {
  const said = part.trim().toUpperCase()
  return STATE_NAMES.has(said) || said in STATE_SHORT || said === 'INDIA'
}

export interface CityAndLocality {
  readonly city: string
  /** The bit before the city — a neighbourhood, a kota — or null. */
  readonly locality: string | null
  /** A state the column happened to be carrying, where one was recognised. */
  readonly state: string | null
}

/**
 * Pull a city out of a column that holds more than one thing.
 *
 * The rule: the last fragment is the city, unless the last fragment is a state
 * (or "INDIA"), in which case the one before it is. Everything ahead of the
 * city is the locality.
 *
 *   "Parel, Mumbai"        -> Mumbai, locality Parel
 *   "CHENNAI, TAMIL NADU"  -> Chennai, state Tamil Nadu
 *   "Varanasi,UP"          -> Varanasi, state Uttar Pradesh
 *   "Mumbai"               -> Mumbai
 *
 * The locality is kept rather than thrown away: it is the only thing telling
 * a courier which end of Hyderabad to go to.
 */
export function splitCityLocality(value: string | null | undefined): CityAndLocality {
  const parts = cleanText(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

  if (parts.length === 0) return { city: '', locality: null, state: null }

  /** Whatever is left once the comma has done its work, tidied of a glued state. */
  const settle = (city: string, locality: string | null, state: string | null): CityAndLocality => {
    const closer = stripTrailingState(city)
    const both = [locality, closer.locality].filter(Boolean).join(', ')
    return { city: closer.city, locality: both || null, state: state ?? closer.state }
  }

  if (parts.length === 1) return settle(parts[0] as string, null, null)

  const last = parts[parts.length - 1] as string
  if (looksLikeState(last)) {
    const said = last.toUpperCase()
    const state = said === 'INDIA' ? null : (STATE_SHORT[said] ?? said)
    const rest = parts.slice(0, -1)
    return settle(
      rest[rest.length - 1] as string,
      rest.length > 1 ? rest.slice(0, -1).join(', ') : null,
      state,
    )
  }

  return settle(last, parts.slice(0, -1).join(', '), null)
}
