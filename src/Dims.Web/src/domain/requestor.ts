/**
 * The requestor's world, in four piles and two words.
 *
 * A salesperson has two process words — Forward and Return — and every screen
 * on their side is written in them. No leg status, no case reference, no
 * challan number: those are the desk's vocabulary, and a booking that shows
 * them makes somebody ask what a word means instead of what to do.
 *
 * So this is where the twenty-odd statuses are turned into the four answers a
 * person actually wants:
 *
 *   Needs you          something will not move until you do it
 *   With Sales Admin   somebody else has it, and who
 *   Out with you       it is at the customer and the clock is running
 *   Done               it is over
 *
 * Pure, and here rather than in the screen, for the same reason `today.ts` is:
 * a screen that carries its own list of statuses grows a second state machine,
 * and the two disagree within a month.
 */

import type { CaseLegRow, CaseSummary, RequestSummary } from '../api/client'
import type { IconName } from '../ui/Icon'
import { paths } from '../app/routes'
import { formatDate } from '../lib/format'
import { legsOf, liveLeg } from './journey/legs'
import { owedInWords, stillOwedByHolder } from './journey/owed'
import { oneThingForRequest, type OneThingChip } from './oneThing'
import { cardOf, requesterNext } from './requester-home'
import { waitsOnTheHolder } from './desk'
import { latestOf } from './sort'
import { buildRail, type RailNode, type RailStop } from './journey/rail'
import { railForRequest } from './journey/stations'
import { arrivalExpected, elapsedDays, howLong } from './journey/time'
import { firstNameOf, shortPlaceName } from './journey/names'
import { look, placeOfLeg, placeRole, startWorthSaying, type Facing, type Place } from './place'
import {
  isAtCustomer,
  isCaseShut,
  isHomeward,
  isOnTheDesk,
  phaseOf,
  REQUEST_DECIDING,
  REQUEST_WITHDRAWABLE,
  type RequestStatus,
} from './journey/status'

/**
 * Whether the case a booking names is telling this booking's story yet.
 *
 * Only once it is approved. Before that, a booking has no movement of its own
 * -- and an onward booking names its case from the moment it is raised, so it
 * was being read off the movement before it: REQ-2026-00024, waiting on its
 * approver on UAT, said "On its way back to Chennai" and offered the previous
 * booking's acts. Declined or withdrawn, the booking's own status is the
 * whole story too.
 */
export function caseSpeaksFor(request: Pick<RequestSummary, 'status'>): boolean {
  return request.status === 'APPROVED' || request.status === 'FULFILLED'
}
import { ENDINGS, type Ending, type EndingPile } from './today'
import { stageOfLeg as factsOfLeg, stageOfRequest as factsOfRequest, type StageFacts } from './stage'

/**
 * `refused` is its own pile because "Done" was two shelves.
 *
 * Eleven done, seven of them declined or withdrawn: a booking that never
 * happened is not the same thing as an instrument that came back, and a
 * requestor scanning the tile learns nothing from a number that adds them
 * together. Same reason `drafts` was taken out of "Needs you".
 */
export type RequestorBucket = 'needsYou' | 'withSalesAdmin' | 'outWithYou' | 'done' | 'drafts' | 'refused'

/** What a row contributes to its pile's one sentence. */
export type Tally =
  | 'draft'
  | 'sentBack'
  | 'travelling'
  | 'confirm'
  | 'install'
  | 'overdue'
  | 'checking'
  | 'approving'
  | 'packing'
  | 'returning'
  | 'onDemo'
  | 'home'
  | 'onward'
  | 'refused'
  /** The carrier is booked and the papers are with them: theirs to hand over. */
  | 'handOver'
  /** On its way to them from another customer, rather than from Chennai. */
  | 'collecting'
  /** Installed, the demo over, and nobody has recorded it coming out. */
  | 'deInstall'
  /** A return paper the purpose needs, which is theirs to send. */
  | 'papers'

/**
 * Where a booking has got to, in the requester's own words: the one select
 * under the tiles (`?stage=`), in the order a booking meets them.
 *
 * The desk's stages are the desk's work -- "Docket to send" -- and a
 * salesperson has none of it. Theirs are the acts that are theirs (confirm it
 * arrived, record the installation, record the de-installation, send a paper,
 * hand it to the carrier) and the waits between them, and no word here is a
 * leg status, a challan or a case (the Forward and Return rule).
 */
export const REQUESTOR_STAGES = [
  'Half-written',
  'Sent back to you',
  'With the FAS reviewer',
  'With Sales Admin',
  'Waiting for a free unit',
  'With the approver',
  'Being packed at Chennai',
  'Being collected',
  'On its way to you',
  'To confirm it arrived',
  'To record the installation',
  'On demo',
  'Near the end of the demo window',
  'Past the demo window',
  'To record the de-installation',
  'Papers to send',
  'Finished, with Sales Admin',
  'Pickup being arranged',
  'To hand to the carrier',
  'On its way back',
  'Back at Chennai',
  'Sent on to another customer',
  'Withdrawn',
  'Declined',
] as const

export type RequestorStage = (typeof REQUESTOR_STAGES)[number]

/** The heading each stage sits under in the select: five short lists rather than one long one. */
function requestorStageGroup(stage: RequestorStage): string {
  const at = REQUESTOR_STAGES.indexOf(stage)
  if (at < REQUESTOR_STAGES.indexOf('Being packed at Chennai')) return 'Being booked'
  if (at < REQUESTOR_STAGES.indexOf('To record the installation')) return 'On its way to you'
  if (at < REQUESTOR_STAGES.indexOf('To record the de-installation')) return 'With you'
  if (at < REQUESTOR_STAGES.indexOf('Back at Chennai')) return 'Coming back'
  return 'Finished'
}

/** The stage select's choices: only the stages in front of it, in order, each with how many. */
export function requestorStageChoices(
  rows: readonly { readonly stage: RequestorStage }[],
): { value: string; label: string; group: string }[] {
  const counted = new Map<RequestorStage, number>()
  for (const row of rows) counted.set(row.stage, (counted.get(row.stage) ?? 0) + 1)
  return REQUESTOR_STAGES.filter((stage) => counted.has(stage)).map((stage) => ({
    value: stage,
    label: `${stage} (${counted.get(stage) ?? 0})`,
    group: requestorStageGroup(stage),
  }))
}

export interface RequestorItem {
  readonly key: string
  readonly bucket: RequestorBucket
  readonly tally: Tally
  /** Where it has got to, in their words. See `REQUESTOR_STAGES`. */
  readonly stage: RequestorStage
  /** Finished, and how; or still going. The tiles over All requests. */
  readonly ending: Ending
  readonly href: string
  /** Whose initials head the row: whoever is holding it up. */
  readonly who: string
  readonly title: string
  /** Where it is, in words. The requestor's side says it too. */
  readonly status: string
  /** The same, as the state cue draws it. */
  readonly place: Place
  /**
   * The city, on its own rather than as the first segment of the identity
   * line. A place is one of the two things a logistics queue is read for, and
   * it was arriving as one more middot-separated string among four. The row
   * draws it with a pin; see `ui/Cues.tsx`.
   */
  readonly where: string | null
  /** Where the movement started, when it is under way. See `ui/Cues.tsx`. */
  readonly from: string | null
  /**
   * Whether that city is where it is, or where it is going.
   *
   * "Being packed · Jodhpur" is a destination and "Free to move · Hyderabad" is
   * where it stands, and until the row said which, a reader had to know the
   * status vocabulary to tell them apart.
   */
  readonly facing: Facing
  readonly identity: string
  readonly chip: OneThingChip
  readonly requestId: string | null
  readonly caseId: string | null
  /** The promise, once installation has made one. */
  readonly backBy: string | null
  /** When this booking was first typed. An abandoned draft's age is the point of it. */
  readonly createdAt: string | null
  /** When anything last happened to the booking or to its case. */
  readonly lastActivityAt: string | null
  /** Lower sorts first. */
  readonly urgency: number
  /** The grid's columns: their own reference, what it is for, whose it is going to. */
  readonly ref: string
  readonly purpose: string
  readonly customer: string | null
  /** "back by 03-Oct-2026", "sent 3 days ago", "not sent yet". */
  readonly stamp: string
  /**
   * Where it is in the journey, in the words every screen says (28-Sep): the
   * requester's home reads its tiles and its cards off this. See `stage.ts`.
   */
  readonly facts: StageFacts
  /** The movement the facts are about, where there is one: a card's facts line reads it. */
  readonly leg: CaseLegRow | null
  /** The day it was asked for, the purpose's days, for a card's header strip. */
  readonly allowanceDays: number | null
}

/** The purpose's allowance, by the name the case and the request both carry. */
export interface Allowance {
  readonly name: string
  readonly legMaxDurationDays: number | null
}

export interface RequestorInput {
  readonly requests: readonly RequestSummary[]
  readonly cases: readonly CaseSummary[]
  readonly allowances?: readonly Allowance[] | undefined
  readonly now?: Date | undefined
}

// ---- small words ---------------------------------------------------------------

const days = elapsedDays

function allowanceFor(name: string, allowances: readonly Allowance[] | undefined): number | null {
  return allowances?.find((one) => one.name === name)?.legMaxDurationDays ?? null
}

// ---- what a row says ------------------------------------------------------------

interface Verdict {
  readonly bucket: RequestorBucket
  readonly tally: Tally
  readonly stage: RequestorStage
  readonly chip: OneThingChip
  readonly who: string | null
}

function chip(text: string, tone: OneThingChip['tone'], icon: OneThingChip['icon']): OneThingChip {
  return { text, tone, icon }
}

/** A booking nobody has turned into a movement yet. */
function verdictForRequest(request: RequestSummary, now: Date): Verdict {
  const since = howLong(request.submittedAt ?? request.createdAt, now)

  switch (request.status) {
    /**
     * A draft is not the process waiting on somebody; it is a form that was
     * abandoned. Six of Arjun's sat in the most urgent pile above the one thing
     * that actually needed him, three of them addressed to the warehouse a
     * submit would refuse. They get a quiet pile of their own, with their age.
     */
    case 'DRAFT':
      return {
        bucket: 'drafts',
        tally: 'draft',
        stage: 'Half-written',
        chip: chip(since ? `half-written · ${since}` : 'half-written', 'grey', 'pen'),
        who: null,
      }
    case 'REJECTED':
      return {
        bucket: 'refused',
        tally: 'refused',
        stage: 'Declined',
        chip: chip('declined', 'red', 'x'),
        who: request.approver,
      }
    /*
     * Sent back to be changed. Theirs to do, so it goes where their work is
     * — not with the drafts, which are abandoned forms, and not with Sales
     * Admin, who is waiting on them.
     */
    case 'RETURNED':
      return {
        bucket: 'needsYou',
        tally: 'sentBack',
        stage: 'Sent back to you',
        chip: chip('sent back · change it', 'yellow', 'bang'),
        who: null,
      }
    case 'IN_REVIEW': {
      const reviewer = request.currentStep?.names ?? 'the FAS reviewer'
      return {
        bucket: 'withSalesAdmin',
        tally: 'checking',
        stage: 'With the FAS reviewer',
        chip: chip(since ? `with ${reviewer} · ${since}` : `with ${reviewer}`, 'blue', 'clock'),
        who: reviewer,
      }
    }
    case 'WITHDRAWN':
      return { bucket: 'refused', tally: 'refused', stage: 'Withdrawn', chip: chip('withdrawn', 'grey', 'x'), who: null }
    case 'AWAITING_STOCK':
      return {
        bucket: 'withSalesAdmin',
        tally: 'checking',
        stage: 'Waiting for a free unit',
        chip: chip('waiting for a free unit', 'grey', 'clock'),
        who: request.heldBy,
      }
    case 'SUBMITTED': {
      const desk = request.heldBy ?? 'Sales Admin'
      return {
        bucket: 'withSalesAdmin',
        tally: 'checking',
        stage: 'With Sales Admin',
        chip: chip(`with ${desk} · checking`, 'yellow', 'clock'),
        who: desk,
      }
    }
    case 'APPROVED':
      return {
        bucket: 'withSalesAdmin',
        tally: 'packing',
        stage: 'Being packed at Chennai',
        chip: chip('being packed at Chennai', 'blue', 'box'),
        who: null,
      }
    case 'FULFILLED':
      return {
        bucket: 'done',
        tally: 'onward',
        stage: 'Sent on to another customer',
        chip: chip('sent on to another customer', 'grey', 'arrowR'),
        who: null,
      }
    default:
      if (REQUEST_DECIDING.includes(request.status as RequestStatus)) {
        const who = request.approver ?? 'the approver'
        return {
          bucket: 'withSalesAdmin',
          tally: 'approving',
          stage: 'With the approver',
          chip: chip(since ? `with ${who} · ${since}` : `with ${who}`, 'blue', 'clock'),
          who: request.approver,
        }
      }
      return {
        bucket: 'done',
        tally: 'home',
        stage: 'Back at Chennai',
        chip: oneThingForRequest(request, 'REQUESTOR', now),
        who: null,
      }
  }
}

/** A booking that has become a movement. The leg is what it is doing now. */
function verdictForCase(one: CaseSummary, allowances: readonly Allowance[] | undefined, now: Date): Verdict | null {
  const leg = liveLeg(one.legs)
  if (!leg) return null

  if (isCaseShut(one.status) || leg.status === 'GRN_RECORDED') {
    return { bucket: 'done', tally: 'home', stage: 'Back at Chennai', chip: chip('back at Chennai', 'grey', 'home'), who: null }
  }
  /*
   * A movement that never went -- withdrawn after the approval, or cancelled
   * by a rollback that sent the booking back to its approver -- says nothing
   * about where the booking is; the booking's own status does. This fell
   * through to "being packed at Chennai" for a request that had been withdrawn.
   */
  if (phaseOf(leg.status) === 'ended') return null
  if (leg.status === 'ONWARD_LEG_RAISED') {
    return {
      bucket: 'done',
      tally: 'onward',
      stage: 'Sent on to another customer',
      chip: chip('sent on to another customer', 'grey', 'arrowR'),
      who: null,
    }
  }

  if (leg.direction === 'RETURN' || isHomeward(leg.status)) {
    // Booked, papered and waiting on the person next to the box: see `waitsOnTheHolder`.
    if (waitsOnTheHolder(leg) === 'record') {
      return {
        bucket: 'needsYou',
        tally: 'handOver',
        stage: 'To hand to the carrier',
        chip: chip('hand it over, then record the dispatch', 'yellow', 'truck'),
        who: one.requestor,
      }
    }
    /*
     * The trip home's own dispatch. A released demo's live movement is still
     * the trip out, whose dispatch was weeks ago -- and every released demo
     * read "on its way back" while it stood at the customer.
     */
    if ((leg.direction === 'RETURN' && leg.dispatchedAt) || leg.status === 'RETURN_IN_TRANSIT') {
      return {
        bucket: 'withSalesAdmin',
        tally: 'returning',
        stage: 'On its way back',
        chip: chip('on its way back', 'blue', 'truck'),
        who: null,
      }
    }
    /*
     * Before the box goes, what the return waits on may be theirs: the
     * de-installation only the holder records, and a paper -- the feedback
     * form -- only they can send. Their own page said "still to come from
     * you" while their list filed the row under With others as "pickup being
     * arranged", which is the desk waiting on them, not the other way round.
     */
    const owed = stillOwedByHolder(one)
    if (owed.deInstallation) {
      return {
        bucket: 'needsYou',
        tally: 'deInstall',
        stage: 'To record the de-installation',
        chip: chip('record the de-installation', 'yellow', 'bang'),
        who: one.requestor,
      }
    }
    if (owed.papers.length) {
      const first = owed.papers[0]?.label ?? 'a paper'
      return {
        bucket: 'needsYou',
        tally: 'papers',
        stage: 'Papers to send',
        chip: chip(owed.papers.length === 1 ? `send the ${lower(first)}` : `${owed.papers.length} papers to send`, 'yellow', 'doc'),
        who: one.requestor,
      }
    }
    return leg.status === 'RELEASED'
      ? {
          bucket: 'withSalesAdmin',
          tally: 'returning',
          stage: 'Finished, with Sales Admin',
          chip: chip('finished — Sales Admin arranges the pickup', 'blue', 'truck'),
          who: null,
        }
      : {
          bucket: 'withSalesAdmin',
          tally: 'returning',
          stage: 'Pickup being arranged',
          chip: chip('pickup being arranged', 'blue', 'truck'),
          who: null,
        }
  }

  if (isOnTheDesk(leg.status)) {
    // Onward from another customer, it is not being packed at Chennai at all.
    if (leg.isOnward) {
      const from = leg.fromCity ?? 'the last customer'
      return {
        bucket: 'withSalesAdmin',
        tally: 'collecting',
        stage: 'Being collected',
        chip: chip(`being collected from ${from}`, 'blue', 'truck'),
        who: null,
      }
    }
    return {
      bucket: 'withSalesAdmin',
      tally: 'packing',
      stage: 'Being packed at Chennai',
      chip: chip('being packed at Chennai', 'blue', 'box'),
      who: null,
    }
  }

  /**
   * A box that left Chennai two minutes ago is not something a salesperson can
   * do anything about, and the hub said "Needs you · 1 to confirm arrived"
   * while the truck was still in the yard. A nudge that fires before the thing
   * it is nudging about could possibly have happened teaches people to ignore
   * the pile.
   *
   * So it sits quietly with the carrier until it is due, and only then becomes
   * a question. `arrivalExpected` knows how long air and road take; DIMS has
   * no tracking feed, and the alternative to an estimate is asking on day one.
   */
  if (leg.status === 'DISPATCHED') {
    const journey = arrivalExpected(leg, now)
    if (journey && !journey.overdue) {
      return {
        bucket: 'withSalesAdmin',
        tally: 'travelling',
        stage: 'On its way to you',
        chip: chip(`on its way · due around ${formatDate(journey.due.toISOString())}`, 'blue', 'truck'),
        who: null,
      }
    }
    return {
      bucket: 'needsYou',
      tally: 'confirm',
      stage: 'To confirm it arrived',
      chip: chip('should have arrived — confirm it did', 'yellow', 'truck'),
      who: one.requestor,
    }
  }

  if (isAtCustomer(leg.status)) {
    const mustInstall = one.requiresInstallation !== false && !leg.installedAt
    if (mustInstall) {
      return {
        bucket: 'needsYou',
        tally: 'install',
        stage: 'To record the installation',
        chip: chip('arrived — record the installation', 'yellow', 'bang'),
        who: one.requestor,
      }
    }
    const over = days(leg.legDueDate, now)
    const left = days(now.toISOString(), leg.legDueDate)
    if (leg.status === 'OVERDUE' && over !== null) {
      return {
        bucket: 'needsYou',
        tally: 'overdue',
        stage: 'Past the demo window',
        chip: chip(`${over} days over the demo window`, 'red', 'clock'),
        who: one.requestor,
      }
    }
    if (leg.status === 'DUE_SOON' && left !== null) {
      return {
        bucket: 'needsYou',
        tally: 'overdue',
        stage: 'Near the end of the demo window',
        chip: chip(`${left} days left in the demo window`, 'yellow', 'clock'),
        who: one.requestor,
      }
    }
    const used = days(leg.installedAt ?? leg.deliveredAt, now)
    const limit = allowanceFor(one.categoryName, allowances)
    const text = used !== null && limit ? `with you · day ${used} of ${limit}` : 'with you'
    return { bucket: 'outWithYou', tally: 'onDemo', stage: 'On demo', chip: chip(text, 'green', 'pin'), who: one.requestor }
  }

  return {
    bucket: 'withSalesAdmin',
    tally: 'packing',
    stage: 'Being packed at Chennai',
    chip: chip('being packed at Chennai', 'blue', 'box'),
    who: null,
  }
}

/** "Customer feedback form" reads better mid-sentence. */
function lower(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1)
}

function urgencyOf(verdict: Verdict, backBy: string | null, waitingSince: string | null, now: Date): number {
  if (verdict.bucket === 'outWithYou') return days(now.toISOString(), backBy) ?? 9_000
  return -(days(waitingSince, now) ?? 0)
}

// ---- the rows -------------------------------------------------------------------

/**
 * Somebody else's booking took the instrument on from where this one left it.
 *
 * The case is still open and still moving, but it is not this person's any
 * more — except for the one act of handing the box to the carrier, which is
 * still theirs while it stands with them.
 */
export function movedOnFrom(request: RequestSummary, live: CaseLegRow | undefined): boolean {
  return Boolean(request.fulfilledAt) && live?.direction === 'FORWARD' && (live?.legSequence ?? 1) > 1
}

export function requestorItems(input: RequestorInput): RequestorItem[] {
  const now = input.now ?? new Date()
  const byCase = new Map(input.cases.map((one) => [one.id, one]))
  const items: RequestorItem[] = []

  for (const request of input.requests) {
    const theCase = request.demoCaseId ? (byCase.get(request.demoCaseId) ?? null) : null
    // The movement is this booking's only once it is approved; see `caseSpeaksFor`.
    const one = caseSpeaksFor(request) ? theCase : null
    const legs = legsOf(one)
    const movedOn = movedOnFrom(request, legs.live)
    const handing = movedOn && legs.live ? waitsOnTheHolder(legs.live) === 'handOver' : false

    const verdict: Verdict = handing
      ? {
          bucket: 'needsYou',
          tally: 'handOver',
          stage: 'To hand to the carrier',
          chip: chip('hand it to the carrier when they come', 'yellow', 'truck'),
          who: null,
        }
      : movedOn
        ? verdictForRequest({ ...request, status: 'FULFILLED' }, now)
        : ((one ? verdictForCase(one, input.allowances, now) : null) ?? verdictForRequest(request, now))
    const backBy = legs.forward?.legDueDate ?? request.returnByDate
    const line = request.lines[0]
    const more = request.lines.length - 1
    const where = shortPlaceName(request.shipTo?.name ?? request.customer)
    const city = request.shipTo?.city ?? request.city
    /*
     * Where the instrument physically is, which the case knows even when it is
     * not this booking's story yet: an onward booking waiting on its approver
     * is for a unit standing free at the last customer. A booking with no
     * movement behind it -- being checked, declined, withdrawn, never sent
     * -- has left it on the shelf. It used to default to "Being packed", which
     * nothing was until the approval.
     */
    const standing = legsOf(theCase).live
    const moving = standing && phaseOf(standing.status) !== 'ended' ? standing : null
    const livePlace: Place = moving ? placeOfLeg(moving.status, moving) : 'shelf'
    const stamp = backBy
      ? `back by ${formatDate(backBy)}`
      : request.submittedAt
        ? `sent ${howLong(request.submittedAt, now)}`
        : 'not sent yet'

    const allowanceDays = allowanceFor(request.categoryName, input.allowances)
    const facts: StageFacts = handing
      ? { ...factsOfRequest(request, now), key: 'B5', status: 'Pickup scheduled', detail: 'hand the box to the carrier', requesterAct: 'Hand over to the courier', groups: ['action', 'returning'], homeward: true }
      : movedOn
        ? { ...factsOfRequest(request, now), key: 'F2', status: 'Sent on to another customer', detail: 'your part is done', requesterAct: null, groups: ['done'], job: 'done' }
        : (one && legs.live && phaseOf(legs.live.status) !== 'ended'
            ? factsOfLeg(legs.live, one, { allowanceDays, now })
            : null) ?? factsOfRequest(request, now, { allowanceDays })

    items.push({
      key: `request:${request.id}`,
      bucket: verdict.bucket,
      tally: verdict.tally,
      stage: verdict.stage,
      ending:
        verdict.bucket === 'done'
          ? 'done'
          : verdict.bucket !== 'refused'
            ? 'active'
            : verdict.stage === 'Declined'
              ? 'turnedDown'
              : 'notGoingAhead',
      href: request.status === 'DRAFT' ? paths.editRequest(request.id, 'send') : paths.request(request.id),
      who: verdict.who ?? request.requestor,
      title: line ? `${line.description}${more > 0 ? ` + ${more} more` : ''}` : request.requestRef,
      status: look(livePlace).word,
      place: livePlace,
      where: city,
      from: startWorthSaying(legs.live),
      facing: placeRole(livePlace),
      identity: [where, stamp].filter(Boolean).join(' · '),
      chip: verdict.chip,
      requestId: request.id,
      caseId: request.demoCaseId,
      backBy,
      createdAt: request.createdAt,
      lastActivityAt: latestOf(request.lastActivityAt, one?.lastActivityAt),
      urgency: urgencyOf(verdict, backBy, request.submittedAt ?? request.createdAt, now),
      ref: request.requestRef,
      purpose: request.categoryName,
      customer: where || null,
      stamp,
      facts,
      leg: one ? (legs.live ?? null) : null,
      allowanceDays,
    })
  }

  /**
   * A case with no booking behind it is deliberately not a row: the requestor
   * has one deep screen and it is a request, so a row built from a case alone
   * would open nothing.
   */
  return items.sort((a, b) => a.urgency - b.urgency)
}

// ---- the words above the piles ---------------------------------------------------

/**
 * "With Sales Admin" was the title for a pile that also holds a box in a
 * truck and a request an approver is sitting on. The pile means "somebody who
 * is not you has it"; the line under it names who.
 */
const TITLES: Readonly<Record<RequestorBucket, string>> = {
  needsYou: 'Needs you',
  withSalesAdmin: 'With others',
  outWithYou: 'Out with you',
  done: 'Done',
  drafts: 'Half-written',
  refused: 'Not going ahead',
}

const TONES: Readonly<Record<RequestorBucket, 'yellow' | 'blue' | 'green' | 'grey'>> = {
  needsYou: 'yellow',
  withSalesAdmin: 'blue',
  outWithYou: 'green',
  done: 'grey',
  drafts: 'grey',
  refused: 'grey',
}

/**
 * The glyph on each tile, read before the words are.
 *
 * Six tiles in four tones is four colours to learn. A hand, a clock, a pin, a
 * tick, a half-written page and a cross are six things you already know.
 */
const GLYPHS: Readonly<Record<RequestorBucket, IconName>> = {
  needsYou: 'bang',
  withSalesAdmin: 'clock',
  outWithYou: 'pin',
  done: 'tick',
  drafts: 'pen',
  refused: 'x',
}

export function bucketTitle(bucket: RequestorBucket): string {
  return TITLES[bucket]
}

export function bucketTone(bucket: RequestorBucket): 'yellow' | 'blue' | 'green' | 'grey' {
  return TONES[bucket]
}

export function bucketIcon(bucket: RequestorBucket): IconName {
  return GLYPHS[bucket]
}

export const BUCKETS: readonly RequestorBucket[] = [
  'needsYou',
  'withSalesAdmin',
  'outWithYou',
  'done',
  'drafts',
  'refused',
]

/** The piles as the list's status filter -- the tiles press it -- each named, in the order they are worked. */
export const REQUESTOR_PILES: readonly { readonly key: RequestorBucket; readonly label: string }[] = BUCKETS.map(
  (key) => ({ key, label: TITLES[key] }),
)

/**
 * The tiles over their Active requests: the four piles still going.
 *
 * Six was too many (24-Sep-2026, "the same pattern for the requester"), and
 * two of them were endings. Done and Not going ahead moved to All requests,
 * where how each one ended leads.
 */
export const ACTIVE_BUCKETS: readonly RequestorBucket[] = ['needsYou', 'withSalesAdmin', 'outWithYou', 'drafts']

/**
 * How their requests ended: the desk's four endings, in their words. The
 * desk's rows say the stage table's Cancelled where a requester's say Not
 * going ahead, and each side's tiles say what its rows say. Both say Declined
 * (29-Sep-2026: "Turned down" was one side's word for the approver's verb).
 */
export const REQUESTOR_ENDINGS: readonly EndingPile[] = ENDINGS.map((ending) =>
  ending.key === 'notGoingAhead' ? { ...ending, label: 'Not going ahead' } : ending,
)

/** The sentence on each tile over All requests. */
export function requestorEndingDetail(key: Ending, items: readonly RequestorItem[]): string {
  const pile = items.filter((item) => item.ending === key)
  const n = (stage: RequestorStage) => pile.filter((item) => item.stage === stage).length
  if (key === 'done') {
    if (!pile.length) return 'Nothing has come all the way round yet.'
    return sentence(
      [
        n('Back at Chennai') ? `${n('Back at Chennai')} back at Chennai` : '',
        n('Sent on to another customer') ? `${n('Sent on to another customer')} sent on` : '',
      ].filter(Boolean),
    )
  }
  if (key === 'notGoingAhead') return pile.length ? 'Withdrawn before it went.' : 'Nothing has been withdrawn.'
  if (key === 'turnedDown') return pile.length ? 'Each with the reason it was given.' : 'Nothing has been declined.'
  if (!pile.length) return 'Nothing is under way.'
  const needs = pile.filter((item) => item.bucket === 'needsYou').length
  return sentence([needs ? `${needs} need you` : '', pile.length - needs ? `${pile.length - needs} with others or out` : ''].filter(Boolean))
}

/** All requests' own order: whatever moved last on top, because it is the record rather than the work. */
export function requestorAllOrder(a: RequestorItem, b: RequestorItem): number {
  return (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
}

const ENDING_WORDS: Readonly<Record<Ending, string>> = {
  done: 'Done',
  notGoingAhead: 'Not going ahead',
  turnedDown: 'Declined',
  active: 'Active',
}

/**
 * What their export writes: their own words only -- their reference, what,
 * where, what for, how it ended, and the table's status, the line under it and
 * their next step (29-Sep-2026: the words the table says, as the desk's export
 * does). No challan and no case, the same as the screen it comes from.
 */
export const REQUESTOR_CSV_HEADERS = [
  'Reference',
  'Instrument',
  'Customer',
  'City',
  'Purpose',
  'Ending',
  'Status',
  'Detail',
  'Next',
  'Back by',
  'Raised',
  'Last activity',
] as const

export function requestorCsvRows(items: readonly RequestorItem[], now: Date = new Date()): string[][] {
  return items.map((item) => {
    const card = cardOf(item, now)
    return [
      item.ref,
      item.title,
      item.customer ?? '',
      item.where ?? '',
      item.purpose,
      ENDING_WORDS[item.ending],
      item.facts.status,
      card.sub,
      requesterNext(item, card),
      item.backBy ? formatDate(item.backBy) : '',
      item.createdAt ? formatDate(item.createdAt) : '',
      item.lastActivityAt ? formatDate(item.lastActivityAt) : '',
    ]
  })
}

/**
 * The grid's own order before a head is pressed: what needs this person
 * first, then whatever moved last -- the thing just acted on is on top.
 */
export function requestorOrder(a: RequestorItem, b: RequestorItem): number {
  const theirs = (item: RequestorItem) => (item.bucket === 'needsYou' ? 0 : 1)
  return theirs(a) - theirs(b) || (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '')
}

/** Everything a requestor might type to find a booking. */
export function requestorSearchText(item: RequestorItem): string {
  return [item.ref, item.title, item.customer, item.where, item.from, item.purpose, item.facts.status]
    .filter(Boolean)
    .join(' ')
}

/** A draft nobody has touched for this long is worth offering to clear away. */
export const STALE_DRAFT_DAYS = 30

/** The drafts a "clear these away" button would take, oldest first. */
export function staleDrafts(items: readonly RequestorItem[], now: Date = new Date()): RequestorItem[] {
  return items
    .filter((item) => item.bucket === 'drafts' && (days(item.createdAt, now) ?? 0) >= STALE_DRAFT_DAYS)
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
}

function sentence(parts: readonly string[]): string {
  return parts.length ? `${parts.join(' · ')}.` : ''
}

/** One computed line per pile: what is in it, or what would be. */
export function bucketDetail(bucket: RequestorBucket, items: readonly RequestorItem[]): string {
  const mine = items.filter((item) => item.bucket === bucket)
  const n = (tally: Tally) => mine.filter((item) => item.tally === tally).length

  if (bucket === 'needsYou') {
    if (!mine.length) return 'Nothing is waiting on you.'
    return sentence(
      [
        n('sentBack') ? `${n('sentBack')} sent back to change` : '',
        n('handOver') ? `${n('handOver')} to hand to the carrier` : '',
        n('confirm') ? `${n('confirm')} to confirm arrived` : '',
        n('install') ? `${n('install')} to record installed` : '',
        n('overdue') ? `${n('overdue')} past the demo window` : '',
        n('deInstall') ? `${n('deInstall')} to record de-installed` : '',
        n('papers') ? `${n('papers')} with papers to send` : '',
      ].filter(Boolean),
    )
  }

  if (bucket === 'drafts') {
    if (!mine.length) return 'Nothing half-written.'
    const oldest = mine.map((item) => item.createdAt).filter((at): at is string => Boolean(at)).sort()[0]
    const stale = staleDrafts(mine).length
    if (stale) return `${stale} untouched for a month. Nobody can see any of them.`
    return oldest ? `Started ${formatDate(oldest)}. Nobody can see them.` : 'Nobody can see these.'
  }

  if (bucket === 'withSalesAdmin') {
    if (!mine.length) return 'Nothing is with anybody else.'
    const deciding = n('approving')
    return sentence(
      [
        n('checking') ? `${n('checking')} being checked` : '',
        deciding ? `${deciding} with ${deciding === 1 ? 'the approver' : 'approvers'}` : '',
        n('packing') ? `${n('packing')} being packed` : '',
        n('collecting') ? `${n('collecting')} being collected` : '',
        n('travelling') ? `${n('travelling')} on the way to you` : '',
        n('returning') ? `${n('returning')} coming back` : '',
      ].filter(Boolean),
    )
  }

  if (bucket === 'outWithYou') {
    if (!mine.length) return 'Nothing is with you right now.'
    const dates = mine.map((item) => item.backBy).filter((at): at is string => Boolean(at)).sort()
    const nearest = dates[0]
    return nearest ? `${mine.length} on demo. Nearest return-by ${formatDate(nearest)}.` : `${mine.length} on demo.`
  }

  if (bucket === 'refused') {
    if (!mine.length) return 'Nothing has been declined.'
    const down = mine.filter((item) => item.chip.text === 'declined').length
    return sentence(
      [down ? `${down} declined` : '', mine.length - down ? `${mine.length - down} withdrawn` : ''].filter(Boolean),
    )
  }

  if (!mine.length) return 'Nothing has finished yet.'
  return sentence(
    [n('home') ? `${n('home')} back at Chennai` : '', n('onward') ? `${n('onward')} sent on` : ''].filter(Boolean),
  )
}

export function helloHeading(displayName: string | null | undefined): string {
  const first = firstNameOf(displayName)
  return first ? `${first}, your requests.` : 'Your requests.'
}

/** One more fact under the heading. Never an explanation. */
export function requestorSub(items: readonly RequestorItem[]): string {
  if (!items.length) return 'Nothing yet. A request takes about four minutes.'
  const count = (bucket: RequestorBucket) => items.filter((item) => item.bucket === bucket).length
  const needs = count('needsYou')
  const desk = count('withSalesAdmin')

  const parts: string[] = []
  if (needs) parts.push(needs === 1 ? 'One needs you.' : `${needs} need you.`)
  if (desk) parts.push(desk === 1 ? 'One is with somebody else.' : `${desk} are with somebody else.`)
  if (parts.length) return parts.join(' ')

  const out = count('outWithYou')
  if (out) return out === 1 ? 'One is out with you.' : `${out} are out with you.`
  return 'Nothing is waiting on you.'
}

// ---- a link from somewhere else --------------------------------------------------

/**
 * A notification or a search hit carries whatever id its own world works in —
 * a case, a movement — and the requestor has one address for all of them.
 */
export function focusTarget(input: {
  readonly focus: string
  readonly kind?: string | null | undefined
  readonly requests: readonly RequestSummary[]
  readonly cases: readonly CaseSummary[]
}): string | null {
  const { focus, requests, cases } = input
  if (!focus) return null

  const direct = requests.find((request) => request.id === focus)
  if (direct) return paths.request(direct.id)

  const caseId =
    cases.find((one) => one.id === focus)?.id ??
    cases.find((one) => one.legs.some((leg) => leg.id === focus))?.id ??
    (input.kind === 'case' ? focus : null)
  if (!caseId) return null

  const owner = requests
    .filter((request) => request.demoCaseId === caseId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  return owner ? paths.request(owner.id) : null
}

// ---- one request, in full ---------------------------------------------------------

/** The single line under the heading: where this booking has got to. */
export function stateSentence(input: {
  readonly request: RequestSummary
  /** The case the booking names. Read only once it is this booking's; see `caseSpeaksFor`. */
  readonly one?: CaseSummary | null | undefined
  readonly allowanceDays?: number | null | undefined
  readonly now?: Date | undefined
  /**
   * Whether the page is also drawing the running clock.
   *
   * When it is, the clock says the day count and the date it is due back in
   * large type, and this sentence saying both again put the same date on the
   * screen three times in the first screenful -- here, on the clock, and on a
   * chip beside it. One fact, once.
   */
  readonly clockShown?: boolean | undefined
}): string {
  const { request } = input
  const one = caseSpeaksFor(request) ? input.one : null
  const now = input.now ?? new Date()
  const legs = legsOf(one)
  const leg = legs.live

  if (request.status === 'REJECTED') return `Declined by ${request.approver ?? 'Sales Admin'}.`
  if (request.status === 'WITHDRAWN') return 'Withdrawn.'

  if (!leg || !one) {
    switch (request.status) {
      case 'DRAFT':
        return 'Still a draft — nobody can see it.'
      case 'IN_REVIEW':
        return `With ${request.currentStep?.names ?? 'the FAS reviewer'} for the FAS cross-check.`
      case 'RETURNED':
        return 'Sent back to be changed. Change it and send it again.'
      case 'SUBMITTED':
        return request.heldBy ? `With ${request.heldBy}, who is checking it.` : 'With Sales Admin to check.'
      case 'AWAITING_STOCK':
        return 'Waiting for a free unit. It moves on when one comes back.'
      case 'FULFILLED':
        return 'Sent on to another customer. Nothing further from you.'
      default:
        if (REQUEST_DECIDING.includes(request.status as RequestStatus)) {
          const since = howLong(request.submittedAt, now)
          const who = request.approver ?? 'the approver'
          return since ? `With ${who} to approve · ${since}.` : `With ${who} to approve.`
        }
        return 'Approved. Being packed at Chennai.'
    }
  }

  if (isCaseShut(one.status) || leg.status === 'GRN_RECORDED') return 'Back at Chennai. Done.'
  if (leg.status === 'ONWARD_LEG_RAISED') return 'Sent on to another customer. Nothing further from you.'

  // The live leg is somebody else's booking now; this page only says what is left of theirs.
  if (movedOnFrom(request, leg)) {
    if (waitsOnTheHolder(leg) === 'handOver') return 'Going on to another customer. Hand it to the carrier when they come.'
    if (leg.dispatchedAt) return 'Sent on to another customer. Nothing further from you.'
    return 'Going on to another customer. Sales Admin is booking the pickup.'
  }

  /**
   * On the way home, and whether that is the end of it depends on what is
   * still owed.
   *
   * This used to say "Your part is done" directly above two papers that were
   * theirs to attach and a de-installation only they could record — the two
   * things the return challan was blocked on. It said the reassuring thing
   * because nothing worked out the true one.
   */
  if (leg.direction === 'RETURN' || isHomeward(leg.status)) {
    // The trip home's own dispatch: a released demo's is the trip out's, weeks ago.
    if (leg.direction === 'RETURN' && leg.dispatchedAt) return 'On its way back to Chennai.'
    // The carrier is coming to them, which outranks any paper still owed.
    if (waitsOnTheHolder(leg) === 'record') {
      return 'The carrier is booked. Hand it over when they come, then record the dispatch.'
    }

    const owed = owedInWords(stillOwedByHolder(one))
    if (owed && leg.status === 'RELEASED') return `Finished — ${owed} still to come from you.`
    if (owed) return `Coming back — ${owed} still to come from you.`

    /*
     * Nothing of theirs left yet — but not "Your part is done", which it said
     * while the box was still standing with them: the carrier collects it
     * from them, and on the way home they record that. At RELEASED nothing has
     * been arranged at all; the desk has a decision to make.
     */
    return leg.status === 'RELEASED'
      ? 'Finished. Sales Admin decides where it goes next.'
      : 'Coming back. Sales Admin is arranging the pickup.'
  }
  const onward = leg.isOnward
  const from = onward ? (leg.fromCity ?? 'the last customer') : 'Chennai'
  if (isOnTheDesk(leg.status)) return onward ? `Approved. Being collected from ${from}.` : 'Approved. Being packed at Chennai.'
  if (leg.status === 'DISPATCHED') return `On its way to you — left ${from} ${formatDate(leg.dispatchedAt)}.`

  if (isAtCustomer(leg.status)) {
    if (one.requiresInstallation !== false && !leg.installedAt) {
      return `Arrived ${formatDate(leg.deliveredAt)}. Record the installation to start the demo window.`
    }
    const from = leg.installedAt ?? leg.deliveredAt
    const used = days(from, now)
    const limit = input.allowanceDays ?? null
    if (input.clockShown) return `With you since ${formatDate(from)}.`
    const clock = used !== null && limit ? ` · demo day ${used} of ${limit}` : ''
    const back = leg.legDueDate ? ` · back by ${formatDate(leg.legDueDate)}` : ''
    return `With you since ${formatDate(from)}${clock}${back}.`
  }

  return 'Approved. Being packed at Chennai.'
}

// ---- the two journeys --------------------------------------------------------------

/**
 * The requestor reads the same rail the desk does — `journey/rail.ts` — so a
 * ring means one thing in this product. These two journeys differ from the
 * desk's only in their stops: a salesperson has no challan and no GRN, and the
 * approver is a person rather than a stage.
 */
type Stop = RailStop & { readonly done: boolean }

/**
 * The trip out, in the requestor's words.
 *
 * `railForRequest` owns the one question a request can answer on its own —
 * has it been sent — so that stays where every screen already reads it; the
 * rest is stamps off the leg, which are facts rather than a second reading of
 * the status.
 */
export function forwardRail(input: {
  readonly request: RequestSummary
  readonly one?: CaseSummary | null | undefined
  readonly now?: Date | undefined
}): RailNode[] {
  const { request, one } = input
  const now = input.now ?? new Date()
  const legs = legsOf(one)
  const leg = legs.forward
  const sent = railForRequest(request, request.approver ?? undefined).find((node) => node.key === 'requested')
  const approved = Boolean(leg?.challanDate) || request.status === 'APPROVED' || request.status === 'FULFILLED'
  // Past the desk: with the approver, or further. Not "somebody else is
  // deciding", which now takes in the FAS cross-check before the desk.
  const checked =
    approved || request.status === 'VALIDATED' || request.status === 'PENDING_APPROVAL' || request.status === 'REJECTED'
  const returned = request.status === 'RETURNED'
  const matrix = request.routingMode === 'MATRIX'
  const reviewed = matrix && !returned && request.status !== 'IN_REVIEW' && request.status !== 'DRAFT'
  const reviewer = request.currentStep?.level === 'REVIEW' ? request.currentStep.names : null

  const stops: Stop[] = [
    {
      key: 'sent',
      label: 'Sent',
      ...(request.submittedAt ? { sub: formatDate(request.submittedAt), when: formatDate(request.submittedAt) } : {}),
      // Sent back is theirs again: the first stop is where the next move is.
      waiting: returned ? 'sent back to you' : 'not sent yet',
      done: !returned && (Boolean(request.submittedAt) || sent?.state === 'done'),
    },
    // The FAS cross-check the approval matrix adds, before the desk.
    ...(matrix
      ? [
          {
            key: 'review',
            label: 'FAS cross-check',
            ...(reviewed ? { sub: 'passed on' } : {}),
            waiting: reviewer ? `with ${reviewer}` : 'with the FAS reviewer',
            done: reviewed,
          },
        ]
      : []),
    {
      key: 'desk',
      label: 'Sales Admin',
      ...(request.heldBy ? { sub: `checked by ${request.heldBy}` } : {}),
      waiting: request.heldBy ? `with ${request.heldBy}` : 'with Sales Admin',
      done: checked,
    },
    {
      key: 'approver',
      label: request.approver ?? 'Approver',
      ...(leg?.challanDate
        ? { sub: `approved ${formatDate(leg.challanDate)}`, when: formatDate(leg.challanDate) }
        : approved
          ? { sub: 'approved' }
          : {}),
      waiting: `deciding · ${howLong(request.submittedAt, now)}`,
      done: approved,
    },
    {
      key: 'packed',
      label: 'Packed',
      ...(leg?.challanDate ? { sub: `papers ready ${formatDate(leg.challanDate)}` } : {}),
      waiting: 'Sales Admin is getting it ready',
      done: Boolean(leg?.challanDate),
    },
    {
      key: 'away',
      label: 'On its way',
      ...(leg?.dispatchedAt ? { sub: formatDate(leg.dispatchedAt), when: formatDate(leg.dispatchedAt) } : {}),
      waiting: 'waiting for the carrier to collect it',
      done: Boolean(leg?.dispatchedAt),
    },
    {
      key: 'withyou',
      label: 'With you',
      ...(leg?.deliveredAt ? { sub: formatDate(leg.deliveredAt), when: formatDate(leg.deliveredAt) } : {}),
      waiting: 'on its way to you',
      done: Boolean(leg?.deliveredAt),
    },
  ]

  if (one?.requiresInstallation !== false) {
    stops.push({
      key: 'installed',
      label: 'Installed',
      ...(leg?.installedAt ? { sub: formatDate(leg.installedAt), when: formatDate(leg.installedAt) } : {}),
      waiting: 'the engineer has not been yet',
      done: Boolean(leg?.installedAt),
    })
  }

  const bad = request.status === 'REJECTED' ? 'declined' : request.status === 'WITHDRAWN' ? 'withdrawn' : null
  return buildRail(stops, bad ? { bad } : {})
}

/** Whether the trip home has begun, and is therefore worth drawing. */
export function returnStarted(request: RequestSummary, one: CaseSummary | null | undefined): boolean {
  const legs = legsOf(one)
  return Boolean(legs.back) || Boolean(legs.forward?.releasedAt) || Boolean(request.fulfilledAt && one)
}

/** The trip home. Six stops, none of which is a challan. */
export function returnRail(input: {
  readonly request: RequestSummary
  readonly one?: CaseSummary | null | undefined
}): RailNode[] {
  const legs = legsOf(input.one)
  const out = legs.forward
  const back = legs.back

  /*
   * What is still the holder's to do is the same computation the page's own
   * sentence runs, so the rail cannot say "De-installed ✓" above a line that
   * says the de-installation is still owed — which is exactly what it did
   * when the de-installation was a stop of its own. It was not on the line:
   * the return can be raised before the engineer comes or after, so a stop
   * between the two got ticked by whichever happened first.
   *
   * It is not a stage of the journey. It is one of the things the return
   * challan is waiting for, so it is what the stop it blocks says.
   */
  const owed = owedInWords(stillOwedByHolder(input.one))

  const stops: Stop[] = [
    {
      key: 'finished',
      label: 'Demo finished',
      ...(out?.releasedAt ? { sub: formatDate(out.releasedAt), when: formatDate(out.releasedAt) } : {}),
      waiting: 'still with you',
      done: Boolean(out?.releasedAt),
    },
  ]

  stops.push(
    {
      key: 'raised',
      label: 'Return raised',
      ...(input.request.fulfilledAt ? { sub: formatDate(input.request.fulfilledAt) } : {}),
      waiting: 'say where it goes next',
      done: Boolean(back),
    },
    {
      key: 'pickup',
      label: 'Pickup arranged',
      waiting: owed ? `waiting on ${owed}` : 'Sales Admin books the carrier',
      done: Boolean(back?.carrierToken),
    },
    {
      key: 'back',
      label: 'On its way back',
      ...(back?.dispatchedAt ? { sub: formatDate(back.dispatchedAt), when: formatDate(back.dispatchedAt) } : {}),
      waiting: 'waiting for the carrier to collect it',
      done: Boolean(back?.dispatchedAt),
    },
    {
      key: 'home',
      label: 'Back at Chennai',
      ...(back?.grnRecordedAt ? { sub: formatDate(back.grnRecordedAt), when: formatDate(back.grnRecordedAt) } : {}),
      waiting: 'on its way to Chennai',
      done: Boolean(back?.grnRecordedAt),
    },
  )

  return buildRail(stops)
}

// ---- the quiet actions at the foot ---------------------------------------------------

export type FootAction = 'continue' | 'sendAgain' | 'delete' | 'withdraw' | 'cancel' | 'copy'

/**
 * What a person may still do to a booking, by how far it has got. The API
 * refuses anything wrong anyway; this keeps the foot from offering an act that
 * cannot apply.
 */
export function footActions(request: RequestSummary, one?: CaseSummary | null | undefined): FootAction[] {
  if (request.status === 'DRAFT') return ['continue', 'delete']
  // Sent back: changed and sent again, or taken back altogether.
  if (request.status === 'RETURNED') return ['sendAgain', 'withdraw', 'copy']

  const legs = legsOf(one)
  const gone = Boolean(legs.forward?.dispatchedAt)
  const over =
    Boolean(legs.forward?.releasedAt) ||
    Boolean(legs.back) ||
    Boolean(one && isCaseShut(one.status)) ||
    request.status === 'REJECTED' ||
    request.status === 'WITHDRAWN'

  if (gone && !over) return ['cancel', 'copy']
  if (!gone && REQUEST_WITHDRAWABLE.includes(request.status as RequestStatus)) return ['withdraw', 'copy']
  return ['copy']
}

// ---- finishing, in one act ---------------------------------------------------------

/**
 * The three answers to "where next", and what DIMS does with each.
 *
 * All three are messages. A requestor never starts a movement — Sales Admin is
 * the central controller and is the only desk that sees every instrument at
 * once — so what this sheet does is end the demo and say what the holder wants
 * to happen. "Back to Chennai" used to raise the return itself; it now tells
 * the desk, which is the honest shape of the thing, and the desk's Next step
 * says so on their side the moment the answer lands.
 */
export type NextPlace = 'home' | 'onward' | 'desk'

/**
 * What to say once it is done, for each of the three answers.
 *
 * "Finished. Sales Admin is arranging the pickup." was said the moment the
 * demo ended — while the return had not been raised, two papers were missing
 * and the de-installation was not recorded. Nothing was being arranged. Each
 * of these says the thing that actually happened, and nothing else — which is
 * now, in all three cases, that Sales Admin has been told.
 */
export function saidAfterFinishing(
  where: NextPlace,
  outcome: { readonly engineerAsked: boolean },
): string {
  const engineer = outcome.engineerAsked ? ' The de-installation has been asked for.' : ''
  if (where === 'home') return `Told Sales Admin it can come home.${engineer}`
  if (where === 'onward') return `Told Sales Admin somebody else wants it.${engineer}`
  return `Told Sales Admin you are finished.${engineer}`
}
