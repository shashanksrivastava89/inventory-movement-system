/**
 * The review, as four answers and one refusal.
 *
 * This is the one human gate before an approval that draws a statutory
 * document, so the screen it feeds has to be calm and it has to be honest.
 * Calm means the reviewer is asked four questions, not thirty; honest means
 * the reason the green button is off is the sentence the server would answer
 * with, in the order the server's own guards fire.
 *
 * Pure, and here rather than in the screen, for three reasons:
 *
 *  - the request lifecycle lives in statuses, and a screen that writes a list
 *    of statuses grows a second state machine beside the real one;
 *  - "is this ready to pass" is the same question the API asks in
 *    `VALIDATE_AND_RESERVE` and `ROUTE_FOR_APPROVAL`, so the two must not
 *    drift, and a test is the only thing that keeps them together;
 *  - a rate typed on screen resolves a gap the panel still reports, and that
 *    arithmetic is exactly the kind that is wrong in a JSX expression.
 *
 * On the long sentence below: `RATES_MISSING` is the API's own refusal, word
 * for word. Nothing here improves on a server sentence by shortening it, and
 * a reviewer who is stopped deserves the reason they would have been given
 * had they pressed the button anyway.
 */

import type { AvailabilityUnit, RequestDetail, RequestSummary, ReviewPanel } from '../api/client'
import { paths } from '../app/routes'
import { inr, relativeTime } from '../lib/format'
import { oneThingForRequest } from './oneThing'
import { count } from './today'
import type { Tone } from '../ui/Row'
import { REQUEST_DECIDING, type RequestStatus } from './journey/status'

export type PanelLine = ReviewPanel['lines'][number]

/** What this screen may do with the request in front of it. */
export type Stance = 'judge' | 'withApprover' | 'settled'

/** Statuses where the decision has left the desk and sits with an approver. */

export function stanceOf(status: string): Stance {
  if (status === 'SUBMITTED') return 'judge'
  if (REQUEST_DECIDING.includes(status as RequestStatus)) return 'withApprover'
  return 'settled'
}

/**
 * A request whose leg exists is a case now, and the case is where it lives.
 *
 * It used to read `demoCaseId` alone, on the reasoning that approval is what
 * sets it. That is true of a first booking and false of an onward one, which
 * carries its case from the moment it is raised — so every onward booking was
 * bounced to the case before anybody could review it, and none ever could be.
 * The leg exists once the request is approved; until then it is a request.
 */
export function caseRedirect(request: { readonly demoCaseId: string | null; readonly status: string }): string | null {
  if (!request.demoCaseId) return null
  return request.status === 'APPROVED' || request.status === 'FULFILLED' ? paths.case(request.demoCaseId) : null
}

// ---- the words at the top ---------------------------------------------------

export function eyebrowOf(request: RequestSummary): string {
  return [request.requestRef, request.categoryName, request.division].filter(Boolean).join(' · ')
}

export function headline(request: RequestSummary): string {
  const first = request.lines[0]
  if (!first) return request.requestRef
  const more = request.lines.length - 1
  return more > 0 ? `${first.description} + ${more} more` : first.description
}

/** One sentence saying where this request stands. Never two. */
export function stateSentence(request: RequestDetail, now: Date = new Date()): string {
  const when = relativeTime(request.submittedAt ?? request.createdAt, now)
  const sent = when ? ` · sent ${when}` : ''

  switch (stanceOf(request.status)) {
    /*
     * Who it is from, and when. Where it is going used to be in this sentence
     * too — it is now the right-hand end of the itinerary on the card below,
     * at four times the size, so saying it here as well made the heading and
     * the card compete to be read first.
     */
    case 'judge':
      return `From ${request.requestor}${sent}.`
    case 'withApprover':
      return `With ${request.approver ?? 'the approver'}${sent}.`
    default:
      return `${oneThingForRequest(request, 'SALES_ADMIN', now).text}${sent}.`
  }
}

// ---- who signs it -----------------------------------------------------------

export function passLabel(approver: string | null): string {
  return approver ? `Pass — send to ${approver}` : 'Pass — send for approval'
}

export function passDoes(approver: string | null): string {
  return approver ? `Awards the units and sends it to ${approver}.` : 'Awards the units and sends it for approval.'
}

// ---- the drafts a reviewer builds -------------------------------------------

export interface RateEdit {
  readonly hsnCode: string
  readonly gstRate: string
  readonly reason: string
}

export interface PickupDraft {
  readonly boxCount: string
  readonly approxWeightKg: string
  readonly dispatchMode: string
  readonly contactName: string
  readonly contactPhone: string
  /** Where the docket reaches whoever hands it over. Not counted on the tile: the docket has a fallback. */
  readonly contactEmail: string
}

export const NO_RATE: RateEdit = { hsnCode: '', gstRate: '', reason: '' }

export const NO_PICKUP: PickupDraft = {
  boxCount: '',
  approxWeightKg: '',
  dispatchMode: '',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
}

/** Prefilled from what was reviewed before, else from the product master. */
export function seedRates(panel: ReviewPanel): Record<string, RateEdit> {
  const seeded: Record<string, RateEdit> = {}
  for (const line of panel.lines) {
    const source = line.reviewed ?? line.master
    seeded[line.lineId] = {
      hsnCode: source.hsnCode ?? '',
      gstRate: source.gstRate ?? '',
      reason: line.reviewed?.reason ?? '',
    }
  }
  return seeded
}

/**
 * The pickup mode is deliberately left empty rather than defaulted to air: it
 * prints on the form somebody sends a carrier, and a silent default is a
 * decision nobody made.
 */
export function seedPickup(panel: ReviewPanel): PickupDraft {
  return {
    boxCount: panel.pickup.boxCount === null ? '' : String(panel.pickup.boxCount),
    approxWeightKg: panel.pickup.approxWeightKg === null ? '' : String(panel.pickup.approxWeightKg),
    dispatchMode: panel.pickup.dispatchMode ?? '',
    contactName: panel.pickup.pickupContactName ?? panel.pickupDefault.contactName ?? '',
    contactPhone: panel.pickup.pickupContactPhone ?? panel.pickupDefault.contactPhone ?? '',
    // The holder's, on an onward booking; the demo room's, on a first one.
    contactEmail: panel.pickup.pickupContactEmail ?? panel.pickupDefault.contactEmail ?? '',
  }
}

// ---- the lines ---------------------------------------------------------------

/** A struck line lost its unit to another booking and can never get one back. */
export function liveLines(panel: ReviewPanel): PanelLine[] {
  return panel.lines.filter((line) => !line.struckAt)
}

export function unresolvedLines(panel: ReviewPanel, swaps: Readonly<Record<string, unknown>>): PanelLine[] {
  return liveLines(panel).filter((line) => !line.unit && !swaps[line.lineId])
}

/** The first line nothing is bound to — the lot to look in for free stock. */
export function lotToCheck(panel: ReviewPanel, swaps: Readonly<Record<string, unknown>>): string | null {
  return unresolvedLines(panel, swaps)[0]?.catalogueNumber ?? null
}

// ---- the rates ---------------------------------------------------------------

function trimmed(value: string | null | undefined): string {
  return (value ?? '').trim()
}

function sameRate(typed: string, master: string | null): boolean {
  const a = trimmed(typed)
  const b = trimmed(master)
  if (!a || !b) return a === b
  return Number(a) === Number(b)
}

/** What will print for this line, with anything typed on screen winning. */
export function effectiveRate(line: PanelLine, edit: RateEdit | undefined): { hsnCode: string; gstRate: string } {
  if (edit) return { hsnCode: trimmed(edit.hsnCode), gstRate: trimmed(edit.gstRate) }
  const source = line.reviewed ?? line.master
  return { hsnCode: trimmed(source.hsnCode), gstRate: trimmed(source.gstRate) }
}

/** Changed from the master is what makes a reason required — not changed at all. */
export function rateChanged(line: PanelLine, edit: RateEdit | undefined): boolean {
  if (!edit) return false
  return trimmed(edit.hsnCode) !== trimmed(line.master.hsnCode) || !sameRate(edit.gstRate, line.master.gstRate)
}

/** Catalogue numbers still without both an HSN code and a GST rate. */
export function ratesMissing(panel: ReviewPanel, rates: Readonly<Record<string, RateEdit>>): string[] {
  return liveLines(panel)
    .filter((line) => {
      const rate = effectiveRate(line, rates[line.lineId])
      return !rate.hsnCode || !rate.gstRate
    })
    .map((line) => line.catalogueNumber)
}

export function reasonMissing(panel: ReviewPanel, rates: Readonly<Record<string, RateEdit>>): boolean {
  return liveLines(panel).some((line) => {
    const edit = rates[line.lineId]
    return rateChanged(line, edit) && !trimmed(edit?.reason)
  })
}

/**
 * Only the lines whose rate actually differs from the master, or whose master
 * had nothing to offer. Sending back a value the master already holds would
 * record an override nobody made.
 */
export function ratesToSend(
  panel: ReviewPanel,
  rates: Readonly<Record<string, RateEdit>>,
): { lineId: string; hsnCode: string; gstRate: number; reason?: string }[] {
  const rows: { lineId: string; hsnCode: string; gstRate: number; reason?: string }[] = []
  for (const line of liveLines(panel)) {
    const edit = rates[line.lineId]
    if (!edit) continue
    const hsnCode = trimmed(edit.hsnCode)
    const gstRate = trimmed(edit.gstRate)
    if (!hsnCode || !gstRate || Number.isNaN(Number(gstRate))) continue
    const masterComplete = !!trimmed(line.master.hsnCode) && !!trimmed(line.master.gstRate)
    if (masterComplete && !rateChanged(line, edit)) continue
    const reason = trimmed(edit.reason)
    rows.push({ lineId: line.lineId, hsnCode, gstRate: Number(gstRate), ...(reason ? { reason } : {}) })
  }
  return rows
}

// ---- the papers --------------------------------------------------------------

/**
 * Every paper the API has to be told was read: the ones opened in this sitting
 * and the ones a previous sitting already recorded. The transition refuses
 * unless every attachment on file is in this list.
 */
export function validatedIds(request: RequestDetail, opened: ReadonlySet<string>): string[] {
  return request.attachments.filter((paper) => paper.validatedAt || opened.has(paper.id)).map((paper) => paper.id)
}

export function paperOpened(paper: { id: string; validatedAt: string | null }, opened: ReadonlySet<string>): boolean {
  return Boolean(paper.validatedAt) || opened.has(paper.id)
}

// ---- the pickup --------------------------------------------------------------

export function pickupToSend(draft: PickupDraft): Record<string, unknown> {
  return {
    ...(trimmed(draft.boxCount) ? { boxCount: Number(draft.boxCount) } : {}),
    ...(trimmed(draft.approxWeightKg) ? { approxWeightKg: Number(draft.approxWeightKg) } : {}),
    ...(draft.dispatchMode ? { dispatchMode: draft.dispatchMode } : {}),
    pickupContactName: draft.contactName,
    pickupContactPhone: draft.contactPhone,
    pickupContactEmail: draft.contactEmail,
  }
}

// ---- the four tiles ----------------------------------------------------------

export type TileKey = 'papers' | 'units' | 'rates' | 'pickup'

export interface TileState {
  readonly key: TileKey
  readonly title: string
  readonly done: number
  readonly total: number
  readonly tone: Tone
  /** One computed sentence. What is in it, or what would be. */
  readonly detail: string
}

export function papersTile(request: RequestDetail, opened: ReadonlySet<string>): TileState {
  const total = request.attachments.length
  const done = validatedIds(request, opened).length
  const missing = request.missingDocuments
  const left = total - done

  const detail = missing.length
    ? missing.length === 1
      ? `${missing[0]?.label ?? 'A paper'} was never attached.`
      : `${count(missing.length, 'paper', 'papers')} were never attached.`
    : total === 0
      ? 'Nothing was required for this purpose.'
      : left === 0
        ? 'Every paper is opened.'
        : `${count(left, 'paper', 'papers')} still to open.`

  return {
    key: 'papers',
    title: 'Papers',
    done,
    total,
    tone: missing.length ? 'red' : left === 0 ? 'green' : 'yellow',
    detail,
  }
}

export function unitsTile(panel: ReviewPanel, swaps: Readonly<Record<string, unknown>>): TileState {
  const live = liveLines(panel)
  const unresolved = unresolvedLines(panel, swaps)
  const contended = live.find((line) => line.contention.length > 0)

  const detail = unresolved.length
    ? unresolved.length === 1
      ? `No unit for ${unresolved[0]?.catalogueNumber ?? 'this line'}.`
      : `${count(unresolved.length, 'line', 'lines')} have no unit.`
    : contended
      ? `${contended.catalogueNumber} is also asked for by ${contended.contention[0]?.requestRef ?? 'another booking'}.`
      : live.length === 0
        ? 'Every line lost its unit to another booking.'
        : 'Every line has a unit.'

  return {
    key: 'units',
    title: 'Units',
    done: live.length - unresolved.length,
    total: live.length,
    tone: unresolved.length ? 'red' : contended ? 'yellow' : 'green',
    detail,
  }
}

export function ratesTile(panel: ReviewPanel, rates: Readonly<Record<string, RateEdit>>): TileState {
  const live = liveLines(panel)
  const missing = ratesMissing(panel, rates)
  const readiness = readinessProblem(panel.readiness)
  const noReason = reasonMissing(panel, rates)

  const detail = missing.length
    ? missing.length === 1
      ? `${missing[0] ?? 'One line'} has no HSN code or GST rate.`
      : `${count(missing.length, 'line', 'lines')} have no HSN code or GST rate.`
    : readiness
      ? readiness
      : noReason
        ? SAY_WHY
        : 'HSN and GST on every line.'

  return {
    key: 'rates',
    title: 'Rates',
    done: live.length - missing.length,
    total: live.length,
    tone: missing.length || readiness || noReason ? 'red' : 'green',
    detail,
  }
}

const PICKUP_FIELDS = 5

export function pickupTile(draft: PickupDraft): TileState {
  const answers = [
    draft.boxCount,
    draft.approxWeightKg,
    draft.dispatchMode,
    draft.contactName,
    draft.contactPhone,
  ].map(trimmed)
  const done = answers.filter(Boolean).length

  const said = [
    trimmed(draft.boxCount) ? `${trimmed(draft.boxCount)} boxes` : '',
    trimmed(draft.approxWeightKg) ? `${trimmed(draft.approxWeightKg)} kg` : '',
    draft.dispatchMode ? draft.dispatchMode.toLowerCase() : '',
    trimmed(draft.contactName),
  ].filter(Boolean)

  // Part-answered, the useful half is what is still missing: "Murugan." on
  // its own reads like a fragment of a sentence nobody finished.
  const gaps = [
    trimmed(draft.boxCount) ? '' : 'boxes',
    trimmed(draft.approxWeightKg) ? '' : 'weight',
    draft.dispatchMode ? '' : 'air or road',
    trimmed(draft.contactName) ? '' : 'who to ask for',
    trimmed(draft.contactPhone) ? '' : 'their mobile',
  ].filter(Boolean)

  return {
    key: 'pickup',
    title: 'Pickup',
    done,
    total: PICKUP_FIELDS,
    tone: done === PICKUP_FIELDS ? 'green' : 'grey',
    detail:
      gaps.length === 0
        ? `${said.join(' · ')}.`
        : done === 0
          ? 'Boxes, weight, air or road, and who to ask for.'
          : `Still to answer: ${gaps.join(', ')}.`,
  }
}

/** The tile the reviewer has not finished with, so the screen opens on the work. */
export function firstOpen(tiles: readonly TileState[]): TileKey {
  return tiles.find((tile) => tile.key !== 'pickup' && tile.tone !== 'green')?.key ?? 'pickup'
}

// ---- the refusal --------------------------------------------------------------

/** The reviewer's own gate: opening a paper is the acknowledgement. */
export const PAPERS_UNOPENED = 'Open every paper first.'

/** The API's own sentences, word for word. Never reworded, never shortened. */
export const NO_UNIT = 'A unit has to be reserved for this request first.'
export const RATES_MISSING =
  'Every line needs an HSN code and GST rate before this can go for approval — the challan is drawn the moment it is approved.'
export const SAY_WHY = 'Say why the rate differs from the master.'
export const REJECT_NEEDS_REASON = 'A reason is required so the requestor knows what to change.'

/** The three challan gates the approval will run, in the order it runs them. */
export function readinessProblem(readiness: ReviewPanel['readiness']): string | null {
  if (!readiness.placeOfSupplyDerivable) {
    return 'Place of supply cannot be derived without a state on the ship-to address.'
  }
  if (!readiness.issuerGstinResolved) return 'The issuing entity has no GSTIN on file.'
  if (!readiness.templateActive) return 'No active challan template is configured.'
  return null
}

/** Which tile a wall belongs to, so a reader can go straight to it. */
export type WallTile = 'papers' | 'units' | 'rates' | 'readiness'

export interface Wall {
  readonly tile: WallTile
  readonly says: string
}

export interface PassInput {
  readonly request: RequestDetail
  readonly panel: ReviewPanel
  readonly opened: ReadonlySet<string>
  readonly swaps: Readonly<Record<string, unknown>>
  readonly rates: Readonly<Record<string, RateEdit>>
}

/**
 * Everything standing between this request and an approver.
 *
 * It used to be one at a time, in the order the server's guards fire, on the
 * theory that clearing the one on screen is always progress. It is — but the
 * tiles above the button were already showing all four states, so the sentence
 * beside it was quietly narrower than the screen it sat on, and a reviewer
 * discovered the walls one at a time by repeatedly pressing a button that
 * repeatedly refused. Four rounds of that on REQ-2026-00033.
 *
 * The order is still the server's, because the first one is still the one to
 * clear first and the button still names it. The rest are listed under it.
 */
export function passWalls(input: PassInput): Wall[] {
  const walls: Wall[] = []
  if (validatedIds(input.request, input.opened).length < input.request.attachments.length) {
    walls.push({ tile: 'papers', says: PAPERS_UNOPENED })
  }
  if (unresolvedLines(input.panel, input.swaps).length) walls.push({ tile: 'units', says: NO_UNIT })
  if (ratesMissing(input.panel, input.rates).length) walls.push({ tile: 'rates', says: RATES_MISSING })
  const readiness = readinessProblem(input.panel.readiness)
  if (readiness) walls.push({ tile: 'readiness', says: readiness })
  if (reasonMissing(input.panel, input.rates)) walls.push({ tile: 'rates', says: SAY_WHY })
  return walls
}

/**
 * The first wall, which is the one the button names.
 *
 * Kept because the button can only say one thing, and the server refuses in
 * this order — so this is the one that has to go first whatever else is true.
 */
export function passReason(input: PassInput): string | null {
  return passWalls(input)[0]?.says ?? null
}

// ---- picking a different unit --------------------------------------------------

export interface UnitChoice {
  readonly value: string
  readonly label: string
  readonly sub: string | undefined
  readonly disabled: boolean
}

/**
 * What a unit moves at, as the challan would print it: the list's Value for
 * Movement, else its book value -- `resolveValuation`'s order on the API.
 */
export function movesAtWords(unit: Pick<AvailabilityUnit, 'valueForMovement' | 'netBookValue'>): string | null {
  const value = Number(unit.valueForMovement ?? unit.netBookValue)
  return Number.isFinite(value) ? `moves at ${inr(value)}` : null
}

/**
 * The lot, with the ones that cannot be had disabled and saying why -- and what
 * each moves at (29-Sep-2026: "Pick a different unit -> add movement value in
 * this pop-up"), because two units of one catalogue number need not agree.
 */
export function unitChoices(units: readonly AvailabilityUnit[]): UnitChoice[] {
  return units.map((unit) => ({
    value: unit.assetId,
    label: `${unit.unit} · ${unit.location}`,
    sub: [movesAtWords(unit), unit.why].filter(Boolean).join(' · ') || undefined,
    disabled: unit.status !== 'AVAILABLE',
  }))
}

export interface UnitSwap {
  readonly assetId: string
  readonly serialNumber: string
  readonly location: string
}

export function swapsToSend(swaps: Readonly<Record<string, UnitSwap>>): { lineId: string; assetId: string }[] {
  return Object.entries(swaps).map(([lineId, swap]) => ({ lineId, assetId: swap.assetId }))
}

/** Where the unit on this line is standing, as one phrase. */
export function unitPhrase(unit: NonNullable<PanelLine['unit']>): string {
  const where = [unit.place, unit.city].filter(Boolean).join(', ')
  return where ? `${unit.serialNumber} · ${where}` : unit.serialNumber
}

/**
 * Why there is nothing to pick, when there is nothing to pick.
 *
 * "Pick a different unit" opened a sheet whose only option was disabled, with
 * a verb reading "Use this unit". A dead end, and worse: the page never said
 * *why* — that the only unit of this product is out on somebody else's case —
 * or what the reviewer should do about it. Jorja's answer was to close the
 * sheet and press the green button again.
 *
 * Null when at least one unit can be had, so the picker stays a picker.
 */
export function noUnitLine(units: readonly AvailabilityUnit[]): string | null {
  if (!units.length) return 'No unit of this product exists in the register.'
  const free = units.filter((unit) => unit.status === 'AVAILABLE')
  if (free.length) return null

  /*
   * The server already writes the reason a unit cannot be had — "In use on
   * CASE-2026-0016. It comes free when the holder says the demo is finished" —
   * and it is the most useful sentence on the screen. Repeated verbatim,
   * because rewording it makes this page and the refusal disagree.
   */
  const one = units.length === 1 ? units[0] : null
  if (one?.why) return `The only unit is not free. ${one.why}`
  return units.length === 1
    ? 'The only unit is not free.'
    : `None of the ${units.length} units is free.`
}
