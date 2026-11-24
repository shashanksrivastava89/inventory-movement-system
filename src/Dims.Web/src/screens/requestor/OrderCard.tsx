/**
 * A booking, as a requester's lists draw it in their List view (28-Sep-2026):
 * like an order. Both lists, since 29-Sep: they are one table
 * (`MyRequestList.tsx`), and this is its list.
 *
 * A strip with when it was asked for, for whom, what for and its reference;
 * then where it is as a headline in the status word, the instrument, one line
 * of facts, and the buttons that are theirs. Each button opens the booking
 * with the sheet it names already up (`?do=`), so a tap here is one tap there.
 */

import { paths } from '../../app/routes'
import type { RequesterCard } from '../../domain/requester-home'
import type { RequestorItem } from '../../domain/requestor'
import { formatDate } from '../../lib/format'
import { Cta, Link, PillButton, PlaceTile } from '../../ui'

/** Where one of their acts is taken: the booking with that sheet already up. */
function actHref(item: RequestorItem, act: string): string {
  return act === 'edit' ? item.href : `${paths.request(item.requestId ?? '')}?do=${encodeURIComponent(act)}`
}

/**
 * Where a row opens: where their next step is taken, where they have one --
 * the card's first button -- else the booking. The desk's rows open where the
 * desk's step is taken the same way (28-Sep-2026).
 */
export function rowHrefOf(item: RequestorItem, card: RequesterCard): string {
  return card.primary ? actHref(item, card.primary.act) : item.href
}

export function OrderCard({ item, card }: { item: RequestorItem; card: RequesterCard }) {
  const to = (act: string) => actHref(item, act)
  const view = item.requestId ? paths.request(item.requestId) : item.href
  const urgent = card.tone === 'y' || card.tone === 'r'
  return (
    <article className={`card order${urgent ? ' urgent' : ''}`}>
      <div className="or-strip">
        <span>
          <b>Requested</b>
          <span>{formatDate(item.createdAt)}</span>
        </span>
        <span>
          <b>For</b>
          <span>{[item.customer, item.where].filter(Boolean).join(', ') || '—'}</span>
        </span>
        <span>
          <b>Purpose</b>
          <span>{[item.purpose, item.allowanceDays ? `${item.allowanceDays} days` : null].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="or-spacer" />
        <span className="or-ref">
          <b>Request</b>
          <span className="mono">{item.ref}</span>
        </span>
      </div>
      <div className="or-body">
        <span className="or-glyph">
          <PlaceTile place={item.place} />
        </span>
        <span className="or-words">
          <span className={`or-head t-${card.tone}`}>{card.headline}</span>
          <span className="or-what">{card.what}</span>
          <span className="or-sub">{card.sub}</span>
        </span>
        <span className="or-acts">
          {card.primary ? <Cta href={to(card.primary.act)}>{card.primary.label}</Cta> : null}
          {card.secondary ? (
            <PillButton href={to(card.secondary.act)}>{card.secondary.label}</PillButton>
          ) : null}
          <Link href={view} className="or-view">
            {card.tertiary}
          </Link>
        </span>
      </div>
    </article>
  )
}
