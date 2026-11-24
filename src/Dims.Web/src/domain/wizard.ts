/**
 * Raising a booking, as one question at a time.
 *
 * The form this replaces put seven steps, a sticky rule panel and twenty-one
 * explanatory paragraphs on one page, and answered "why is the button off"
 * with a hint that cycled through six different messages. Here each step has
 * one question and at most one blocker, and the blocker is the sentence that
 * says what to do about it.
 *
 * Pure: the answers, the steps, and what stands between the answers and the
 * next step. The screen renders this and owns nothing else.
 */

import type { PickupPoint, ProductRow, RequestSummary, StateRow } from '../api/client'
import { inr } from '../lib/format'
import { pickupName } from './journey/names'
import { calendarDaysBetween } from './journey/time'

export interface Line {
  readonly productId: string
  readonly catalogueNumber: string
  readonly description: string
  /**
   * The unit, by its id: the nearest free one at the collection point when the
   * product is added, or the one the requester chose there (29-Sep-2026). The
   * desk may still swap it at the review.
   */
  readonly slotId: string | null
  readonly pickupKey: string
  readonly pickupLabel: string
  /** What the catalogue said about it when it was added, for the row it becomes. */
  readonly category?: string | null | undefined
  readonly movesAt?: { low: string; high?: string | undefined; varies: boolean } | null | undefined
  /**
   * Every place this product has a free unit, carried on the line.
   *
   * The collection point is bound as the product is added — one booking is one
   * pickup — but "bound" is not the same as "decided", and the Where step is
   * where somebody can see both ends of the journey and think about it. Held
   * here rather than re-fetched because by then the catalogue is two questions
   * behind and asking again would rank against a destination the first answer
   * did not have.
   */
  readonly options?: readonly PickupOption[] | undefined
}

/** One place a line could be collected from, trimmed to what a choice needs. */
export interface PickupOption {
  readonly key: string
  readonly label: string
  readonly city: string
  readonly addressLines: string | null
  readonly pincode: string | null
  readonly free: number
  readonly slotIds: readonly string[]
  /** The units standing there, by name and value, for the choice of one. */
  readonly units?: readonly UnitOption[] | undefined
}

/** One unit a line may be bound to where it is collected. */
export interface UnitOption {
  readonly slotId: string
  readonly unit: string | null
  readonly valueForMovement: string | null
}

/** What the catalogue hands over, trimmed for the line. */
export function optionsOf(product: { pickups: readonly PickupPoint[] }): PickupOption[] {
  return product.pickups.map((point) => ({
    key: point.key,
    label: point.label,
    city: point.city,
    addressLines: point.addressLines,
    pincode: point.pincode,
    free: point.free,
    slotIds: point.slots.map((slot) => slot.slotId),
    units: point.slots.map((slot) => ({
      slotId: slot.slotId,
      unit: slot.unit ?? null,
      valueForMovement: slot.valueForMovement ?? null,
    })),
  }))
}

/** The units a line may be bound to where it is collected, the catalogue's ranking kept. */
export function unitsOfLine(line: Line): readonly UnitOption[] {
  return (line.options ?? []).find((one) => one.key === line.pickupKey)?.units ?? []
}

/** The unit a line is bound to, where the catalogue named it. */
export function unitOfLine(line: Line): UnitOption | null {
  return unitsOfLine(line).find((unit) => unit.slotId === line.slotId) ?? null
}

/** A unit as the choice names it: "738BR34598 · moves at ₹2,81,854". */
export function unitWords(unit: UnitOption): string {
  const value = unit.valueForMovement === null ? Number.NaN : Number(unit.valueForMovement)
  return [unit.unit ?? 'A free unit', Number.isFinite(value) ? `moves at ${inr(value)}` : null].filter(Boolean).join(' · ')
}

/**
 * A line bound to another unit at the same collection point: the requester's
 * own choice (29-Sep-2026, Shashank: "Allow requester to choose specific unit.
 * When Sales Admin reviews, they can change the unit"). A unit that is not
 * standing there is not a choice, so it changes nothing.
 */
export function chooseUnit(lines: readonly Line[], productId: string, slotId: string): Line[] {
  return lines.map((line) =>
    line.productId === productId && unitsOfLine(line).some((unit) => unit.slotId === slotId) ? { ...line, slotId } : line,
  )
}

/**
 * Where every line could be collected from together.
 *
 * One request is one pickup point, so a place is only offered when every
 * instrument on the booking has a free unit standing there. With one line that
 * is simply its own list; with three it is usually just the warehouse, and
 * saying so is the point — the constraint is visible before it bites.
 */
export function sharedPickups(lines: readonly Line[]): PickupOption[] {
  const first = lines[0]?.options ?? []
  return first.filter((point) =>
    lines.every((line) => (line.options ?? []).some((one) => one.key === point.key && one.free > 0)),
  )
}

/** The chosen point, as the line remembers it. */
export function pickupOf(lines: readonly Line[]): PickupOption | null {
  const line = lines[0]
  if (!line) return null
  return (line.options ?? []).find((one) => one.key === line.pickupKey) ?? null
}

/**
 * Every line moved to another collection point, each taking a slot of its own
 * product there. A line with nothing free at that point keeps what it had,
 * which cannot happen while the choice comes from `sharedPickups`.
 */
export function switchPickup(lines: readonly Line[], key: string): Line[] {
  return lines.map((line) => {
    const point = (line.options ?? []).find((one) => one.key === key)
    if (!point) return line
    return { ...line, pickupKey: point.key, pickupLabel: point.label, slotId: point.slotIds[0] ?? null }
  })
}

export interface Answers {
  /** Sales Admin raises bookings for people who cannot stop to fill a form. */
  /**
   * Which chip is lit, held rather than inferred. "Someone else" clears the
   * three fields below it, so a chip that read its own state back off them
   * could never light up once pressed.
   */
  forWhom: 'me' | 'other' | null
  forUserId: string | null
  forName: string | null
  forDivision: 'LSG' | 'CDG' | null

  customerId: string | null
  shipToName: string
  addressLines: string
  city: string
  /** The GST state code, which is what ranking and the catalogue run against. */
  state: string
  /** The state's name, which is what prints on the challan and what the API
   *  is given: it stores the name and derives the code from it. */
  stateName: string
  pincode: string
  gstin: string
  party: string
  contactName: string
  contactPhone: string
  endUser: string

  lines: Line[]

  purpose: string | null
  division: 'LSG' | 'CDG' | null
  requestingFunction: string

  demoDate: string
  expectedReturnDate: string
  tenderNumber: string
  demonstrationAt: string
  venue: string
  remarks: string
}

export const EMPTY: Answers = {
  forWhom: null,
  forUserId: null,
  forName: null,
  forDivision: null,
  customerId: null,
  shipToName: '',
  addressLines: '',
  city: '',
  state: '',
  stateName: '',
  pincode: '',
  gstin: '',
  party: 'Customer',
  contactName: '',
  contactPhone: '',
  endUser: '',
  lines: [],
  purpose: null,
  division: null,
  requestingFunction: 'Sales',
  demoDate: '',
  expectedReturnDate: '',
  tenderNumber: '',
  demonstrationAt: '',
  venue: '',
  remarks: '',
}

export type StepKey = 'for' | 'where' | 'what' | 'purpose' | 'when' | 'papers' | 'send'

export interface Step {
  readonly key: StepKey
  readonly n: number
  readonly label: string
  readonly question: string
}

/*
 * WHAT before WHERE.
 *
 * It used to be the other way round, for a reason worth writing down: the
 * catalogue ranks stock by how near it is to the destination, so asking for
 * the destination first let it put the closest free unit at the top. The cost
 * of that was paid on the step after — the requestor never saw the journey
 * they were arranging, because the origin is a property of the unit they had
 * not chosen yet.
 *
 * Choosing the instrument first makes the Where step an itinerary: from the
 * pickup point the unit actually stands at, to the address being typed, which
 * is the same drawing the reviewer and the approver see. The ranking is the
 * thing given up: with no destination yet the catalogue lists what is free
 * from Chennai, which is where nearly all of it stands. Nothing else changes —
 * a product's pickup points are the places it is free at, and the destination
 * only ever reordered them.
 */
const ALL: readonly Omit<Step, 'n'>[] = [
  { key: 'for', label: 'For', question: 'Who is this request for?' },
  { key: 'what', label: 'What', question: 'What do you need?' },
  { key: 'where', label: 'Where', question: 'Where is it going?' },
  { key: 'purpose', label: 'Purpose', question: 'What is it for?' },
  { key: 'when', label: 'When', question: 'When?' },
  { key: 'papers', label: 'Papers', question: 'Attach the papers.' },
  { key: 'send', label: 'Send', question: 'This is what Sales Admin reads.' },
]

/** Sales Admin is asked who it is for; a requestor is obviously themselves. */
export function stepsFor(isAdmin: boolean): Step[] {
  return ALL.filter((step) => step.key !== 'for' || isAdmin).map((step, index) => ({ ...step, n: index + 1 }))
}

export function stepAt(steps: readonly Step[], n: number): Step | undefined {
  return steps.find((step) => step.n === n)
}

/**
 * Which answers belong to which question.
 *
 * The wizard goes one way. "The only direction is to move forward with a clean
 * slate at each step" — so changing an answer voids everything downstream of
 * it rather than leaving it to be half-true. Two things went wrong without
 * this: the catalogue read the destination, which is a *later* answer, and
 * showed "Nearest Patna first" from a run somebody abandoned last week; and a
 * person who went back to change the consignee kept a purpose, two dates and a
 * set of papers chosen for the old one.
 */
const OWNED: Readonly<Record<StepKey, readonly (keyof Answers)[]>> = {
  /*
   * The division follows the person, never the instrument: it sat under
   * Purpose, so adding an instrument blanked the division `initialAnswers`
   * had just filled in, and a requestor was asked for their own again.
   */
  for: ['forWhom', 'forUserId', 'forName', 'forDivision', 'division'],
  what: ['lines'],
  where: [
    'customerId',
    'shipToName',
    'addressLines',
    'city',
    'state',
    'stateName',
    'pincode',
    'gstin',
    'party',
    'contactName',
    'contactPhone',
    'endUser',
  ],
  purpose: ['purpose', 'requestingFunction'],
  when: ['demoDate', 'expectedReturnDate', 'tenderNumber', 'demonstrationAt', 'venue', 'remarks'],
  /** Papers are files, held outside the answers until a draft exists. */
  papers: [],
  send: [],
}

/** Every answer that belongs to a question after this one, back to blank. */
export function blankAfter(key: StepKey): Partial<Answers> {
  const at = ALL.findIndex((step) => step.key === key)
  if (at < 0) return {}
  const blank: Record<string, unknown> = {}
  for (const step of ALL.slice(at + 1)) {
    for (const field of OWNED[step.key]) blank[field] = EMPTY[field]
  }
  return blank as Partial<Answers>
}

/**
 * A step from what the address says, which may be a number or a key.
 *
 * Numbers are what the breadcrumb writes, and they are not stable: Sales Admin
 * is asked one question a requestor is not, so step 3 is a different question
 * for the two of them. Anything linking to a particular question from outside
 * the wizard — "start a copy, pick the instruments" — names the key.
 */
export function stepFrom(steps: readonly Step[], param: string): Step | undefined {
  const n = Number(param)
  return Number.isFinite(n) && n > 0 ? stepAt(steps, n) : steps.find((step) => step.key === param)
}

/**
 * The furthest step the Continue button would allow, walking from the first.
 *
 * The breadcrumb was a way round the validation: every step was a link, so a
 * person could press Send from the first question and land on a summary of
 * nothing. This is the same rule Continue applies, applied to all of them.
 */
export function reachableTo(
  steps: readonly Step[],
  answers: Answers,
  context: Parameters<typeof blockerFor>[2] = {},
): number {
  for (const step of steps) {
    if (blockerFor(step.key, answers, context)) return step.n
  }
  return steps[steps.length - 1]?.n ?? 1
}

/**
 * Everything standing between this step and the next, in the order somebody
 * would fix it — Sample Ordering's "things left". The Continue button says how
 * many and names the first, so a second fault is never a surprise after the
 * first is fixed.
 */
export function thingsLeft(
  key: StepKey,
  answers: Answers,
  context: Parameters<typeof blockerFor>[2] = {},
): string[] {
  switch (key) {
    case 'for':
      return answers.forUserId || answers.forName ? [] : ['Say who it is for.']
    case 'where': {
      const out: string[] = []
      if (!answers.shipToName.trim()) out.push('Say where it is going.')
      if (context.addressIsHome) out.push('That is the Chennai warehouse, and a booking cannot go there.')
      if (!answers.city.trim() || !answers.stateName.trim()) {
        out.push('A city and a state are needed — the state decides the tax.')
      }
      return out
    }
    case 'what':
      return answers.lines.length ? [] : ['Add at least one instrument.']
    case 'purpose': {
      const out: string[] = []
      if (!answers.purpose) out.push('Say what it is for.')
      if (!answers.division) out.push('Pick the division — it decides who approves.')
      return out
    }
    case 'when': {
      const problem = demoWindowProblem(answers, context.allowanceDays ?? null, context.today)
      return problem ? [problem] : []
    }
    case 'papers':
      return (context.missingPapers ?? []).map((paper) => `Attach the ${paper.label.charAt(0).toLowerCase()}${paper.label.slice(1)}.`)
    default:
      return []
  }
}

/** What the Continue button says while things are left: "2 things left · Say what it is for." */
export function leftLine(left: readonly string[]): string | null {
  if (!left.length) return null
  return left.length === 1 ? (left[0] ?? null) : `${left.length} things left · ${left[0]}`
}

/**
 * The one sentence standing between this step and the next, or null.
 *
 * The first of `thingsLeft`, except on Papers, where one sentence names them
 * all. It is what the breadcrumb's reach is measured by.
 */
export function blockerFor(
  key: StepKey,
  answers: Answers,
  context: {
    /** How many required papers are still missing, once a draft exists. */
    missingPapers?: readonly { label: string }[] | undefined
    /** True when the typed address is a Acme location — a return, not a booking. */
    addressIsHome?: boolean | undefined
    /** The allowance for the chosen purpose, in days. */
    allowanceDays?: number | null | undefined
    today?: string | undefined
  } = {},
): string | null {
  if (key === 'papers') {
    const missing = context.missingPapers ?? []
    if (!missing.length) return null
    const labels = missing.map((paper) => paper.label).join(', ')
    return `${missing.length === 1 ? 'One paper is' : `${missing.length} papers are`} still to attach: ${labels}.`
  }
  return thingsLeft(key, answers, context)[0] ?? null
}

/**
 * A chosen product as its row says it: catalogue number, kind, where it is
 * collected, what it moves at. It was a chip with the description alone, so
 * two units of one product and the place each came from were indistinguishable.
 */
export function chosenFacts(line: Line, pickup: string): string {
  // The bound unit's own value where the catalogue named it; else the range its free units span.
  const own = unitOfLine(line)?.valueForMovement
  const value = own !== null && own !== undefined && Number.isFinite(Number(own))
    ? `moves at ${inr(Number(own))}`
    : line.movesAt
    ? line.movesAt.varies && line.movesAt.high
      ? `moves at ${inr(Number(line.movesAt.low))}–${inr(Number(line.movesAt.high))}`
      : `moves at ${inr(Number(line.movesAt.low))}`
    : null
  return [line.catalogueNumber, line.category, pickup ? `collected from ${pickup}` : null, value].filter(Boolean).join(' · ')
}

/**
 * The dates are a plan, and the API refuses an impossible one at create. The
 * wording follows `domain/demo-window.ts` on the API, so the sentence a person
 * reads here is the sentence they would read from the server.
 */
export function demoWindowProblem(
  answers: Pick<Answers, 'demoDate' | 'expectedReturnDate'>,
  allowanceDays: number | null,
  today = new Date().toISOString().slice(0, 10),
): string | null {
  const { demoDate, expectedReturnDate } = answers
  if (!demoDate || !expectedReturnDate) return null
  if (demoDate < today) return 'The demo date is in the past. This is a plan for a booking that has not happened yet.'
  if (expectedReturnDate < demoDate) return 'The expected return is before the demo. It cannot come back before it goes.'
  if (allowanceDays !== null) {
    const days = daysBetween(demoDate, expectedReturnDate)
    if (days > allowanceDays) {
      return `That is ${days} days with the instrument, and this purpose allows ${allowanceDays}.`
    }
  }
  return null
}

/**
 * The plan in one line, once both ends of it exist.
 *
 * Filling in two dates produced no answer at all unless the plan broke a rule
 * — a form that only ever speaks to say no. The length is the fact both the
 * requestor and the approver are actually weighing, and neither of them was
 * being told it: "53 days" is the number, and it was nowhere on the screen
 * that asked for it.
 */
export function demoWindowSummary(
  answers: Pick<Answers, 'demoDate' | 'expectedReturnDate'>,
  allowanceDays: number | null,
): string | null {
  const { demoDate, expectedReturnDate } = answers
  if (!demoDate || !expectedReturnDate) return null
  const days = daysBetween(demoDate, expectedReturnDate)
  if (days <= 0) return null
  return allowanceDays === null
    ? `${days} days with the instrument`
    : `${days} days with the instrument · this purpose allows ${allowanceDays}`
}

export function daysBetween(from: string, to: string): number {
  return calendarDaysBetween(`${from}T00:00:00Z`, `${to}T00:00:00Z`) ?? 0
}

/**
 * One request, one pickup point: a booking is one waybill, one docket and one
 * person standing next to one box. The first line bound to a place fixes it.
 */
export function lockedPickup(lines: readonly Line[]): string | null {
  return lines[0]?.pickupKey ?? null
}

/**
 * What a catalogue row says about getting hold of one.
 *
 * Two counts sat on that row and they disagreed. `availabilityLabel` counts
 * the fleet -- "all 3 free" -- and the aside counted the nearest pickup point
 * -- "1 free" -- with nothing on the row to say which was which, so the
 * requestor read whichever number they happened to look at. Only one of them
 * answers the question being asked, and it is the near one: a unit free in
 * Gurgaon is not a unit this booking can have, because a booking collects
 * from one place.
 *
 * So: the near count leads, the place is named, and anything free elsewhere
 * is a footnote rather than a second headline.
 */
export interface Availability {
  /** Null when one can be had. The reason, when one cannot. */
  readonly refuse: string | null
  /** "3 free", for the place named below it. */
  readonly count: string
  readonly where: string
  /**
   * What booking from here would do besides move an instrument.
   *
   * Taking a unit that is standing at a customer joins the case it is already
   * on rather than opening a new one - the right rule, because the statutory
   * clock does not restart, and the largest thing the product does without
   * being asked. The first anybody heard of it was a refusal at delivery.
   */
  readonly joins: string | null
}

/**
 * Which pickup point a booking for this product would actually collect from,
 * or null when there is not one.
 *
 * The one function, because the screen had two. `add()` worked out the point
 * and returned early when there was none; the row worked out its own counts
 * separately and said nothing about having none. The two agreeing was a
 * coincidence held up by nobody changing either, and where they disagreed the
 * row invited a press that did nothing at all.
 */
export function pickupFor(
  product: Pick<ProductRow, 'pickups'>,
  lockedTo: { readonly key: string } | null,
): ProductRow['pickups'][number] | null {
  if (lockedTo) return product.pickups.find((point) => point.key === lockedTo.key) ?? null
  return product.pickups[0] ?? null
}

export function availabilityOf(
  product: Pick<ProductRow, 'pickups' | 'availabilityLabel'>,
  lockedTo: { readonly key: string; readonly label: string } | null,
): Availability {
  const blank = { count: '', where: '', joins: null }
  if (!product.pickups.length) return { ...blank, refuse: product.availabilityLabel }

  const here = pickupFor(product, lockedTo)
  if (!here) return { ...blank, refuse: `Free elsewhere, not at ${pickupName(lockedTo?.label)}` }

  const elsewhere = product.pickups
    .filter((point) => point.key !== here.key)
    .reduce((count, point) => count + point.free, 0)
  const where = pickupName(here.label, here.city)
  return {
    refuse: null,
    count: `${here.free} free`,
    where: elsewhere ? `${where} · ${elsewhere} elsewhere` : where,
    joins: here.joinsCaseRef
      ? `Joins ${here.joinsCaseRef}${here.joinsCaseOf ? ` — ${here.joinsCaseOf}'s case` : ''}`
      : null,
  }
}

/**
 * What the business's own list says about the thing, on the row where it is
 * chosen: what it is, whose division, what it moves at and at what rate. All
 * of it was held and none of it shown, so a requestor picked blind; and
 * when it was shown, the row truncated it to "56962516, all 3 free, i...".
 */
export function catalogueFacts(
  product: Pick<ProductRow, 'catalogueNumber' | 'category' | 'division' | 'movesAt' | 'hsnCode' | 'gstRate'>,
): string {
  const parts = [product.catalogueNumber]
  if (product.category) parts.push(product.category)
  if (product.division) parts.push(product.division)
  if (product.movesAt) {
    const { low, high, varies } = product.movesAt
    parts.push(varies && high ? `moves at ${inr(Number(low))}–${inr(Number(high))}` : `moves at ${inr(Number(low))}`)
  }
  if (product.hsnCode) parts.push(`HSN ${product.hsnCode}${product.gstRate ? ` · ${product.gstRate}% IGST` : ''}`)
  return parts.join(' · ')
}

/**
 * Where a fresh set of answers starts, given who is asking.
 *
 * `EMPTY` has every division field null, which is right for a desk raising a
 * booking for somebody else and wrong for a salesperson raising their own: the
 * account says LSG, the request is for them, and the form still asked -- and
 * gated Continue on the answer, with "Pick the division, it decides who
 * approves." A question the system can already answer is a question that
 * should not be asked.
 *
 * Only for a requestor raising their own. Sales Admin's first step names the
 * person, and the division follows that person, never the desk.
 */
export function initialAnswers(
  me: { readonly id: string; readonly displayName: string; readonly division: 'LSG' | 'CDG' | null } | null,
  raisingForOthers: boolean,
): Answers {
  if (raisingForOthers || !me) return EMPTY
  return {
    ...EMPTY,
    forWhom: 'me',
    forUserId: me.id,
    forName: me.displayName,
    forDivision: me.division,
    division: me.division,
  }
}

/**
 * A value that is present but cannot be what it claims to be.
 *
 * "GSTIN GSTCustomer" and "Test / 9999999999" both went through the wizard,
 * onto a request, past a review and onto an approval, because the only thing
 * checked was that a name, a city and a state were not blank. Master data's
 * own location form has checked GSTIN for fifteen characters all along; the
 * form sixty salespeople use has not.
 *
 * These are shapes, not lookups. A GSTIN that passes here can still belong to
 * nobody -- but "GSTCustomer" cannot belong to anybody, and that is the one a
 * requestor types by accident.
 */
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/
const MOBILE = /^[6-9][0-9]{9}$/
const PINCODE = /^[1-9][0-9]{5}$/

export interface FieldProblems {
  readonly gstin?: string
  readonly contactPhone?: string
  readonly pincode?: string
}

export function fieldProblems(values: {
  readonly gstin?: string | undefined
  readonly contactPhone?: string | undefined
  readonly pincode?: string | undefined
}): FieldProblems {
  const out: { gstin?: string; contactPhone?: string; pincode?: string } = {}
  const gstin = (values.gstin ?? '').trim().toUpperCase()
  const phone = (values.contactPhone ?? '').replace(/[\s-]/g, '')
  const pin = (values.pincode ?? '').trim()

  // Blank is the blocker's business, not this one's: an empty optional field
  // is not a mistake, and nagging about one is how a form learns to be ignored.
  if (gstin && !GSTIN.test(gstin)) out.gstin = 'A GSTIN is 15 characters, like 27AABCU9603R1ZM.'
  if (phone && !MOBILE.test(phone)) out.contactPhone = 'A mobile is ten digits and starts 6 to 9.'
  if (pin && !PINCODE.test(pin)) out.pincode = 'A pin code is six digits.'
  return out
}

/** Which steps have something unfinished, for the dots on the stepper. */
export function issuesFor(
  steps: readonly Step[],
  answers: Answers,
  context: Parameters<typeof blockerFor>[2] = {},
): Record<number, 'block'> {
  const out: Record<number, 'block'> = {}
  for (const step of steps) {
    if (blockerFor(step.key, answers, context)) out[step.n] = 'block'
  }
  return out
}

/**
 * The answers held while a booking is being written, and whose they are.
 *
 * They lived under one key for the whole tab, `dims.wizard`, so a persona
 * switch carried the last person's answers into the next person's booking:
 * Jorja picked "for Sheila", switched to Jairaj, and Jairaj, who is never asked
 * who a booking is for, sent Sheila's id and was refused with "Only Sales
 * Admin can raise a request on somebody else's behalf". Held now per person,
 * per persona and per draft, and dropped on a switch.
 */
export interface HeldAnswers {
  readonly owner: string
  readonly draftId: string | null
  readonly answers: Answers
}

export const HELD_PREFIX = 'dims.wizard'

export function heldKey(owner: string): string {
  return `${HELD_PREFIX}:${owner}`
}

/** Held answers that may be used here: this person, this persona, this draft. */
export function heldFor(held: HeldAnswers | null, owner: string, draftId: string | null): Answers | null {
  if (!held || held.owner !== owner || held.draftId !== draftId) return null
  return held.answers
}

/**
 * A requestor raises their own bookings, always. Whatever the held answers
 * say about "for whom", somebody without the desk's role is the owner.
 */
export function ownAnswers(
  answers: Answers,
  me: { readonly id: string; readonly displayName: string; readonly division: 'LSG' | 'CDG' | null } | null,
  raisingForOthers: boolean,
): Answers {
  if (raisingForOthers || !me) return answers
  return {
    ...answers,
    forWhom: 'me',
    forUserId: me.id,
    forName: me.displayName,
    forDivision: me.division,
    division: answers.division ?? me.division,
  }
}

/** Whether these answers name somebody other than the person raising them. */
export function forSomebodyElse(answers: Answers, meId: string | null | undefined, raisingForOthers: boolean): boolean {
  return raisingForOthers && !!answers.forUserId && answers.forUserId !== meId
}

/** A state's GST code, for its name: a draft stores the name. */
export function stateCodeOf(states: readonly StateRow[], name: string | null | undefined): string {
  if (!name) return ''
  const said = name.trim().toLowerCase()
  return states.find((one) => one.name.toLowerCase() === said)?.code ?? ''
}

/**
 * A draft, back into answers.
 *
 * "Continue" and "Clone request" both opened the wizard on whatever the tab
 * happened to hold, so a draft carried on from another tab came back blank
 * and a copy came back as the last thing written. The server holds the draft;
 * the answers are rebuilt from it.
 */
export function answersFromDraft(
  draft: Pick<
    RequestSummary,
    | 'requestorUserId'
    | 'requestor'
    | 'division'
    | 'customerId'
    | 'shipTo'
    | 'shipToPartyType'
    | 'endUserLocation'
    | 'lines'
    | 'categoryCode'
    | 'requestingFunction'
    | 'plannedDemoDate'
    | 'plannedReturnDate'
    | 'tenderNumber'
    | 'demonstrationAt'
    | 'venue'
    | 'remarks'
  >,
  states: readonly StateRow[],
  meId: string | null | undefined,
): Answers {
  const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '')
  const division = draft.division === 'LSG' || draft.division === 'CDG' ? draft.division : null
  const stateName = draft.shipTo?.state ?? ''
  return {
    ...EMPTY,
    forWhom: draft.requestorUserId && draft.requestorUserId === meId ? 'me' : 'other',
    forUserId: draft.requestorUserId,
    forName: draft.requestor,
    forDivision: division,
    division,
    customerId: draft.customerId,
    shipToName: draft.shipTo?.name ?? '',
    addressLines: draft.shipTo?.addressLines ?? '',
    city: draft.shipTo?.city ?? '',
    state: stateCodeOf(states, stateName),
    stateName,
    pincode: draft.shipTo?.pincode ?? '',
    gstin: draft.shipTo?.gstin ?? '',
    party: draft.shipToPartyType || 'Customer',
    contactName: draft.shipTo?.contactName ?? '',
    contactPhone: draft.shipTo?.contactPhone ?? '',
    endUser: draft.endUserLocation ?? '',
    lines: draft.lines
      .filter((line) => !line.struckAt)
      .map((line) => ({
        productId: line.productId,
        catalogueNumber: line.catalogueNumber,
        description: line.description,
        slotId: line.slotId,
        pickupKey: line.pickedFrom?.pickupKey ?? '',
        pickupLabel: line.pickedFrom?.pickupLabel ?? '',
      })),
    purpose: draft.categoryCode || null,
    requestingFunction: draft.requestingFunction || 'Sales',
    demoDate: day(draft.plannedDemoDate),
    expectedReturnDate: day(draft.plannedReturnDate),
    tenderNumber: draft.tenderNumber ?? '',
    demonstrationAt: draft.demonstrationAt ? draft.demonstrationAt.slice(0, 16) : '',
    venue: draft.venue ?? '',
    remarks: draft.remarks ?? '',
  }
}

/** Whether the address typed differs from the one the draft points at. */
export function addressChanged(answers: Answers, shipTo: RequestSummary['shipTo']): boolean {
  if (!shipTo) return true
  const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()
  return !(
    same(answers.shipToName, shipTo.name) &&
    same(answers.addressLines || answers.city, shipTo.addressLines) &&
    same(answers.city, shipTo.city) &&
    same(answers.stateName, shipTo.state) &&
    same(answers.pincode, shipTo.pincode) &&
    same(answers.gstin, shipTo.gstin) &&
    same(answers.contactName, shipTo.contactName) &&
    same(answers.contactPhone, shipTo.contactPhone)
  )
}

/** What a change to a draft sends: everything but who it is for, which is settled. */
export function editBody(answers: Answers): Record<string, unknown> {
  const body = createBody(answers, false)
  delete body['requestorUserId']
  return body
}

/**
 * What the API is given at create. Assembled here so one place knows the shape.
 *
 * Who it is for goes only when the desk raises it for somebody else: the API
 * refuses it from anybody else, and a requestor's own id adds nothing.
 */
export function createBody(answers: Answers, forOther: boolean): Record<string, unknown> {
  const at = (date: string) => new Date(`${date}T12:00:00`).toISOString()
  return {
    categoryCode: answers.purpose,
    division: answers.division,
    requestingFunction: answers.requestingFunction,
    customerId: answers.customerId,
    shipToPartyType: answers.party,
    endUserLocation: answers.endUser || null,
    remarks: answers.remarks || null,
    ...(answers.demoDate ? { demoDate: at(answers.demoDate) } : {}),
    ...(answers.expectedReturnDate ? { expectedReturnDate: at(answers.expectedReturnDate) } : {}),
    ...(forOther && answers.forUserId ? { requestorUserId: answers.forUserId } : {}),
    ...(answers.purpose === 'H'
      ? {
          tenderNumber: answers.tenderNumber.trim() || null,
          demonstrationAt: answers.demonstrationAt ? new Date(answers.demonstrationAt).toISOString() : null,
          venue: answers.venue.trim() || null,
        }
      : {}),
    lines: answers.lines.map((line) => ({
      productId: line.productId,
      quantityRequested: 1,
      preferredAssetId: line.slotId,
    })),
  }
}

/** The address the booking ships to, created before the request points at it. */
/**
 * The state's name, for its GST code.
 *
 * Two things are called "state" and only one of them may be sent: the code is
 * the identifier the catalogue and the ranking run against, and the name is
 * what prints on the challan and what the API is given -- it stores the name
 * and derives the code back off it. A ship-to built from the code alone was
 * refused with `"27" is not a state DIMS recognises`, three steps after the
 * mistake was made.
 */
export function stateNameOf(states: readonly StateRow[], code: string | null | undefined): string {
  if (!code) return ''
  return states.find((one) => one.code === code)?.name ?? ''
}

export function shipToBody(answers: Answers): Record<string, unknown> {
  return {
    customerId: answers.customerId,
    partyType: answers.party,
    name: answers.shipToName.trim(),
    addressLines: answers.addressLines.trim() || answers.city.trim(),
    city: answers.city.trim(),
    state: answers.stateName.trim(),
    pincode: answers.pincode.trim() || null,
    // What is typed here wins over the master, always.
    gstin: answers.gstin.trim() || null,
    contactName: answers.contactName.trim() || null,
    contactPhone: answers.contactPhone.trim() || null,
  }
}

/**
 * What the Papers step will ask for, in one line.
 *
 * The purpose step used to carry the whole list with an Attach button beside
 * each paper, and the Papers step carried the identical list again — two
 * steps, one job, and a requestor who attached everything on Purpose then met
 * it all a second time. Choosing a purpose still has to say what it commits
 * you to, so the names stay; the buttons are the next step's.
 *
 * Capped, because a screen string is ninety characters and three paper labels
 * are longer than that. The names lead and the count carries the rest, which
 * is the same shape the request rows use for their lines.
 */
export function papersNeededLine(
  wanted: readonly { readonly label: string; readonly isMandatory: boolean }[],
): string | null {
  const needed = wanted.filter((one) => one.isMandatory).map((one) => one.label)
  if (!needed.length) return null

  const shown: string[] = []
  let width = 0
  for (const label of needed) {
    if (width + label.length > 58) break
    shown.push(label)
    width += label.length + 2
  }
  if (!shown.length) shown.push(needed[0]!)

  const rest = needed.length - shown.length
  const names = shown.join(', ').toLowerCase()
  return rest ? `Needs the ${names}, and ${rest} more.` : `Needs the ${names}.`
}
