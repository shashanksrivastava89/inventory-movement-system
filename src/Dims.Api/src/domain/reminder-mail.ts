/**
 * What each reminder says (28-Sep-2026, the canvas's mail artboard).
 *
 * Subject, one line saying what is asked, a headline, a paragraph, two buttons
 * and the facts as a table: a mail somebody can act on from their phone
 * without opening anything else. The buttons open DIMS on the booking with the
 * sheet they name already up (`?do=`); they are links, not one-tap answers --
 * DIMS asks the reader to sign in as it always does, and the mail says so
 * rather than promising a tap that decides for them.
 *
 * HTML with inline styles, literal colours and Arial, which is what Outlook's
 * Word engine keeps. Every value is escaped. Pure (C-1).
 */

import { dayLabel } from './dates'
import type { ReminderRule } from './reminders'

export interface ReminderMailFacts {
  readonly rule: ReminderRule
  readonly instrument: string
  readonly serialNumber: string | null
  readonly customer: string
  readonly city: string | null
  readonly address: string | null
  readonly requestorName: string
  readonly requestId: string | null
  readonly caseRef: string
  readonly carrier: string | null
  readonly awbNumber: string | null
  readonly purpose: string
  readonly allowanceDays: number | null
  readonly dispatchedAt: Date | null
  readonly expectedAt: Date | null
  readonly deliveredAt: Date | null
  readonly installedAt: Date | null
  /** The day it is owed back, and whether that is the date they gave or the allowance. */
  readonly dueAt: Date | null
  readonly plannedReturnDate: Date | null
  readonly daysOver?: number | undefined
  readonly copyManager?: boolean | undefined
  /** The collection, where the trip home is booked. */
  readonly pickupDate: Date | null
  /** Where the app lives, from `APP_BASE_URL`; without it the mail carries no links. */
  readonly baseUrl: string | null
  readonly now: Date
}

export interface ReminderMail {
  readonly subject: string
  readonly body: string
  readonly html: string
}

interface Shape {
  readonly subject: string
  readonly ball: string
  readonly action: boolean
  readonly headline: string
  readonly paragraph: string
  readonly yes: { readonly label: string; readonly act: string } | null
  readonly no: { readonly label: string; readonly act: string } | null
  readonly note: string
  readonly facts: readonly (readonly [string, string])[]
}

const esc = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name
const day = (at: Date | null | undefined) => (at ? dayLabel(at) : '—')
const shortDay = (at: Date | null | undefined) => (at ? dayLabel(at).slice(0, 6) : '—')
const daysFrom = (from: Date | null, to: Date) =>
  from ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 86_400_000)) : null

function shapeOf(f: ReminderMailFacts): Shape {
  const unit = [f.instrument, f.serialNumber].filter(Boolean).join(' · ')
  const at = [f.customer, f.city].filter(Boolean).join(', ')
  const running = daysFrom(f.installedAt ?? f.deliveredAt, f.now)
  const dayOf = running !== null && f.allowanceDays ? `day ${running} of ${f.allowanceDays}` : null
  const shipped = [day(f.dispatchedAt), f.carrier, f.awbNumber ? `AWB ${f.awbNumber}` : null].filter(Boolean).join(' · ')
  const which =
    f.plannedReturnDate && f.dueAt && f.plannedReturnDate.getTime() === f.dueAt.getTime()
      ? 'the date you gave at booking'
      : `the ${f.allowanceDays ?? ''}-day allowance${f.plannedReturnDate ? ` (you gave ${shortDay(f.plannedReturnDate)} at booking)` : ''}`.replace('the -day', 'the')
  const left = f.dueAt ? Math.round((f.dueAt.getTime() - f.now.getTime()) / 86_400_000) : null

  switch (f.rule) {
    case 'SHIPPED':
      return {
        subject: `Shipped · arriving around ${shortDay(f.expectedAt)} · ${f.instrument} for ${at}`,
        ball: 'On its way · nothing to do',
        action: false,
        headline: `The ${f.instrument} is on its way to ${f.customer}.`,
        paragraph: `It left Chennai on ${day(f.dispatchedAt)} and should arrive around ${day(f.expectedAt)}. DIMS asks you to confirm it when it has.`,
        yes: null,
        no: null,
        note: '',
        facts: [
          ['Instrument', unit],
          ['To', [f.customer, f.address].filter(Boolean).join(', ')],
          ['Shipped', shipped],
          ['Expected', `around ${day(f.expectedAt)}`],
        ],
      }
    case 'HAS_IT_ARRIVED':
      return {
        subject: `Has it arrived? · ${f.instrument} for ${at}`,
        ball: 'Action needed · confirm the delivery',
        action: true,
        headline: `Has the ${f.instrument} reached ${at}?`,
        paragraph: `It was shipped on ${day(f.dispatchedAt)} and expected around ${day(f.expectedAt)}. Nobody has confirmed the delivery. Say the day it came, or that it has not.`,
        yes: { label: 'Yes, it arrived', act: 'deliver' },
        no: { label: 'Not yet', act: 'notyet' },
        note: 'Installed as well? Say both at once in DIMS.',
        facts: [
          ['Instrument', unit],
          ['To', [f.customer, f.address].filter(Boolean).join(', ')],
          ['Shipped', shipped],
          ['Expected', `around ${day(f.expectedAt)}`],
          ['Next', 'Is it installed? — three days after it arrives, if nobody has said'],
        ],
      }
    case 'IS_IT_INSTALLED':
      return {
        subject: `Is it installed? · ${f.instrument} at ${at}`,
        ball: 'Action needed · record the installation',
        action: true,
        headline: `Has the engineer installed the ${f.instrument}?`,
        paragraph: `It arrived on ${day(f.deliveredAt)}. The demo clock starts at the installation, so the ${f.allowanceDays ?? ''} days are not counting yet.`.replace('the  days', 'the demo days'),
        yes: { label: 'Installed — record the day', act: 'install' },
        no: null,
        note: 'The engineer has not been yet? Nothing to do; DIMS asks again later.',
        facts: [
          ['Instrument', unit],
          ['At', [f.customer, f.address].filter(Boolean).join(', ')],
          ['Delivered', day(f.deliveredAt)],
          ['Purpose', [f.purpose, f.allowanceDays ? `${f.allowanceDays} days from installation` : null].filter(Boolean).join(' · ')],
        ],
      }
    case 'DUE_BACK_15':
    case 'DUE_BACK_7':
    case 'DUE_BACK_0':
      return {
        subject: `${f.rule === 'DUE_BACK_0' ? 'Due back today' : `Due back ${shortDay(f.dueAt)}`} · ${f.instrument} at ${at}`,
        ball: 'Action needed · finish the demo, or request more time',
        action: true,
        headline:
          f.rule === 'DUE_BACK_0'
            ? `The ${f.instrument} at ${f.customer} is due back today.`
            : `The ${f.instrument} at ${f.customer} is due back on ${day(f.dueAt)}.`,
        paragraph:
          f.rule === 'DUE_BACK_0'
            ? 'Sales Admin books the collection for today unless you say otherwise. This same note went to the desk.'
            : `That is ${which}, in ${left} ${left === 1 ? 'day' : 'days'}. Sales Admin books the collection for that day unless you say otherwise. This same note went to the desk.`,
        yes: { label: 'Finished — collect it', act: 'finish' },
        no: { label: 'Request more time', act: 'time' },
        note: 'More time opens DIMS for the date and the reason; the approver the matrix names decides.',
        facts: [
          ['Instrument', unit],
          ['At', [f.customer, f.address].filter(Boolean).join(', ')],
          ['Installed', [day(f.installedAt ?? f.deliveredAt), dayOf].filter(Boolean).join(' · ')],
          ['Due back', `${day(f.dueAt)} · ${which}`],
          ['Then', 'a note at 7 days, on the day, and weekly after; your manager is copied at 14 days over'],
        ],
      }
    case 'OVERDUE':
      return {
        subject: `Overdue · ${f.daysOver ?? 0} days · ${f.instrument} at ${at}`,
        ball: 'Action needed · finish the demo, or request more time',
        action: true,
        headline: `The ${f.instrument} at ${f.customer} was due back on ${day(f.dueAt)}.`,
        paragraph: `It is ${f.daysOver ?? 0} days over. Finish the demo so Sales Admin can book the collection, or ask for more time.${f.copyManager ? ' Your manager is copied from fourteen days over.' : ''}`,
        yes: { label: 'Finished — collect it', act: 'finish' },
        no: { label: 'Request more time', act: 'time' },
        note: 'This note comes weekly until the demo is finished.',
        facts: [
          ['Instrument', unit],
          ['At', [f.customer, f.address].filter(Boolean).join(', ')],
          ['Was due', `${day(f.dueAt)} · ${which}`],
          ['Over by', `${f.daysOver ?? 0} days`],
        ],
      }
    case 'PICKUP_SCHEDULED':
      return {
        subject: `Pickup scheduled · ${f.carrier ?? 'the carrier'}${f.pickupDate ? ` collects on ${shortDay(f.pickupDate)}` : ''} · ${f.instrument}`,
        ball: 'Action needed · hand over the box with the papers',
        action: true,
        headline: `${f.carrier ?? 'The carrier'} is booked to collect the ${f.instrument} from ${f.customer}.`,
        paragraph: `${f.pickupDate ? `Collection is on ${day(f.pickupDate)}. ` : ''}Hand the box over with the papers the docket lists, then say it has gone.`,
        yes: { label: 'It has gone', act: 'handover' },
        no: null,
        note: '',
        facts: [
          ['Instrument', unit],
          ['From', [f.customer, f.address].filter(Boolean).join(', ')],
          ['Carrier', f.carrier ?? '—'],
          ['Collects', day(f.pickupDate)],
        ],
      }
    case 'NOT_RECEIVED_YET':
      return {
        subject: `Not received yet · ${f.instrument} from ${at}`,
        ball: 'Next step · chase the courier',
        action: true,
        headline: `The ${f.instrument} left ${f.customer} on ${day(f.dispatchedAt)} and has not reached Chennai.`,
        paragraph: `A week on the road home is longer than a trip takes. Chase ${f.carrier ?? 'the carrier'} with the airway bill, or record the GRN if it has landed.`,
        yes: null,
        no: null,
        note: '',
        facts: [
          ['Instrument', unit],
          ['From', at],
          ['Left', shipped],
          ['Case', f.caseRef],
        ],
      }
  }
}

/** The mail for one reminder, as text and as HTML. */
export function composeReminderMail(f: ReminderMailFacts): ReminderMail {
  const shape = shapeOf(f)
  const link = (act: string) =>
    f.baseUrl && f.requestId ? `${f.baseUrl.replace(/\/+$/, '')}/requests/${f.requestId}?do=${encodeURIComponent(act)}` : null
  const open = f.baseUrl && f.requestId ? `${f.baseUrl.replace(/\/+$/, '')}/requests/${f.requestId}` : null
  const greeting = `Hello ${first(f.requestorName)},`

  const text = [
    greeting,
    '',
    shape.ball,
    shape.headline,
    '',
    shape.paragraph,
    '',
    ...(shape.yes && link(shape.yes.act) ? [`${shape.yes.label}: ${link(shape.yes.act)}`] : []),
    ...(shape.no && link(shape.no.act) ? [`${shape.no.label}: ${link(shape.no.act)}`] : []),
    ...(shape.note ? [shape.note, ''] : []),
    ...shape.facts.map(([k, v]) => `${k}: ${v}`),
    '',
    ...(open ? [`Open it in DIMS: ${open}`] : []),
    'DIMS · Demo Inventory Movement System · Acme Life Sciences (India) Pvt. Ltd., Chennai.',
  ].join('\n')

  const button = (label: string, href: string, primary: boolean) =>
    `<a href="${esc(href)}" style="display:inline-block;padding:12px 20px;border-radius:8px;${
      primary ? 'background:#123768;color:#FFFFFF;' : 'background:#FFFFFF;color:#123768;border:1px solid #C4CDD9;'
    }font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;text-decoration:none;margin:0 12px 8px 0;">${esc(label)}</a>`
  const buttons = [
    shape.yes && link(shape.yes.act) ? button(shape.yes.label, link(shape.yes.act) ?? '', true) : '',
    shape.no && link(shape.no.act) ? button(shape.no.label, link(shape.no.act) ?? '', false) : '',
  ].join('')
  const ball = shape.action
    ? 'background:#FEF6DC;color:#875D06;'
    : 'background:#E3F3F9;color:#0B6485;'
  const rows = shape.facts
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #E1E6EE;color:#566377;width:140px;vertical-align:top;">${esc(k)}</td><td style="padding:8px 0;border-top:1px solid #E1E6EE;vertical-align:top;color:#0F1B2D;">${esc(v)}</td></tr>`,
    )
    .join('')

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#0F1B2D;font-size:14px;line-height:1.55;max-width:640px;">',
    `<p style="margin:0 0 16px;">${esc(greeting)}</p>`,
    `<p style="margin:0 0 6px;"><span style="display:inline-block;border-radius:999px;padding:4px 11px;font-size:13px;font-weight:bold;${ball}">${esc(shape.ball)}</span></p>`,
    `<p style="margin:0 0 14px;font-size:21px;font-weight:bold;line-height:1.3;">${esc(shape.headline)}</p>`,
    `<p style="margin:0 0 16px;">${esc(shape.paragraph)}</p>`,
    buttons ? `<p style="margin:0 0 8px;">${buttons}</p>` : '',
    shape.note ? `<p style="margin:0 0 14px;font-size:12px;color:#566377;">${esc(shape.note)}</p>` : '',
    `<table style="border-collapse:collapse;width:100%;font-size:13px;">${rows}</table>`,
    open
      ? `<p style="margin:16px 0 0;font-size:12.5px;color:#566377;">Or <a href="${esc(open)}" style="color:#245DA3;">open it in DIMS</a>. The buttons open DIMS; it asks you to sign in as usual.</p>`
      : '',
    '<p style="margin:16px 0 0;padding-top:14px;border-top:1px solid #E1E6EE;font-size:11.5px;color:#8793A5;">DIMS · Demo Inventory Movement System · Acme Life Sciences (India) Pvt. Ltd., Chennai.</p>',
    '</div>',
  ].join('')

  return { subject: shape.subject, body: text, html }
}
