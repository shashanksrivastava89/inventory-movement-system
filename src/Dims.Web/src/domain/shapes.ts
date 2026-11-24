/**
 * What a field will let you type.
 *
 * "Stop the user from typing further — don't just show an error. Block them."
 * Right, and the distinction is worth naming: a red sentence after the fact is
 * the form telling you what it wanted *after* you gave it something else, and
 * the eleventh digit of a mobile number was never going to be accepted by
 * anybody. A field that cannot hold a wrong character does not need to explain
 * one.
 *
 * So each shape says which characters it keeps, where, and how many — and
 * `clamp` returns the longest prefix of what was typed that satisfies it.
 * Typing an eleventh digit does nothing at all; pasting a phone number with
 * spaces and a `+91` keeps the ten digits and drops the rest.
 *
 * What blocking *cannot* do is complain that a field is too short, because
 * every complete value is typed through an incomplete one. Nine digits is
 * still nine digits, so `fieldProblems` in `wizard.ts` keeps saying so — and
 * the two agree because they are the same rule read at two moments: this one
 * decides what may be held, that one decides whether what is held is finished.
 */

export type ShapeName =
  | 'mobile'
  | 'pincode'
  | 'gstin'
  | 'hsn'
  | 'gstRate'
  | 'money'
  | 'boxes'
  | 'weight'
  | 'eway'
  | 'serial'
  | 'sequence'
  | 'prefix'

interface Shape {
  /** Whether this character may stand at this position of the value so far. */
  readonly keeps: (character: string, soFar: string) => boolean
  readonly max: number
  readonly upper?: boolean
  /** A ceiling on the number, where the field holds one. */
  readonly ceiling?: number
  /**
   * What to make of the whole value before reading it character by character.
   *
   * Only one field needs it, and it needs it because of how people write
   * phone numbers down: pasting "+91 98765 43210" character-filters to
   * 9000000006, which is a valid-looking ten digits and the wrong number. A
   * country code has to be recognised as a whole or not at all.
   */
  readonly prepare?: (typed: string) => string
}

function withoutCountryCode(typed: string): string {
  const digits = typed.replace(/[^0-9]/g, '')
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return typed
}

const digit = (character: string) => character >= '0' && character <= '9'
const alnum = (character: string) => digit(character) || (character >= 'A' && character <= 'Z')

/**
 * The decimal rule, shared by the two fields that take one: digits, and at
 * most one point, never leading.
 */
const decimal = (character: string, soFar: string) =>
  digit(character) || (character === '.' && soFar.length > 0 && !soFar.includes('.'))

const SHAPES: Readonly<Record<ShapeName, Shape>> = {
  /** Ten digits, and an Indian mobile starts 6, 7, 8 or 9. */
  mobile: {
    keeps: (c, soFar) => (soFar.length === 0 ? c >= '6' && c <= '9' : digit(c)),
    max: 10,
    prepare: withoutCountryCode,
  },
  /** Six digits, and no Indian pin code starts with a zero. */
  pincode: { keeps: (c, soFar) => (soFar.length === 0 ? c >= '1' && c <= '9' : digit(c)), max: 6 },
  /** Fifteen, and the registration is upper case wherever it is written. */
  gstin: { keeps: alnum, max: 15, upper: true },
  /** Four, six or eight digits; the length is `fieldProblems`' business. */
  hsn: { keeps: digit, max: 8 },
  /** Nought to twenty-eight, which is the top slab. */
  gstRate: { keeps: decimal, max: 5, ceiling: 28 },
  /** Rupees. No sign, no separators, one point -- the grouping is the display's job. */
  money: { keeps: decimal, max: 12 },
  boxes: { keeps: digit, max: 4 },
  weight: { keeps: decimal, max: 7 },
  /** The portal's number is twelve digits. */
  eway: { keeps: digit, max: 12 },
  /** A serial is whatever the asset register says, upper case and no spaces. */
  serial: { keeps: (c) => alnum(c) || c === '-' || c === '/', max: 40, upper: true },
  /** A challan's running number: one or more, never a leading nought, six digits at most. */
  sequence: { keeps: (c, soFar) => (soFar.length === 0 ? c >= '1' && c <= '9' : digit(c)), max: 6 },
  /** A challan's prefix — DEMO/RET — capitals and digits, a slash only between them. */
  prefix: { keeps: (c, soFar) => alnum(c) || (c === '/' && soFar.length > 0 && !soFar.endsWith('/')), max: 40, upper: true },
}

/**
 * The longest prefix of `typed` this shape will hold.
 *
 * Built character by character rather than by a regular expression, because
 * the rule is positional — the first digit of a mobile is not the second — and
 * because a paste has to be filtered rather than rejected whole. Somebody who
 * pastes "+91 98765 43210" means the ten digits in it.
 */
export function clamp(name: ShapeName, typed: string): string {
  const shape = SHAPES[name]
  const prepared = shape.prepare ? shape.prepare(typed) : typed
  const source = shape.upper ? prepared.toUpperCase() : prepared
  let out = ''
  for (const character of source) {
    if (out.length >= shape.max) break
    if (!shape.keeps(character, out)) continue
    const next = out + character
    // A ceiling is checked as it is typed, so 2 then 8 is allowed and 2 then 9
    // simply does not arrive. A lone "." is not a number yet.
    if (shape.ceiling !== undefined && next !== '.' && Number(next) > shape.ceiling) continue
    out = next
  }
  return out
}

/** Whether a field of this shape is finished, as against merely acceptable. */
export function isComplete(name: ShapeName, value: string): boolean {
  switch (name) {
    case 'mobile':
      return value.length === 10
    case 'pincode':
      return value.length === 6
    case 'gstin':
      return value.length === 15
    case 'hsn':
      return value.length === 4 || value.length === 6 || value.length === 8
    case 'eway':
      return value.length === 12
    default:
      return value.length > 0
  }
}
