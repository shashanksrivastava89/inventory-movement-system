/**
 * The docket: every paper a pickup needs, sent to the person standing next to
 * the box.
 *
 * The person who needs them is whoever hands the box to the courier: the demo
 * room's contact when it leaves Chennai, and whoever holds it when it is
 * collected from a customer — on the way onward and on the way home alike.
 * The requestor is copied whenever they are not that person, and the
 * approval matrix's Sales Admin for their lane stands in when the demo room
 * has no address on file. See `docketRecipients`.
 *
 * The envelope has two kinds of paper in it. The challan DIMS drew itself, and
 * it is named by its number. The rest arrive from outside — the waybill slip
 * the carrier sends back, the e-way bill from the government portal — and are
 * uploaded, so they are listed by what they are and what the file is called.
 * Anything that is genuinely attached is named; nothing is promised that is
 * not there.
 *
 * Pure, facts in, email out (C-1) — composed once, carried verbatim in the
 * outbox payload, so what the log records is what the transport will send.
 */

import { carrierName, shortPlaceName } from './carriers'
import { escapeHtml } from './html'
import { inr } from './money'
import { paragraphHtml, rowsTableHtml, type PickupRow } from './pickup-mail'
import { parseBody } from './rich-text'

export interface DocketFacts {
  readonly challanNumber: string
  readonly caseRef: string
  readonly instrument: string
  readonly serialNumber: string | null
  /** True when the box is collected at the origin warehouse (a first leg). */
  readonly pickupAtWarehouse: boolean
  readonly pickupPlaceName: string
  /** Where it is collected, in full — the address a courier drives to. */
  readonly pickupAddress?: string | null | undefined
  readonly pickupContactPhone?: string | null | undefined
  readonly destinationName: string
  readonly destinationCity: string | null
  /** Where it goes, in full, and who receives it there. */
  readonly destinationAddress?: string | null | undefined
  readonly destinationContactName?: string | null | undefined
  readonly destinationContactPhone?: string | null | undefined
  /** What the challan says it is worth: the courier's declared value. */
  readonly declaredValue?: string | null | undefined
  /**
   * The carrier's *code*, as the database holds it, or its name where the
   * caller has already resolved one from the logistics-provider master.
   *
   * It becomes a name here either way — this used to be handed the code and
   * print it, so a customer-facing email said "BLUEDART will collect". A name
   * passes through the lookup unchanged, which is what makes it safe for the
   * caller to resolve it and safe for the caller not to.
   */
  readonly carrierName: string
  /** The waybill, once the slip has come back. Null while only the booking token exists. */
  readonly awbNumber: string | null
  /** What the carrier returned when the pickup was booked. */
  readonly carrierToken?: string | null
  /** Null when the movement is under the threshold and needs none. */
  readonly ewayBillNumber: string | null
  /** The warehouse's own mailbox. Null until the business supplies one. */
  readonly warehouseEmail: string | null
  /** Whose that mailbox is — the name that prints as the pickup contact. */
  readonly warehouseContactName?: string | null | undefined
  /** Who at the origin is expecting a box back. Null when nobody is on file. */
  readonly returnsEmail?: string | null | undefined
  /** True for the trip home, which has a different recipient from the trip out. */
  readonly homeward?: boolean | undefined
  readonly requestorName: string
  readonly requestorEmail: string
  /** The ship-to contact's email, when the booking captured one. */
  readonly shipToContactEmail: string | null
  /**
   * Who hands it over at a customer, where the desk has recorded somebody
   * other than the requestor. Absent, the requestor is the holder.
   */
  readonly pickupContactEmail?: string | null | undefined
  readonly pickupContactName?: string | null | undefined
  /**
   * The Sales Admin the approval matrix names for the requestor's lane (see
   * `laneDesk`). Who a docket reaches when the demo room has no address, so
   * that it lands on the desk that can pass it on rather than on a requestor
   * a thousand kilometres from the box.
   */
  readonly desk?: DocketDesk | null | undefined
  readonly senderName: string
  /**
   * The uploaded papers travelling with this docket, in the order the sender
   * chose them. Empty is legal and says so out loud: a docket with only a
   * challan on it is a real situation (an under-threshold move whose waybill
   * slip has not come back yet), and pretending otherwise is how a warehouse
   * ends up looking for an attachment nobody sent.
   */
  readonly papers?: readonly { readonly label: string; readonly fileName: string }[]
  /**
   * Where the docket can be opened, if this deployment knows its own address.
   *
   * Null on a deployment with no base URL configured, and the body simply
   * carries no link — better than a link to nowhere. The URL is never written
   * into this repository: it comes from the environment at deploy, because a
   * hostname is a deployment fact and not a source file.
   */
  readonly docketUrl?: string | null
}

export interface DocketEmail {
  readonly to: string
  readonly cc: readonly string[]
  readonly subject: string
  /** The whole mail, as plain text: the message, the facts, the sign-off. */
  readonly body: string
  /** The same, as HTML Outlook keeps, with the facts as a table. */
  readonly html: string
  /**
   * The part a person writes: the greeting and what to do. The sender may
   * rewrite it; the facts under it are rendered from the movement, not typed,
   * so a change of papers changes the table and never what they wrote.
   */
  readonly intro: string
  /** The facts, one row each, in the order a warehouse reads them. */
  readonly rows: readonly DocketRow[]
  /** True when the proper SPOC mailbox was missing and the fallback was used. */
  readonly spocMissing: boolean
}

export type DocketRow = PickupRow

/** Lines of a cell, without the empty ones. */
const cell = (...lines: (string | null | undefined)[]): string => lines.filter((line) => !!line?.trim()).join('\n')

/**
 * The facts of a docket as rows: what it is, from where to where, the
 * booking, the e-way bill and every paper in the envelope. Composed once for
 * the text and the table alike.
 */
export function docketRows(facts: DocketFacts): DocketRow[] {
  const carrier = carrierName(facts.carrierName)
  const papers = [
    `Delivery challan ${facts.challanNumber}`,
    ...(facts.ewayBillNumber ? [`E-way bill ${facts.ewayBillNumber}`] : []),
    ...(facts.papers ?? []).map((paper) => `${paper.label} — ${paper.fileName}`),
  ]
  const contact = (name: string | null | undefined, phone: string | null | undefined) =>
    [name, phone].filter((one) => !!one?.trim()).join(' · ') || null
  const value = facts.declaredValue && Number(facts.declaredValue) > 0 ? inr(Number(facts.declaredValue)) : null

  return [
    {
      label: 'Consignment',
      value: cell(`${facts.instrument}${facts.serialNumber ? ` · serial ${facts.serialNumber}` : ''}`, value ? `Declared value ${value}` : null),
    },
    { label: 'Challan', value: `${facts.challanNumber} · ${facts.caseRef}` },
    {
      label: 'Collect from',
      value: cell(facts.pickupPlaceName, facts.pickupAddress, contact(facts.pickupContactName, facts.pickupContactPhone)),
    },
    {
      label: 'Deliver to',
      value: cell(
        facts.destinationName,
        facts.destinationAddress ?? facts.destinationCity,
        contact(facts.destinationContactName, facts.destinationContactPhone),
      ),
    },
    {
      label: 'Carrier',
      value: facts.awbNumber
        ? `${carrier} · waybill ${facts.awbNumber}`
        : `${carrier} · booking token ${facts.carrierToken ?? '—'}`,
    },
    ...(facts.ewayBillNumber ? [{ label: 'E-way bill', value: facts.ewayBillNumber }] : []),
    { label: 'In the envelope', value: papers.join('\n') },
  ]
}

/**
 * The mail around a message: the message, the facts and the sign-off, as text
 * and as HTML. The send renders what the sender wrote through this, so the
 * facts are always the movement's own and the words are always theirs.
 */
export function renderDocket(
  intro: string,
  rows: readonly DocketRow[],
  senderName: string,
): { body: string; html: string } {
  const text = rows.map((row) => `${row.label}: ${row.value.replace(/\n/g, ' · ')}`)
  const body = [intro.trimEnd(), '', ...text, '', senderName, 'Acme DIMS'].join('\n')
  const paragraphs = intro
    .trim()
    .split(/\n{2,}/)
    .map((block, i) => paragraphHtml(linkedHtml(block).replace(/\n/g, '<br>'), i === 0 ? 0 : 12))
    .join('')
  const html =
    `<div style="font:14px/1.5 Arial, Helvetica, sans-serif;color:#1C1F1D;">` +
    paragraphs +
    rowsTableHtml(rows) +
    paragraphHtml(`${escapeHtml(senderName)}<br>Acme DIMS`) +
    `</div>`
  return { body, html }
}

/**
 * A block of plain text as HTML, its links kept as links — read by the same
 * `parseBody` every body in DIMS is read by, so http and https only.
 */
function linkedHtml(block: string): string {
  return parseBody(block)
    .map((run) =>
      run.kind === 'link'
        ? `<a href="${escapeHtml(run.url)}" style="color:#0B6B69;text-decoration:underline;">${escapeHtml(run.text)}</a>`
        : escapeHtml(run.text),
    )
    .join('')
}

/**
 * Who the docket goes to, named.
 *
 * Exported so a screen can say "going to Arjun Pike · arjun.pike@example.com"
 * before the button is pressed, instead of "whoever hands over the box". The
 * person about to send it should know exactly who receives it, and that has to
 * be the same decision the send itself makes — so both read this.
 */
export interface DocketRecipients {
  readonly to: string
  /** The person's name where there is one; a mailbox has none. */
  readonly toName: string | null
  readonly cc: readonly string[]
  /** True when the demo room has no mailbox and somebody else stood in. */
  readonly spocMissing: boolean
  /**
   * Which rule chose `to`, as the To line says it beside the name: "the demo
   * room contact", "handing over the box". The sender should know why an
   * address is there before they decide whether to change it.
   */
  readonly rule: string
  /** What is missing, in a sentence, when somebody stood in. Null when nothing is. */
  readonly note: string | null
}

/** A Sales Admin a docket can fall back to. */
export interface DocketDesk {
  readonly email: string
  readonly name: string
}

/**
 * The Sales Admin for a requestor's lane.
 *
 * The approval matrix names one per row ("Sales Admin" — Jorja on every row
 * today, and a row edited in User Management is read the next time). The row
 * for the booking's own division first, then any active row of theirs, then
 * whoever passed the desk step of the booking. Null when none of those exist
 * — a requestor the matrix does not name, on a booking routed by category.
 */
export function laneDesk(
  lanes: readonly { readonly division: string; readonly desk: { email: string; displayName: string } | null }[],
  division: string | null,
  passedBy: { email: string; displayName: string } | null = null,
): DocketDesk | null {
  const lane = lanes.find((one) => one.desk && one.division === division) ?? lanes.find((one) => one.desk)
  const who = lane?.desk ?? passedBy
  return who ? { email: who.email, name: who.displayName } : null
}

export function docketRecipients(
  facts: Pick<
    DocketFacts,
    | 'pickupAtWarehouse'
    | 'warehouseEmail'
    | 'warehouseContactName'
    | 'returnsEmail'
    | 'homeward'
    | 'requestorEmail'
    | 'requestorName'
    | 'shipToContactEmail'
    | 'pickupContactEmail'
    | 'pickupContactName'
    | 'desk'
  >,
): DocketRecipients {
  const requestor = facts.requestorEmail
  // Each address once, never the one it is already going to.
  const copy = (to: string, ...list: (string | null | undefined)[]) =>
    [...new Set(list.filter((one): one is string => !!one))].filter((one) => one.toLowerCase() !== to.toLowerCase())

  /*
   * A box leaving Chennai: whoever at the demo room hands it to the courier,
   * whose name also prints on the pickup form. Without an address on Master
   * data, the Sales Admin the matrix names for the requestor's lane — the
   * desk can walk over and hand it on; the requestor, who is usually in
   * another city, cannot. The requestor as the last resort, never nobody, and
   * `spocMissing` makes the preview say so rather than look like a send that
   * went where it should.
   */
  if (facts.pickupAtWarehouse && !facts.homeward) {
    if (facts.warehouseEmail) {
      return {
        to: facts.warehouseEmail,
        toName: facts.warehouseContactName ?? null,
        cc: copy(facts.warehouseEmail, requestor),
        spocMissing: false,
        rule: 'the demo room contact',
        note: null,
      }
    }
    if (facts.desk) {
      return {
        to: facts.desk.email,
        toName: facts.desk.name,
        cc: copy(facts.desk.email, requestor),
        spocMissing: true,
        rule: `Sales Admin for ${facts.requestorName}'s bookings`,
        note: `The demo room has no mailbox on file, so this goes to ${facts.desk.name}, the Sales Admin for ${facts.requestorName}.`,
      }
    }
    return {
      to: requestor,
      toName: facts.requestorName,
      cc: [],
      spocMissing: true,
      rule: 'the requestor',
      note: `The demo room has no mailbox on file, so this goes to ${facts.requestorName}.`,
    }
  }

  /*
   * Collected from a customer — onward, or home. The person standing next to
   * the box hands it over, so the papers go to them: the pickup contact the
   * desk recorded, else the requestor who holds it.
   *
   * On the way home this used to be the other way round — to Chennai's
   * returns contact, copying the holder — so the person who had to print the
   * challan and hand it to the courier was only copied, and the person who
   * had nothing to hand over was addressed. Chennai is copied now, so that
   * somebody there still knows a box is coming.
   */
  const holderEmail = facts.pickupContactEmail || requestor
  const holderName = facts.pickupContactEmail ? (facts.pickupContactName ?? null) : facts.requestorName
  if (facts.homeward) {
    const expecting = facts.returnsEmail ?? facts.desk?.email ?? null
    return {
      to: holderEmail,
      toName: holderName,
      cc: copy(holderEmail, requestor, expecting),
      spocMissing: false,
      rule: 'handing over the box',
      note: facts.returnsEmail
        ? null
        : facts.desk
          ? `Nobody at Chennai is on file to expect it, so ${facts.desk.name} is copied.`
          : 'Nobody at Chennai is on file to expect it. Add the returns contact on Master data.',
    }
  }
  return {
    to: holderEmail,
    toName: holderName,
    cc: copy(holderEmail, requestor, facts.shipToContactEmail),
    spocMissing: false,
    rule: 'handing over the box',
    note: null,
  }
}

/** What the sender changed before pressing Send. Absent means what DIMS composed. */
export interface DocketWritten {
  readonly subject?: string | undefined
  readonly body?: string | undefined
  readonly acknowledge?: readonly string[] | undefined
  readonly to?: readonly string[] | undefined
  readonly cc?: readonly string[] | undefined
}

/**
 * Who a docket actually goes to: DIMS's choice, or the one the sender typed.
 *
 * Addresses are compared without case and each is kept once; an address on
 * both lines stays on To. `changed` is what the audit records as readdressed.
 */
export function addressDocket(
  composed: { readonly to: readonly string[]; readonly cc: readonly string[] },
  written: Pick<DocketWritten, 'to' | 'cc'> | undefined,
): { to: string[]; cc: string[]; changed: boolean } {
  const clean = (list: readonly string[]) => [...new Set(list.map((one) => one.trim().toLowerCase()).filter(Boolean))]
  const to = written?.to?.length ? clean(written.to) : clean(composed.to)
  const cc = clean(written?.cc ?? composed.cc).filter((one) => !to.includes(one))
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one, i) => one === b[i])
  const changed = !same(to, clean(composed.to)) || !same(cc, clean(composed.cc).filter((one) => !to.includes(one)))
  return { to, cc, changed }
}

export function composeDocketEmail(facts: DocketFacts): DocketEmail {
  const { to, toName, cc, spocMissing } = docketRecipients(facts)
  // Once, here, rather than five times below — and never the raw code.
  const carrier = carrierName(facts.carrierName)

  const serial = facts.serialNumber ? ` (${facts.serialNumber})` : ''
  const attached = facts.papers ?? []

  /*
    * Greet whoever it actually reaches.
    *
    * It used to greet nobody whenever the pickup was at the warehouse — but
    * the warehouse has no mailbox, so the message went to the requestor with
    * a bare "Hello," and a sentence about a box they were nowhere near.
    */
  const greeted = toName ? ` ${toName.split(/\s+/)[0]}` : ''
  /*
   * The message, and only the message: the facts it used to list in a column
   * of bullets — the challan, the e-way bill, the waybill, every paper — are
   * the table under it now, rendered from the movement rather than typed.
   */
  const lines = [
    `Hello${greeted},`,
    '',
    `${carrier} will collect the ${facts.instrument}${serial} from ${shortPlaceName(facts.pickupPlaceName)}, going to ${
      facts.destinationCity ? `${facts.destinationName}, ${facts.destinationCity}` : facts.destinationName
    }. The details are below.`,
    '',
    `${attached.length ? 'Print the docket and the attached papers, sign' : 'Print the docket, sign'} the challan where marked, and hand the papers to the courier with the box. ${
      facts.awbNumber
        ? 'The waybill number below is what the courier will quote.'
        : 'Quote the booking token below; the courier brings the waybill slip.'
    }`,
  ]
  /**
   * One link, in the notation every body in DIMS uses for them.
   *
   * A docket that says "print the docket" and gives no way to reach it is asking
   * somebody to go and find DIMS, log in, and search for a challan number they
   * are holding in an email.
   */
  if (facts.docketUrl) {
    lines.push('', `Open it here: [the docket for ${facts.challanNumber}](${facts.docketUrl})`)
  }
  if (spocMissing) {
    lines.push(
      '',
      'This came to you because the demo room has no mailbox on file — pass it on to whoever hands over the box.',
    )
  }
  const intro = lines.join('\n')
  const rows = docketRows(facts)
  const { body, html } = renderDocket(intro, rows, facts.senderName)

  return {
    to,
    cc,
    subject: `${facts.challanNumber} — papers for the ${carrier} pickup (${facts.caseRef})`,
    body,
    html,
    intro,
    rows,
    spocMissing,
  }
}
