/**
 * The movement page's worksheet (28-Sep-2026, the canvas after Jorja's review).
 *
 * "Ship it" is five lines -- the pickup request, the booking, the e-way bill,
 * the docket, the dispatch -- and "Bring it back" is those five with the papers
 * and the de-installation before them and the GRN after. Each line says its
 * state in words and offers its act. A gate reads as the state of a line --
 * "after the e-way bill" -- never as a refusal on a button that appears later,
 * and the lines can be done in any order the gates allow: the e-way bill can go
 * in while the carrier has not answered.
 *
 * Pure (C-1): the movement in, the lines out. The page maps each act to the
 * sheet it already has.
 */

import type { CaseSummary, LegSummary } from '../api/client'
import { waitsOnTheHolder } from './desk'
import { carrierName, firstNameOf } from './journey/names'
import { calendarDaysBetween } from './journey/time'
import { ALLOWANCE, shortDay, type Tone } from './stage'

export type LineKey = 'papers' | 'deinstall' | 'pickup' | 'booking' | 'eway' | 'docket' | 'dispatch' | 'grn'

/** What pressing a line does. The page owns the sheet each one opens. */
export type LineAct =
  | 'pickup'
  | 'pickupAgain'
  | 'pickupOutside'
  | 'booking'
  | 'changeBooking'
  | 'eway'
  | 'ewayOpen'
  | 'docket'
  | 'docketOutside'
  | 'docketOpen'
  | 'dispatch'
  | 'grn'
  | 'chasePapers'
  | 'attachPapers'
  | 'deinstall'
  | 'bookEngineer'
  | 'returnChallan'

export interface WorkLine {
  readonly key: LineKey
  readonly label: string
  /** The facts on the line: "3 boxes", "Blue Dart", "to Murugan". */
  readonly facts: readonly string[]
  readonly tone: Tone
  /** Its state, in words: "Sent 25-Sep", "Waiting on Blue Dart · 2 days", "After the docket". */
  readonly state: string
  /** The line's act, or none where a gate stands: then `wait` says why. */
  readonly act: { readonly label: string; readonly run: LineAct; readonly primary: boolean } | null
  /** A second, quieter way through: "Sent it from Outlook". */
  readonly also: { readonly label: string; readonly run: LineAct } | null
  readonly done: boolean
}

export interface Worksheet {
  readonly title: 'Ship it' | 'Bring it back'
  readonly sub: string
  readonly progress: string
  readonly lines: readonly WorkLine[]
  readonly foot: string
}

export interface WorksheetInput {
  readonly leg: LegSummary
  readonly one: Pick<CaseSummary, 'legs' | 'requestor' | 'returnDocumentsMissing'>
  /** The booking can still be changed: the table offers CHANGE_BOOKING. */
  readonly mayChangeBooking?: boolean | undefined
  readonly now?: Date | undefined
}

const line = (spec: Omit<WorkLine, 'also'> & { also?: WorkLine['also'] }): WorkLine => ({ also: null, ...spec })

/** The worksheet for a movement: its lines in the order the work happens. */
export function worksheetOf(input: WorksheetInput): Worksheet {
  const now = input.now ?? new Date()
  const { leg, one } = input
  const day = (at: string | null | undefined) => shortDay(at, now)
  const homeward = leg.direction === 'RETURN'
  const drawn = !!leg.challanNumber
  const gone = !!leg.dispatchedAt
  const courier = carrierName(leg.carrierCode) || 'the carrier'
  const holder = firstNameOf(one.requestor)
  const lines: WorkLine[] = []

  // ---- Bring it back: the papers and the engineer, before anything ships ----
  if (homeward) {
    const missing = one.returnDocumentsMissing
    const raised = leg.challanDate ?? null
    if (missing.length) {
      const waited = calendarDaysBetween(raised ?? now, now) ?? 0
      const late = waited > ALLOWANCE.papers
      lines.push(
        line({
          key: 'papers',
          label: 'Papers',
          facts: missing.map((paper) => paper.label.toLowerCase()),
          tone: late ? 'r' : 'y',
          state: `${missing.length === 1 ? 'One missing' : `${missing.length} missing`} · pickup on hold`,
          act: { label: 'Chase them', run: 'chasePapers', primary: true },
          also: { label: 'Attach', run: 'attachPapers' },
          done: false,
        }),
      )
    } else {
      lines.push(line({ key: 'papers', label: 'Papers', facts: ['every return paper is in'], tone: 'k', state: 'In', act: null, done: true }))
    }
    const forward = [...one.legs].reverse().find((each) => each.direction === 'FORWARD' && !!each.installedAt)
    if (forward) {
      if (forward.deInstalledAt) {
        lines.push(
          line({ key: 'deinstall', label: 'De-installation', facts: [`taken out ${day(forward.deInstalledAt)}`], tone: 'k', state: `Recorded ${day(forward.deInstalledAt)}`, act: null, done: true }),
        )
      } else if (forward.deInstallCaseLogRequestedAt) {
        const waited = calendarDaysBetween(forward.deInstallCaseLogRequestedAt, now) ?? 0
        lines.push(
          line({
            key: 'deinstall',
            label: 'De-installation',
            facts: [`engineer asked for ${day(forward.deInstallCaseLogRequestedAt)}`],
            tone: waited > ALLOWANCE.engineer ? 'r' : 'b',
            state: `Waiting on Case Log India · ${waited} ${waited === 1 ? 'day' : 'days'}`,
            act: { label: 'Record it', run: 'deinstall', primary: false },
            done: false,
          }),
        )
      } else {
        lines.push(
          line({
            key: 'deinstall',
            label: 'De-installation',
            facts: ['engineer to book'],
            tone: 'y',
            state: 'Engineer to book',
            act: { label: 'Book the engineer', run: 'bookEngineer', primary: false },
            also: { label: 'It came out already', run: 'deinstall' },
            done: false,
          }),
        )
      }
    }
  }

  // ---- the pickup request ----
  const requested = leg.pickupRequestedAt ?? (leg.pickupFormDrawn ? leg.challanDate : null)
  const pickupFacts = [
    leg.boxCount ? `${leg.boxCount} ${leg.boxCount === 1 ? 'box' : 'boxes'}` : 'boxes to fill',
    leg.approxWeightKg ? `${leg.approxWeightKg} kg` : null,
    leg.dispatchMode ? leg.dispatchMode.toLowerCase() : null,
    leg.pickupContactName ? `hand-over by ${leg.pickupContactName}${leg.pickupContactPhone ? ` · ${leg.pickupContactPhone}` : ''}` : null,
  ].filter((fact): fact is string => !!fact)
  if (!drawn) {
    lines.push(line({ key: 'pickup', label: 'Pickup request', facts: pickupFacts, tone: 'g', state: homeward ? 'After the return challan' : 'After the challan', act: null, done: false }))
  } else if (requested || leg.carrierToken) {
    lines.push(
      line({
        key: 'pickup',
        label: 'Pickup request',
        facts: pickupFacts,
        tone: 'k',
        state: requested ? `${leg.pickupRequestOutside ? 'Sent from Outlook' : 'Sent'} ${day(requested)}` : 'Booked without one',
        act: !leg.carrierToken && !gone && leg.pickupFormDrawn ? { label: 'Send again', run: 'pickupAgain', primary: false } : null,
        done: true,
      }),
    )
  } else {
    lines.push(
      line({
        key: 'pickup',
        label: 'Pickup request',
        facts: pickupFacts,
        tone: 'y',
        state: 'To send',
        act: { label: 'Compose and copy', run: 'pickup', primary: true },
        also: { label: 'Sent it from Outlook', run: 'pickupOutside' },
        done: false,
      }),
    )
  }

  // ---- the booking ----
  const bookingFacts = [courier, leg.carrierToken, leg.pickupDate ? `collects ${day(leg.pickupDate)}` : null].filter(
    (fact): fact is string => !!fact,
  )
  if (leg.carrierToken || (gone && leg.awbNumber)) {
    lines.push(
      line({
        key: 'booking',
        label: 'Booking',
        facts: bookingFacts,
        tone: 'k',
        state: `Recorded ${day(leg.pickupBookedAt ?? leg.dispatchedAt)}`,
        act: input.mayChangeBooking && !leg.docketSentAt && !gone ? { label: 'Change it', run: 'changeBooking', primary: false } : null,
        done: true,
      }),
    )
  } else if (!drawn) {
    lines.push(line({ key: 'booking', label: 'Booking', facts: bookingFacts, tone: 'g', state: 'After the pickup request', act: null, done: false }))
  } else if (requested) {
    const waited = calendarDaysBetween(requested, now) ?? 0
    const late = waited > ALLOWANCE.token
    lines.push(
      line({
        key: 'booking',
        label: 'Booking',
        facts: [courier],
        tone: late ? 'r' : 'b',
        state: `Waiting on ${courier} · ${waited} ${waited === 1 ? 'day' : 'days'}`,
        act: { label: 'Record', run: 'booking', primary: false },
        ...(late ? { also: { label: 'Send the request again', run: 'pickupAgain' as const } } : {}),
        done: false,
      }),
    )
  } else {
    lines.push(
      line({ key: 'booking', label: 'Booking', facts: [courier], tone: 'g', state: 'After the pickup request', act: { label: 'Record', run: 'booking', primary: false }, done: false }),
    )
  }

  // ---- the e-way bill ----
  // The number moves the booking on; the paper is owed until it is attached (28-Sep-2026).
  const ewayIn = !!leg.ewayBillNumber
  if (!leg.ewayBillRequired) {
    lines.push(line({ key: 'eway', label: 'E-way bill', facts: ['under the threshold'], tone: 'g', state: 'Not needed', act: null, done: true }))
  } else if (ewayIn) {
    lines.push(
      line({
        key: 'eway',
        label: 'E-way bill',
        facts: [leg.ewayBillNumber ?? '', leg.ewayBillPartBAttached ? 'Part B on file' : 'Part B to attach'],
        tone: leg.ewayBillPartBAttached ? 'k' : 'b',
        state: `Recorded ${day(leg.ewayBillRequestedAt)}`,
        act: leg.ewayBillPartBAttached
          ? { label: 'Open', run: 'ewayOpen', primary: false }
          : { label: 'Attach Part B', run: 'eway', primary: false },
        also: { label: 'Correct the number', run: 'eway' },
        done: true,
      }),
    )
  } else if (!drawn) {
    lines.push(line({ key: 'eway', label: 'E-way bill', facts: ['where over ₹50,000'], tone: 'g', state: 'After the challan', act: null, done: false }))
  } else {
    lines.push(
      line({
        key: 'eway',
        label: 'E-way bill',
        facts: ['12 digits from the portal · Part B can follow'],
        tone: 'y',
        state: 'To record · over ₹50,000',
        act: { label: 'Record', run: 'eway', primary: false },
        done: false,
      }),
    )
  }

  // ---- the docket ----
  const to = leg.docketTo?.toName ?? leg.docketTo?.to ?? null
  const docketFacts = [to ? `to ${to}` : null, leg.docketTo?.cc.length ? `Cc ${leg.docketTo.cc.join(', ')}` : null].filter(
    (fact): fact is string => !!fact,
  )
  if (leg.docketSentAt) {
    lines.push(
      line({
        key: 'docket',
        label: 'Docket',
        facts: docketFacts,
        tone: 'k',
        state: `${leg.docketSentOutside ? 'Sent from Outlook' : 'Sent'} ${day(leg.docketSentAt)}`,
        act: gone ? (leg.docketSentOutside ? null : { label: 'Open', run: 'docketOpen', primary: false }) : { label: 'Resend', run: 'docket', primary: false },
        done: true,
      }),
    )
  } else {
    const booked = !!leg.carrierToken
    const ewayOk = !leg.ewayBillRequired || ewayIn
    const blockedBy = !booked && !ewayOk ? 'After the token and the e-way bill' : !booked ? 'After the booking' : !ewayOk ? 'After the e-way bill' : null
    lines.push(
      line({
        key: 'docket',
        label: 'Docket',
        facts: docketFacts,
        tone: blockedBy ? 'g' : 'y',
        state: blockedBy ?? 'To send',
        act: blockedBy ? null : { label: 'Compose and send', run: 'docket', primary: true },
        ...(blockedBy || gone ? {} : { also: { label: 'Sent it from Outlook', run: 'docketOutside' as const } }),
        done: false,
      }),
    )
  }

  // ---- the dispatch ----
  const dispatchFacts = [
    gone ? `collected ${day(leg.dispatchedAt)}` : leg.pickupDate ? `collects ${day(leg.pickupDate)}` : null,
    leg.awbNumber ? `AWB ${leg.awbNumber}` : null,
  ].filter((fact): fact is string => !!fact)
  if (gone) {
    lines.push(line({ key: 'dispatch', label: 'Dispatch', facts: dispatchFacts, tone: 'k', state: `Dispatched ${day(leg.dispatchedAt)}`, act: null, done: true }))
  } else {
    const holderRecords = homeward || waitsOnTheHolder(leg) === 'record'
    const ready = !!leg.docketSentAt && !!leg.carrierToken
    lines.push(
      line({
        key: 'dispatch',
        label: 'Dispatch',
        facts: holderRecords ? [`${holder} hands it over and records it`, ...dispatchFacts] : dispatchFacts,
        tone: ready ? (holderRecords ? 'b' : 'y') : 'g',
        state: !ready ? 'After the docket' : holderRecords ? `${holder}'s, when the courier has been` : 'When the courier has been',
        act: ready ? { label: holderRecords ? 'Record it for them' : 'Record the dispatch', run: 'dispatch', primary: !holderRecords } : null,
        done: false,
      }),
    )
  }

  // ---- the GRN, home ----
  if (homeward) {
    if (leg.grnRecordedAt) {
      lines.push(line({ key: 'grn', label: 'GRN', facts: ['received at Chennai'], tone: 'k', state: `Recorded ${day(leg.grnRecordedAt)}`, act: null, done: true }))
    } else {
      lines.push(
        line({
          key: 'grn',
          label: 'GRN',
          facts: ['reference, condition, waybill slip'],
          tone: gone ? 'y' : 'g',
          state: gone ? 'When it lands at Chennai' : 'After the dispatch',
          act: gone ? { label: 'Record the GRN', run: 'grn', primary: true } : null,
          done: false,
        }),
      )
    }
  }

  // The one next step: the first line still open that can be taken now.
  const nextAt = lines.findIndex((each) => !each.done && each.act?.primary)
  const marked = lines.map((each, i) =>
    i === nextAt && each.tone === 'y' ? { ...each, state: each.state === 'To send' || each.state.startsWith('To record') ? `Next step${each.key === 'eway' ? ' · over ₹50,000' : ''}` : each.state } : each,
  )
  const done = marked.filter((each) => each.done).length
  const waiting = marked.find((each) => !each.done && (each.tone === 'b' || each.tone === 'r') && each.state.startsWith('Waiting on'))

  return {
    title: homeward ? 'Bring it back' : 'Ship it',
    sub: gone
      ? 'Everything is in. What happened, line by line.'
      : homeward
        ? 'The papers and the engineer first, then the shipping, then the GRN.'
        : 'Five lines, in any order the gates allow. What you type stays on the movement.',
    progress: `${done} of ${marked.length} done${waiting ? ` · ${waiting.state.toLowerCase().replace(/ · \d+ days?$/, '')}` : ''}`,
    lines: marked,
    foot: homeward
      ? 'The return challan draws itself when the papers and the de-installation are in.'
      : 'A gate reads as the state of a line, never as a refusal on a button that appears later.',
  }
}

/** What a movement recorded after it had gone went without, in words. */
export function goneWithoutLine(codes: readonly string[]): string | null {
  if (!codes.length) return null
  const words: Readonly<Record<string, string>> = {
    NO_DOCKET: 'a docket on file',
    NO_EWAY_BILL: 'an e-way bill number',
    NO_PART_B: 'the e-way bill with Part B',
  }
  const said = codes.map((code) => words[code] ?? code.toLowerCase())
  const joined = said.length === 1 ? said[0] : `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`
  return `Dispatched without ${joined}.`
}
