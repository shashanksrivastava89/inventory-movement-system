/**
 * Who hears about what, said once.
 *
 * Before this file, every notification in DIMS was an `outbox.enqueue` written
 * by hand at the point something happened. Seventeen of them had accumulated,
 * and no two agreed: some resolved their own recipients and passed an email
 * address, some passed nothing and left the dispatcher to guess "resolved from
 * the approval matrix at send time"; some composed a subject and body, most
 * composed nothing at all and would have sent an empty mail the day a transport
 * appeared. Nobody could answer "what does a requestor actually get told?"
 * without reading five services.
 *
 * So the answer moves here, into one table, as data: for each thing worth
 * telling somebody, who the audience is, which channels carry it, and what it
 * says. The service beside this file resolves the audience against the database
 * and hands each channel an envelope. Adding a stage to the process means adding
 * a row, not remembering to enqueue something.
 *
 * The audience is symbolic on purpose — REQUESTOR, not an address. The same
 * notification reaches a person by mail and by a bell in the app, and those two
 * need different identifiers for the same human; naming the role rather than
 * the mailbox is what lets one row serve both.
 *
 * Pure (C-1): facts in, words out. Nothing here reads a database or sends
 * anything, which is why the wording is unit-testable.
 */

import { dayLabel } from './dates'

/** Every kind of thing DIMS tells somebody about. */
export type NotificationKind =
  // The request's own life
  | 'REQUEST_SUBMITTED'
  | 'REVIEW_REQUESTED'
  | 'SENT_BACK'
  | 'APPROVAL_REQUESTED'
  | 'APPROVAL_OVERDUE'
  | 'APPROVAL_DECIDED'
  | 'CHALLAN_BLOCKED'
  | 'REQUEST_WITHDRAWN'
  | 'SLOT_LOST'
  // The movement
  | 'DOCKET_SENT'
  | 'READY_TO_MOVE'
  | 'RETURN_INITIATED'
  | 'DEINSTALL_REQUESTED'
  | 'CANCELLATION_REQUESTED'
  // Stock
  | 'ASSET_WRITTEN_OFF'
  // The clocks, acting on their own
  | 'LEG_REMINDER'
  | 'CASE_RED_ALERT'
  | 'AUTO_RETURN_RAISED'
  // A person deciding to ask again
  | 'FOLLOW_UP'
  // An administrator putting a mis-click back
  | 'STEP_TAKEN_BACK'
  // A movement booked and sent from Outlook, recorded after it had gone
  | 'RECORDED_AFTER_THE_EVENT'
  // The schedule: Shipped, Has it arrived?, Is it installed?, Due back, Overdue,
  // Pickup scheduled, Not received yet (`domain/reminders.ts`)
  | 'REMINDER'
  // More time on an overrun demo, asked for and decided
  | 'EXTENSION_REQUESTED'
  | 'EXTENSION_OVERDUE'
  | 'EXTENSION_DECIDED'
  | 'EXTENSION_WITHDRAWN'

/**
 * Who is being told, named by their part in the process rather than by address.
 *
 * REQUESTOR and SALES_ADMIN and APPROVER are people with DIMS accounts, so they
 * can be reached in the app as well as by mail. The rest are mailboxes — the
 * warehouse, Case Log India, a customer's site contact — and mail is the only
 * way to reach them, which is exactly why the channel list is per-kind.
 */
export type Audience =
  | 'REQUESTOR'
  | 'SALES_ADMIN'
  | 'APPROVER'
  /**
   * The person named to decide in the approver's place.
   *
   * A rung of its own rather than part of APPROVER, because the ladder adds
   * them on day two and telling them from the start would make the delegation
   * the process rather than the fallback.
   */
  | 'DELEGATE'
  | 'WAREHOUSE'
  | 'CASELOG'
  | 'SHIP_TO_SPOC'

export type Channel = 'EMAIL' | 'IN_APP' | 'TEAMS'

/**
 * How often one of these may land for the same thing.
 *
 * DAY is right for anything a clock raises: the statutory alert fires every
 * hour and means the same thing all day, so one record a day is the honest
 * count. EVERY is right for anything a person did deliberately — a chase, a
 * docket sent twice because the first waybill was wrong — where the second
 * occurrence is the entire information content and collapsing it would delete
 * the only thing worth knowing.
 */
export type Cadence = 'DAY' | 'EVERY'

/**
 * The facts a notification is composed from.
 *
 * Deliberately one flat optional bag rather than a union per kind: these travel
 * through the outbox as JSON, so they have to survive a round trip through
 * `Record<string, unknown>` anyway, and a union would buy type safety on one
 * side of a boundary that erases it on the other. Everything is optional and
 * every composer states its own fallback, so a caller that forgets a fact
 * produces a duller sentence rather than the string "undefined".
 */
export interface NotificationFacts {
  readonly requestId?: string | null
  /**
   * The approval step this is about, when it is about one.
   *
   * Scopes APPROVER and DELEGATE to that step's candidates. Without it they
   * mean everybody who has had a live step on the request — which, once a
   * request can have a reviewer, a desk and a manager and go round more than
   * once, would send a manager's link to a reviewer and a resend to the
   * approver of the round before.
   */
  readonly taskId?: string | null
  /**
   * The extension this is about. The most specific subject there is, so the
   * bell opens the decision rather than the movement it would change.
   */
  readonly extensionId?: string | null
  readonly requestRef?: string | null
  readonly caseId?: string | null
  readonly caseRef?: string | null
  readonly legId?: string | null
  readonly challanNumber?: string | null
  readonly instrument?: string | null
  readonly serialNumber?: string | null
  readonly assetNumber?: string | null
  /** Every unit an act took, by its label, the case's own first -- a movement can carry more than one. */
  readonly units?: readonly string[] | null
  readonly city?: string | null
  readonly currentlyAt?: string | null
  readonly actorName?: string | null
  /** Who a request is for, where the sentence names them beside whoever raised it. */
  readonly requestorName?: string | null
  readonly decision?: string | null
  readonly reason?: string | null
  readonly note?: string | null
  readonly lostTo?: string | null
  readonly line?: string | null
  readonly kind?: string | null
  readonly elapsedDays?: number | null
  readonly allowanceDays?: number | null
  readonly remainingDays?: number | null
  readonly breached?: boolean | null
  readonly status?: string | null
  readonly dueDate?: string | null
  readonly cancelledChallan?: string | null
  readonly stillMissing?: string | null
  readonly spocMissing?: boolean | null
  readonly papers?: readonly string[] | null
  /**
   * An email somebody already composed, byte for byte — the approval request,
   * the docket, a chase, a case-log ask. Where this is present the mail channel
   * sends exactly these words rather than re-rendering them, because the person
   * who pressed the button read them first and that is the whole point of
   * showing them.
   */
  readonly subject?: string | null
  readonly body?: string | null
  /** The same mail as HTML, where it has a table: the docket. The Mailbox copies it. */
  readonly html?: string | null
  /**
   * The single-use approval token, when this is the mail that carries one. It
   * rides in the envelope as well as inside the composed body because the body
   * is prose: a transport that wants to build its own link, and a test that
   * wants to follow one, should not have to parse a sentence for it. Only the
   * hash is ever stored on the task.
   */
  readonly token?: string | null
  /** Addresses the caller resolved itself, when they belong to no role. */
  readonly extraEmails?: readonly string[] | null
  /**
   * The exact address list, replacing anything the audience would resolve to.
   *
   * For the docket, and only for cases like it: who receives that mail is a
   * business rule with a composer of its own — the warehouse mailbox for a
   * pickup at Chennai, the requestor for a pickup in the field, the site
   * contact in copy — and a role-based audience would quietly widen it. The
   * symbolic audience still decides who sees it in the app.
   */
  readonly emailsOverride?: readonly string[] | null
  /**
   * Who to tell, when the caller knows something the registry cannot.
   *
   * Used by the escalation ladder: the same notification goes to the approver
   * on day one and to the approver, the delegate and the desk on day six, and
   * the registry entry has no way to know which day it is.
   */
  readonly audienceOverride?: readonly Audience[] | null
  /** Set when the caller has already decided the audience is one person. */
  readonly onlyUserIds?: readonly string[] | null
}

export interface NotificationSpec {
  readonly audience: readonly Audience[]
  readonly channels: readonly Channel[]
  readonly cadence: Cadence
  /**
   * Whether the person who receives this has something to do about it.
   *
   * The bell counted every notice ever sent and showed the number in yellow:
   * 743 for Jorja, 591 for Arjun, 169 for an approver who had two decisions
   * waiting. A badge that large is a badge nobody reads, and the eleven of
   * those that were actually somebody's next move were indistinguishable from
   * the seven hundred that were courtesy copies.
   *
   * So each kind says which it is. "Your booking was approved" is news; "a
   * booking is waiting on your decision" is work.
   */
  readonly needsYou: boolean
  /** A short line — the mail's subject and the bell's headline. */
  readonly title: (f: NotificationFacts) => string
  /** The sentence under it. Mail bodies that were composed elsewhere win. */
  readonly body: (f: NotificationFacts) => string
}

/** The reference somebody would search for, or a dash. */
function ref(f: NotificationFacts): string {
  return f.requestRef ?? f.caseRef ?? f.challanNumber ?? 'this booking'
}

function thing(f: NotificationFacts): string {
  return f.instrument ?? f.line ?? 'the instrument'
}

/**
 * The same phrase, fit to open a sentence.
 *
 * Titles are built by joining a fact to some words, and when the fact is
 * missing the fallback takes its place — which is how "the instrument is coming
 * home" ended up as a headline. Only the fallbacks need this: a real instrument
 * name or a reference is already capitalised the way its owner writes it.
 */
function leading(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/**
 * Somebody's own words, kept as their own sentence.
 *
 * A note is typed into a box and almost never ends in a full stop, so pasting
 * it straight into a paragraph produced "They wrote: Boxed at reception It can
 * go straight to another customer". Quoting it and closing the sentence keeps
 * their words theirs and the prose readable.
 */
function quoted(note: string | null | undefined): string {
  if (!note?.trim()) return ''
  return ` They wrote: “${note.trim()}”.`
}

function place(f: NotificationFacts): string {
  if (f.city && f.currentlyAt) return `${f.city} — ${f.currentlyAt}`
  return f.city ?? f.currentlyAt ?? 'its current place'
}

function days(n: number | null | undefined): string {
  if (n === null || n === undefined) return 'some days'
  return n === 1 ? '1 day' : `${n} days`
}

/** A day as this product writes it, or null when the fact is missing or not a date. */
function onDay(iso: string | null | undefined): string | null {
  if (!iso) return null
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? null : dayLabel(at)
}

/**
 * The table. One row per kind, and the row is the whole answer.
 *
 * Channel choices follow one rule: mail is for the people who act on it outside
 * DIMS or who may not open the app for a day, in-app is for the people whose
 * work queue this is, and both is for anything with a deadline attached.
 * Nothing goes to Teams yet — the adapter is wired and the channel is off until
 * somebody supplies a webhook — but the rows say where it would go, so turning
 * it on is a configuration change rather than a code change.
 */
export const NOTIFICATIONS: Record<NotificationKind, NotificationSpec> = {
  REQUEST_SUBMITTED: {
    audience: ['SALES_ADMIN'],
    channels: ['IN_APP'],
    cadence: 'EVERY',
    /** somebody has to review it */
    needsYou: true,
    title: (f) => `${leading(ref(f))} needs a review`,
    body: (f) =>
      `${f.actorName ?? 'A requestor'} booked ${thing(f)}${f.city ? ` for ${f.city}` : ''}. Review it when you can — the units it asked for are claimed but not yet held.${f.note ? ` ${f.note}` : ''}`,
  },

  /**
   * The FAS cross-check the approval matrix names, asked before the desk.
   *
   * Always to the step's own reviewers (`onlyUserIds`): the audience below is
   * only the registry's default and is never what reaches them.
   */
  REVIEW_REQUESTED: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** a cross-check is owed */
    needsYou: true,
    title: (f) => `${leading(ref(f))} needs your cross-check`,
    body: (f) =>
      `${f.actorName ?? 'Somebody'} raised ${thing(f)}${f.requestorName ? ` for ${f.requestorName}` : ''}. Pass it on to the desk, correct it, or send it back — in DIMS.`,
  },

  /** Back to be changed, from the review, the desk or the manager. */
  SENT_BACK: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** the person it went back to has to change it */
    needsYou: true,
    title: (f) => `${leading(ref(f))} was sent back`,
    body: (f) =>
      `${f.actorName ?? 'Somebody'} sent it back${f.reason ? `: “${f.reason}”` : '.'} Change what they asked and send it again — its units are held for a while.`,
  },

  APPROVAL_REQUESTED: {
    audience: ['APPROVER'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** a decision is owed */
    needsYou: true,
    title: (f) => f.subject ?? `Approval needed — ${ref(f)}`,
    /*
     * Never the composed mail. That carries the one-time approve and reject
     * links, and a link in a bell is a link in anybody's hands who can see
     * the screen; the mail channel sends the composed body, and the bell says
     * where to decide it.
     */
    body: (f) => `${leading(ref(f))} is waiting on your decision. Open it in DIMS to approve or decline.`,
  },

  /**
   * Nobody has decided, and it is past the date they should have.
   *
   * The audience here is the *bottom* rung; `domain/escalation.ts` widens it
   * with `audienceOverride` as the days pass, because the registry cannot know
   * whether this is day one or day thirty.
   */
  APPROVAL_OVERDUE: {
    audience: ['APPROVER'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'DAY',
    /** the decision is late */
    needsYou: true,
    title: (f) => f.subject ?? `${ref(f)} is still waiting on a decision`,
    body: (f) => f.body ?? `${ref(f)} has not been decided.`,
  },

  APPROVAL_DECIDED: {
    audience: ['REQUESTOR', 'SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** news: the decision has been taken */
    needsYou: false,
    title: (f) =>
      f.decision === 'APPROVE' ? `${leading(ref(f))} approved` : `${leading(ref(f))} declined`,
    body: (f) =>
      f.decision === 'APPROVE'
        ? `Approved${f.challanNumber ? `, and challan ${f.challanNumber} was drawn in the same act` : ''}. Sales Admin books the pickup next.`
        : `Declined${f.reason ? `: ${f.reason}` : '.'} The units it held are free again.`,
  },

  CHALLAN_BLOCKED: {
    audience: ['SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** the desk has to clear it */
    needsYou: true,
    title: (f) => `${leading(ref(f))} was approved but the challan would not draw`,
    body: (f) =>
      `The decision was not recorded and the approval link is still live. ${f.reason ?? 'The challan could not be stamped.'} Fix it and the approver can decide again.`,
  },

  REQUEST_WITHDRAWN: {
    audience: ['APPROVER', 'SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** news: it has been taken back */
    needsYou: false,
    title: (f) => `${leading(ref(f))} was withdrawn`,
    body: (f) =>
      `${f.actorName ?? 'The requestor'} withdrew it.${f.reason ? ` ${f.reason}` : ''} ${f.cancelledChallan ? `Challan ${f.cancelledChallan} is cancelled — the number stays used and the document stands as issued. ` : ''}Any approval mail for it is dead; the buttons will say so.`,
  },

  SLOT_LOST: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** the requestor has to choose again */
    needsYou: true,
    title: (f) => `${leading(thing(f))} went to another booking`,
    body: (f) =>
      `The unit ${ref(f)} asked for was awarded to ${f.lostTo ?? 'another request'}. That line is struck; the rest of your booking carries on. Book again and the next free unit will be offered.`,
  },

  // Addresses come from the docket composer via emailsOverride — it knows
  // whether the box is being collected from Chennai or from a customer's lab.
  // The audience here is only who sees it in the app.
  DOCKET_SENT: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** news: the envelope has gone */
    needsYou: false,
    title: (f) => f.subject ?? `Pickup booked — ${f.challanNumber ?? ref(f)}`,
    body: (f) => f.body ?? `The papers for ${f.challanNumber ?? ref(f)} are ready and the pickup is booked.`,
  },

  READY_TO_MOVE: {
    audience: ['SALES_ADMIN'],
    channels: ['IN_APP'],
    cadence: 'EVERY',
    /** the desk arranges what happens next */
    needsYou: true,
    title: (f) => `${leading(thing(f))} is free to move at ${place(f)}`,
    body: (f) =>
      `${f.actorName ?? 'The holder'} marked the demo finished on ${ref(f)}.${quoted(f.note)} It can go straight to another customer from where it stands, or home to Chennai — that call is yours.`,
  },

  RETURN_INITIATED: {
    audience: ['SALES_ADMIN', 'REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** the desk arranges the pickup */
    needsYou: true,
    title: (f) => `${leading(thing(f))} is coming home — ${ref(f)}`,
    body: (f) =>
      `${f.actorName ?? 'The holder'} raised the return from ${place(f)}. ${f.challanNumber ? `Return challan ${f.challanNumber} is drawn.` : (f.stillMissing ?? 'The challan draws itself once the papers are in.')} The booking is complete; the pickup is Sales Admin's to arrange.`,
  },

  DEINSTALL_REQUESTED: {
    audience: ['CASELOG', 'REQUESTOR', 'SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** somebody has to book the engineer */
    needsYou: true,
    title: (f) => f.subject ?? `De-installation needed — ${thing(f)} at ${place(f)}`,
    body: (f) =>
      f.body ??
      `The demo on ${ref(f)} is finished and ${thing(f)} is still installed at ${place(f)}. It has to come out before it can travel.`,
  },

  CANCELLATION_REQUESTED: {
    audience: ['SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** the desk decides */
    needsYou: true,
    title: (f) => `${f.actorName ?? 'A requestor'} asked to cancel ${ref(f)} after dispatch`,
    body: (f) =>
      `Nothing has moved on the strength of the ask.${quoted(f.note)} Decide it: release the unit where it stands, or bring it back now.`,
  },

  ASSET_WRITTEN_OFF: {
    audience: ['SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** news: the register has been told */
    needsYou: false,
    title: (f) =>
      (f.units?.length ?? 0) > 1
        ? `${leading(f.assetNumber ?? thing(f))} and ${f.units!.length - 1} more were written off where they stood`
        : `${leading(f.assetNumber ?? thing(f))} was written off where it stood`,
    body: (f) =>
      (f.units?.length ?? 0) > 1
        ? `${ref(f)} was closed without its ${f.units!.length} units coming back: ${f.units!.join(', ')}. Last known place: ${place(f)}.${f.reason ? ` Reason: ${f.reason}.` : ''} Finance has an entry to make for each.`
        : `${ref(f)} was closed without the instrument coming back. Last known place: ${place(f)}.${f.reason ? ` Reason: ${f.reason}.` : ''} Finance has an entry to make.`,
  },

  /**
   * The bell's word when a demo turns due soon or overdue. The mail is the
   * reminder schedule's now (`REMINDER`, `domain/reminders.ts`, 28-Sep): two
   * mails about one deadline on different days, and the case's "what they
   * were told" listing only one of them, was the overlap this closes.
   */
  LEG_REMINDER: {
    audience: ['REQUESTOR'],
    channels: ['IN_APP'],
    cadence: 'DAY',
    /** the instrument is due back */
    needsYou: true,
    title: (f) =>
      f.status === 'OVERDUE'
        ? `${leading(thing(f))} is past its demo window`
        : `${leading(thing(f))} is near the end of its demo window`,
    body: (f) =>
      `${days(f.elapsedDays)} since it was installed${f.allowanceDays ? ` against an allowance of ${days(f.allowanceDays)}` : ''}. If the demo is done, mark it finished and the instrument can move on; if you need longer, say so now rather than later.`,
  },

  CASE_RED_ALERT: {
    audience: ['REQUESTOR', 'SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'DAY',
    /** the statutory clock */
    needsYou: true,
    title: (f) =>
      f.breached
        ? `${leading(ref(f))} is past its 180-day limit`
        : `${leading(ref(f))} has ${days(f.remainingDays)} of statutory life left`,
    /**
     * The same words on the day it breaches and fifty-one days later is how a
     * daily alert becomes wallpaper. CASE-2026-0005 was fifty-one days over
     * and its notice read exactly as it had on day one.
     */
    body: (f) => {
      const over = f.breached ? Math.max(0, -(f.remainingDays ?? 0)) : 0
      if (over >= 30) {
        return `${thing(f)} has been out ${days(f.elapsedDays)} — ${days(over)} past the 180-day limit. Finance has to raise a tax invoice against this movement; until somebody records that, it stays open and this alert repeats every day.`
      }
      if (f.breached) {
        return `${thing(f)} has been out ${days(f.elapsedDays)}, which is ${days(over)} past the 180-day limit. The limit is GST law and nothing resets it — the instrument has to come home, and Finance will be asked for a tax invoice if it does not.`
      }
      return `${thing(f)} has been out ${days(f.elapsedDays)} on this case. This clock is the tax one — it does not reset when the instrument moves to another customer, and running past it has a consequence nobody can negotiate.`
    },
  },

  AUTO_RETURN_RAISED: {
    audience: ['REQUESTOR', 'SALES_ADMIN'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'DAY',
    /** a return exists that nobody asked for */
    needsYou: true,
    title: (f) => `DIMS raised the return on ${ref(f)} itself`,
    body: (f) =>
      `The statutory wall was close enough that nobody could safely wait any longer, so the return was raised automatically. ${f.challanNumber ? `Return challan ${f.challanNumber} is drawn.` : (f.stillMissing ?? '')}`.trim(),
  },

  FOLLOW_UP: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** somebody was asked a question */
    needsYou: true,
    title: (f) => f.subject ?? `A reminder about ${ref(f)}`,
    body: (f) => f.body ?? `${f.actorName ?? 'Sales Admin'} is chasing ${ref(f)}.`,
  },

  /**
   * A step somebody recorded by mistake, put back.
   *
   * News rather than work -- nothing is owed by the people who read it -- but
   * they are told, because an administrator quietly changing the state of
   * somebody's movement is not a thing to find out from a chase list a week
   * later. The reason is the whole message: "the delivery" says what moved,
   * and why is what makes it make sense.
   */
  STEP_TAKEN_BACK: {
    audience: ['REQUESTOR', 'SALES_ADMIN'],
    channels: ['IN_APP'],
    cadence: 'EVERY',
    /** news: somebody has already dealt with it */
    needsYou: false,
    title: (f) => `${leading(ref(f))} — rolled ${f.line ?? 'back a stage'}`,
    body: (f) =>
      `${f.actorName ?? 'Sales Admin'} rolled ${thing(f)} ${f.line ?? 'back a stage'}${
        f.reason ? `: ${f.reason}` : '.'
      } What came after is recorded again when it is right.`,
  },

  /**
   * One milestone of the reminder schedule (28-Sep).
   *
   * Composed whole by `domain/reminder-mail.ts` -- subject, text and HTML --
   * and handed over as facts, because each rule says a different thing and
   * the audience is the rule's (`audienceOverride`). The bell carries the one
   * line that says what is asked; the mail carries the rest.
   */
  REMINDER: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** a question only the reader can answer */
    needsYou: true,
    title: (f) => f.subject ?? `About ${thing(f)}`,
    body: (f) => f.line ?? f.subject ?? `A reminder about ${thing(f)} from DIMS.`,
  },

  /**
   * A movement that left before DIMS was told, recorded after the event.
   *
   * Told to the people whose case it is because what it went without -- a
   * docket, an e-way bill -- is kept as a flag rather than refused, and a flag
   * nobody hears about is a flag nobody clears.
   */
  RECORDED_AFTER_THE_EVENT: {
    audience: ['REQUESTOR', 'SALES_ADMIN'],
    channels: ['IN_APP'],
    cadence: 'EVERY',
    /** news, and a flag somebody may want to clear */
    needsYou: false,
    title: (f) => `${leading(f.challanNumber ?? ref(f))} was recorded after it had gone`,
    body: (f) =>
      `${f.actorName ?? 'Sales Admin'} recorded ${thing(f)} as dispatched${f.dueDate ? ` on ${dayLabel(new Date(f.dueDate))}` : ''}, booked and sent outside DIMS.${
        f.note ? ` It went without ${f.note}.` : ' Nothing was missing.'
      }`,
  },

  /**
   * More time asked for on a demo that has run past its allowance.
   *
   * Always to the people the matrix's last column names for this requester,
   * or their manager where it names nobody (`onlyUserIds`): the audience below
   * is the registry's default and never what reaches them.
   */
  EXTENSION_REQUESTED: {
    audience: ['APPROVER'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** a decision is owed */
    needsYou: true,
    title: (f) => `More time asked for on ${thing(f)}`,
    body: (f) =>
      `${f.actorName ?? 'Somebody'} asked to run the demo${f.requestorName ? ` for ${f.requestorName}` : ''}${
        onDay(f.dueDate) ? ` to ${onDay(f.dueDate)}` : ' longer'
      }${f.reason ? `: “${f.reason}”` : '.'} Grant it or refuse it in DIMS — nothing is extended until somebody decides.`,
  },

  /** Nobody has decided, and it is past the date they should have. Once a day. */
  EXTENSION_OVERDUE: {
    audience: ['APPROVER'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'DAY',
    /** the decision is late */
    needsYou: true,
    title: (f) => `More time on ${thing(f)} is still waiting on a decision`,
    body: (f) =>
      `${f.actorName ?? 'Somebody'} asked ${days(f.elapsedDays)} ago to run the demo${
        onDay(f.dueDate) ? ` to ${onDay(f.dueDate)}` : ' longer'
      }. Until it is decided the instrument counts as overdue.`,
  },

  EXTENSION_DECIDED: {
    audience: ['REQUESTOR'],
    channels: ['EMAIL', 'IN_APP'],
    cadence: 'EVERY',
    /** news: the decision has been taken */
    needsYou: false,
    title: (f) => (f.decision === 'GRANT' ? `More time granted on ${thing(f)}` : `More time refused on ${thing(f)}`),
    body: (f) =>
      f.decision === 'GRANT'
        ? `${f.actorName ?? 'The approver'} granted it: the demo may now run${
            onDay(f.dueDate) ? ` to ${onDay(f.dueDate)}` : ' longer'
          }.${quoted(f.reason)}`
        : `${f.actorName ?? 'The approver'} refused it${
            f.reason ? `: “${f.reason}”` : '.'
          } The demo is past its allowance, so end it and Sales Admin will move the instrument.`,
  },

  /** Asked, then overtaken — the demo ended, or whoever asked took it back. */
  EXTENSION_WITHDRAWN: {
    audience: ['APPROVER'],
    channels: ['IN_APP'],
    cadence: 'EVERY',
    /** news: nothing is owed any more */
    needsYou: false,
    title: (f) => `More time on ${thing(f)} is no longer asked for`,
    body: (f) => `${f.reason ?? 'The request was withdrawn.'} Nothing is waiting on you.`,
  },
}

/** The words for one notification, composed from its row. */
export function composeNotification(
  kind: NotificationKind,
  facts: NotificationFacts,
): { title: string; body: string } {
  const spec = NOTIFICATIONS[kind]
  return { title: spec.title(facts), body: spec.body(facts) }
}

/**
 * What a notification is *about*, for the bell to link to.
 *
 * The leg is the most specific thing and the case the least, so the most
 * specific one present wins — the same precedence the mail recorder has always
 * used, kept identical so one notification does not appear under two entities.
 */
export function subjectOf(facts: NotificationFacts): { entityType: string; entityId: string } | null {
  if (facts.extensionId) return { entityType: 'DemoExtension', entityId: facts.extensionId }
  if (facts.legId) return { entityType: 'MovementLeg', entityId: facts.legId }
  if (facts.requestId) return { entityType: 'DemoRequest', entityId: facts.requestId }
  if (facts.caseId) return { entityType: 'DemoCase', entityId: facts.caseId }
  return null
}

/**
 * The kinds that are somebody's next move, as a flat list.
 *
 * Derived from the table rather than written beside it, so classifying a new
 * kind is one decision in one place -- which is what the fourteen leg-status
 * sets in the SPA taught: a second list is a list that will disagree.
 */
export const NEEDS_YOU: readonly NotificationKind[] = (
  Object.entries(NOTIFICATIONS) as [NotificationKind, NotificationSpec][]
)
  .filter(([, spec]) => spec.needsYou)
  .map(([kind]) => kind)
