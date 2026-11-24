/**
 * A requester's home (28-Sep-2026, the canvas after Jorja's 25-Sep review).
 *
 * Six tiles -- Action needed, Awaiting approval, Arriving, On demo, Returning,
 * Completed -- each a filter, pressed again to show everything; and under them
 * a card per booking that reads like an order: a headline in the status word
 * ("Expected 22-Sep — did it arrive?"), the instrument, one line of facts, and
 * the buttons that are theirs. Drafts are a line under the list, never a tile.
 *
 * Their vocabulary is Forward and Return: no leg status, no case reference, no
 * challan number reaches a card. Pure (C-1).
 */

import type { RequesterGroup, StageFacts } from './stage'
import { phaseOfStage, shortDay, STAGE_ORDER, STAGE_WORDS, toneFor, waitLine, type Tone } from './stage'
import { carrierName, firstNameOf } from './journey/names'
import type { RequestorItem } from './requestor'

export type RequesterTile = Exclude<RequesterGroup, 'draft' | 'ended'>

export interface RequesterTileSpec {
  readonly key: RequesterTile
  readonly label: string
  readonly tone: Tone
}

export const REQUESTER_TILES: readonly RequesterTileSpec[] = [
  { key: 'action', label: 'Action needed', tone: 'y' },
  { key: 'approval', label: 'Awaiting approval', tone: 'b' },
  { key: 'arriving', label: 'Arriving', tone: 'b' },
  { key: 'demo', label: 'On demo', tone: 'g' },
  { key: 'returning', label: 'Returning', tone: 'g' },
  { key: 'done', label: 'Completed', tone: 'k' },
]

/** On the home: everything but drafts and bookings that never happened. */
export function onTheHome(item: RequestorItem): boolean {
  return !item.facts.groups.includes('draft') && !item.facts.groups.includes('ended')
}

export function inTile(item: RequestorItem, tile: RequesterTile | null): boolean {
  return onTheHome(item) && (tile === null || item.facts.groups.includes(tile))
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** The sentence on each tile: what is under it, said when it is empty too. */
export function tileSentence(tile: RequesterTile, items: readonly RequestorItem[], now: Date = new Date()): string {
  const rows = items.filter((item) => inTile(item, tile))
  const keyed = (...keys: string[]) => rows.filter((item) => keys.includes(item.facts.key)).length
  switch (tile) {
    case 'action': {
      const parts: string[] = []
      if (keyed('C2')) parts.push(keyed('C2') === 1 ? 'confirm a delivery' : `confirm ${keyed('C2')} deliveries`)
      if (keyed('D1')) parts.push('record an installation')
      if (keyed('D3', 'D4')) parts.push(keyed('D3', 'D4') === 1 ? 'finish a demo' : `finish ${keyed('D3', 'D4')} demos`)
      if (keyed('E3')) parts.push('a paper to send')
      if (rows.some((item) => item.facts.requesterAct === 'Record the de-installation')) parts.push('record a de-installation')
      if (keyed('A3')) parts.push('a booking to change')
      if (rows.some((item) => item.facts.requesterAct === 'Hand over to the courier')) parts.push('a box to hand over')
      return parts.length ? parts.slice(0, 3).join(' · ') : 'Nothing needs you.'
    }
    case 'approval': {
      if (!rows.length) return 'Nothing is waiting on an approver.'
      const oldest = [...rows].sort((a, b) => (b.facts.waitDays ?? 0) - (a.facts.waitDays ?? 0))[0]
      const who = oldest?.facts.waitsOn
      return who && oldest?.facts.waitDays !== null
        ? `with ${who} · ${n(oldest?.facts.waitDays ?? 0, 'day')}`
        : `${rows.length} with Sales Admin`
    }
    case 'arriving': {
      const preparing = rows.filter((item) => item.facts.key.startsWith('B')).length
      const shipped = rows.filter((item) => item.facts.key === 'C1' || item.facts.key === 'C2').length
      const parts = [preparing ? `${preparing} preparing for dispatch` : '', shipped ? `${shipped} shipped` : ''].filter(Boolean)
      return parts.length ? parts.join(' · ') : 'Nothing is on its way to you.'
    }
    case 'demo': {
      const dues = rows.map((item) => dueOf(item)).filter((due): due is string => !!due).sort()
      return dues[0] ? `nearest due back ${shortDay(dues[0], now)}` : rows.length ? `${n(rows.length, 'demo')} running` : 'Nothing is out with you.'
    }
    case 'returning': {
      const held = keyed('E3')
      return held ? `${held} on hold for papers` : rows.length ? `${rows.length} on the way back` : 'Nothing is coming back.'
    }
    default:
      return rows.length ? 'returned and closed' : 'Nothing has come all the way round yet.'
  }
}

/** The day a demo is owed back, off its movement. */
function dueOf(item: RequestorItem): string | null {
  return item.leg?.legDueDate ?? item.backBy
}

export interface RequesterCard {
  readonly headline: string
  readonly tone: Tone
  readonly what: string
  readonly sub: string
  /** Theirs to press, in order: the step needed, then one they may take. */
  readonly primary: { readonly label: string; readonly act: string } | null
  readonly secondary: { readonly label: string; readonly act: string } | null
  readonly tertiary: string
}

/** A card's words: the headline in the status word, one line of facts, the buttons that are theirs. */
export function cardOf(item: RequestorItem, now: Date = new Date()): RequesterCard {
  const facts: StageFacts = item.facts
  const leg = item.leg
  const day = (at: string | null | undefined) => shortDay(at, now)
  const courier = leg ? carrierName(leg.carrierCode) : ''
  const tone = toneFor(facts, 'requester')
  const base = { tone, what: item.title, tertiary: 'View the request' }
  const act = (label: string, key: string) => ({ label, act: key })
  switch (facts.key) {
    // A draft is theirs to finish: its row on All your requests opens the wizard where it stopped.
    case 'A1':
      return { ...base, headline: facts.status, sub: facts.detail, primary: act('Finish and submit', 'edit'), secondary: null }
    case 'A2':
    case 'A6':
      return {
        ...base,
        headline: `${facts.status} · ${facts.detail}${facts.waitDays ? ` · ${n(facts.waitDays, 'day')}` : ''}`,
        sub: facts.key === 'A6' ? 'Reviewed by Sales Admin · a unit is held for you' : 'The FAS reviewer checks it before Sales Admin',
        primary: null,
        secondary: null,
      }
    case 'A4':
    case 'A5':
      return {
        ...base,
        headline: 'With Sales Admin · checking',
        sub: facts.key === 'A5' ? 'No unit is free yet · Sales Admin assigns one when it frees' : `Sent ${facts.when.replace('submitted ', '')}`,
        primary: null,
        secondary: null,
      }
    // Declined: the way on is a changed booking, a press away on the card (`?do=clone`).
    case 'A7':
      return { ...base, headline: facts.status, sub: facts.detail, primary: null, secondary: act('Clone request', 'clone') }
    case 'A3':
      return { ...base, headline: 'Returned for changes — edit and send it again', sub: 'Sales Admin or an approver sent it back', primary: act('Edit and resubmit', 'edit'), secondary: null }
    case 'B1':
    case 'B2':
    case 'B3':
    case 'B4':
    case 'E5':
      return facts.homeward
        ? { ...base, headline: 'Returning · pickup being arranged', sub: 'Sales Admin books the collection', primary: null, secondary: null }
        : {
            ...base,
            headline: 'Preparing for dispatch',
            sub: ['Chennai demo room', leg?.pickupDate ? `${courier || 'the carrier'} collects ${day(leg.pickupDate)}` : null]
              .filter(Boolean)
              .join(' · '),
            primary: null,
            secondary: null,
          }
    case 'B5':
      return facts.requesterAct
        ? {
            ...base,
            headline: `Pickup scheduled — hand the box over${leg?.pickupDate ? ` on ${day(leg.pickupDate)}` : ''}`,
            sub: [courier || 'The carrier', leg?.carrierToken ? `token ${leg.carrierToken}` : null, 'the papers go with the box'].filter(Boolean).join(' · '),
            primary: act('It has gone', 'handover'),
            secondary: null,
          }
        : { ...base, headline: facts.status, sub: 'Leaving Chennai with the courier', primary: null, secondary: null }
    case 'C1':
      return {
        ...base,
        headline: `Shipped · ${facts.when}`,
        sub: [`Shipped ${day(leg?.dispatchedAt)}`, courier || null, leg?.awbNumber ? `AWB ${leg.awbNumber}` : null].filter(Boolean).join(' · '),
        primary: null,
        secondary: act('Yes, it arrived', 'deliver'),
      }
    case 'C2':
      return {
        ...base,
        headline: `${facts.detail.split(' · ')[0]?.replace('expected', 'Expected') ?? 'Expected'} — did it arrive?`,
        sub: [`Shipped ${day(leg?.dispatchedAt)}`, courier || null, leg?.awbNumber ? `AWB ${leg.awbNumber}` : null, 'nobody has confirmed the delivery']
          .filter(Boolean)
          .join(' · '),
        primary: act('Yes, it arrived', 'deliver'),
        secondary: act('Not yet', 'notyet'),
      }
    case 'D1':
      return {
        ...base,
        headline: 'Delivered — record the installation',
        sub: [`Delivered ${day(leg?.deliveredAt)}`, 'the demo clock starts at the installation'].join(' · '),
        primary: act('Record the installation', 'install'),
        secondary: null,
      }
    case 'D2':
      return {
        ...base,
        headline: `On demo${dueOf(item) ? ` · due back ${day(dueOf(item))}` : ''}`,
        sub: [leg?.deliveredAt ? `Delivered ${day(leg.deliveredAt)}` : null, leg?.installedAt ? `installed ${day(leg.installedAt)}` : null, facts.detail.split(' · ')[0]]
          .filter(Boolean)
          .join(' · '),
        primary: null,
        secondary: act('Finish the demo early', 'finish'),
      }
    case 'D3':
      return {
        ...base,
        headline: `${facts.status} · ${facts.when.replace('due back in ', '')}`,
        sub: `On demo since ${day(leg?.installedAt ?? leg?.deliveredAt)} · Sales Admin books the collection unless you say otherwise`,
        primary: act('Finish the demo', 'finish'),
        secondary: act('Request more time', 'time'),
      }
    case 'D4':
      return {
        ...base,
        headline: `${facts.status} — finish the demo`,
        sub: `${facts.detail} · your manager is copied from 14 days over`,
        primary: act('Finish the demo', 'finish'),
        secondary: act('Request more time', 'time'),
      }
    case 'D5':
      return { ...base, headline: `More time asked · ${facts.detail.split(' · ')[1] ?? ''}`, sub: facts.detail.split(' · ')[0] ?? '', primary: null, secondary: null }
    case 'E1':
    case 'E2':
      return {
        ...base,
        headline: facts.requesterAct ? 'Demo finished — record the de-installation' : 'Demo finished · Sales Admin arranges the return',
        sub: [`Finished ${day(leg?.releasedAt)}`, facts.key === 'E2' ? 'going on to another customer' : 'the pickup is booked once the papers are in'].join(' · '),
        primary: facts.requesterAct ? act(facts.requesterAct, 'deinstall') : null,
        secondary: null,
      }
    case 'E3':
      return {
        ...base,
        headline: `Return on hold — ${facts.detail}`,
        sub: `Demo finished · the pickup is booked once the papers are in`,
        primary: act(facts.requesterAct ?? 'Upload the papers', 'upload'),
        secondary: null,
      }
    case 'E4':
      return { ...base, headline: 'Returning · record the de-installation', sub: facts.detail, primary: act('Record the de-installation', 'deinstall'), secondary: null }
    case 'C3':
      return { ...base, headline: `On its way back · ${facts.when}`, sub: facts.detail, primary: null, secondary: null }
    case 'F1':
    case 'F2':
      return {
        ...base,
        headline: facts.status === 'Sent on to another customer' ? facts.status : `Returned · received at Chennai ${day(leg?.grnRecordedAt)}`,
        // F1's own line is the desk's ("GRN recorded · case to close"); theirs is that it is home.
        sub: facts.key === 'F1' ? 'Back at Chennai · Sales Admin closes it' : facts.detail || 'Closed',
        primary: null,
        secondary: null,
        tertiary: 'View the request and papers',
      }
    default:
      return { ...base, headline: facts.status, sub: facts.detail, primary: null, secondary: null }
  }
}

/**
 * Their next step in words, as the table's Next step column and the export say
 * it: the card's first button where one is theirs, else who it waits on and how
 * long. Never the stage's quiet line, which is the desk's ("record the GRN when
 * it lands").
 */
export function requesterNext(item: RequestorItem, card: RequesterCard): string {
  return card.primary?.label ?? waitLine(item.facts, 'requester') ?? ''
}

/**
 * The Status filter over a requester's two tables -- the same filter on their
 * home and on All your requests (29-Sep-2026), because they are one table: the
 * status words present, each with how many, in the order a booking meets them,
 * under the journey's phases. The desk's filter names the desk's steps
 * ("Docket to send"), which are none of theirs, so four "Preparing for
 * dispatch" rows are one choice here.
 */
export function requesterStatusChoices(
  rows: readonly { readonly facts: StageFacts }[],
): { value: string; label: string; group: string }[] {
  const counted = new Map<string, number>()
  for (const row of rows) counted.set(STAGE_WORDS[row.facts.key], (counted.get(STAGE_WORDS[row.facts.key]) ?? 0) + 1)
  const offered = new Set<string>()
  const choices: { value: string; label: string; group: string }[] = []
  for (const key of STAGE_ORDER) {
    const word = STAGE_WORDS[key]
    if (!counted.has(word) || offered.has(word)) continue
    offered.add(word)
    choices.push({ value: word, label: `${word} (${counted.get(word) ?? 0})`, group: phaseOfStage(key) })
  }
  return choices
}

/** Whether a row says the status word a choice names: "Due back 10-Oct" is Due back. */
export function hasStatus(item: { readonly facts: StageFacts }, word: string): boolean {
  return STAGE_WORDS[item.facts.key] === word
}

/** Their steps first, then whatever was raised last. */
export function homeOrder(a: RequestorItem, b: RequestorItem): number {
  const mine = (item: RequestorItem) => (item.facts.groups.includes('action') ? 0 : item.facts.groups.includes('done') ? 2 : 1)
  return mine(a) - mine(b) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
}

/** The line under the home's heading: their name, and how much needs them. */
export function homeLine(displayName: string | null | undefined, items: readonly RequestorItem[]): string {
  const first = firstNameOf(displayName)
  const need = items.filter((item) => inTile(item, 'action')).length
  const lead = first ? `${first}, here is where each of your demo instruments is.` : 'Here is where each of your demo instruments is.'
  return need ? `${lead} ${need === 1 ? 'One needs' : `${need} need`} something from you.` : lead
}
