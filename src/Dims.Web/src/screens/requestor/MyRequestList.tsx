/**
 * One of their requests, drawn the same way on both of the requester's lists.
 *
 * Your requests and All your requests are one table (29-Sep-2026: "yes, same
 * treatment for the requester's lists"), as the desk's two are. Each column
 * holds one kind of thing in one form: which booking and what for, the
 * instrument, whose customer and where, where it is in the one vocabulary
 * (`domain/stage.ts`), their next step, and when it last moved. The two had
 * drifted apart the way the desk's had -- the home read the stage table's
 * words and All your requests the words from before it ("Being packed at
 * Chennai" where the home said "Preparing for dispatch"), under headers that
 * named one column two ways ("Where it is" and "Status", "Requested" and
 * "Updated") -- so both draw `myRequestColumns` and `OrderCard`, and neither
 * may declare columns of its own.
 *
 * Their words only: their own reference, no challan and no case, and never a
 * stage's quiet line, which is the desk's. The next step is their card's first
 * button, and the row opens where it is taken (`rowHrefOf`), as a desk row does.
 */

import { cardOf, requesterNext, type RequesterCard } from '../../domain/requester-home'
import type { RequestorItem } from '../../domain/requestor'
import { Ident, StagePill, updatedWords, type GridColumn } from '../../ui'

/** Their next step, where a row says it: the button that is theirs, else who it waits on. */
function TheirStep({ item, card }: { item: RequestorItem; card: RequesterCard }) {
  const next = requesterNext(item, card)
  return (
    <span className="nextstep">
      {card.primary ? <span className="ns-act">{card.primary.label}</span> : null}
      {!card.primary && next ? <span className={`ns-wait t-${card.tone}`}>{next}</span> : null}
      {!next ? <span className="ns-note">Nothing to do</span> : null}
    </span>
  )
}

/** The table's columns: which booking and what for, the instrument, where to, where it is, their next step, when it moved. */
export function myRequestColumns(now: Date): readonly GridColumn<RequestorItem>[] {
  const card = (item: RequestorItem) => cardOf(item, now)
  return [
    {
      key: 'ref',
      label: 'Reference',
      sortValue: (item) => item.ref,
      sortWords: ['A to Z', 'Z to A'],
      render: (item) => (
        <>
          <span className="gmain ref">{item.ref}</span>
          <span className="sub">{[item.purpose, item.allowanceDays ? `${item.allowanceDays} days` : null].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    {
      key: 'instrument',
      label: 'Instrument',
      sortValue: (item) => item.title,
      sortWords: ['A to Z', 'Z to A'],
      render: (item) => <span className="gmain">{item.title}</span>,
    },
    {
      key: 'customer',
      label: 'Customer',
      sortValue: (item) => item.customer,
      sortWords: ['A to Z', 'Z to A'],
      render: (item) => (
        <>
          <span className="gmain">{item.customer ?? '—'}</span>
          <span className="sub">
            <Ident where={item.where} role={item.facing} from={item.from}>
              {null}
            </Ident>
          </span>
        </>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      // The stage keys run in the order a booking meets them: A1 before B2 before D3.
      sortValue: (item) => item.facts.key,
      sortWords: ['Earliest stage first', 'Furthest along first'],
      render: (item) => {
        const line = card(item).sub
        return (
          <>
            <StagePill facts={item.facts} reader="requester" size="sm" />
            {line ? <span className="sub">{line}</span> : null}
          </>
        )
      },
    },
    {
      key: 'next',
      label: 'Next step',
      render: (item) => <TheirStep item={item} card={card(item)} />,
    },
    {
      key: 'updated',
      label: 'Updated',
      minor: true,
      sortValue: (item) => item.lastActivityAt,
      sortWords: ['Oldest first', 'Newest first'],
      render: (item) => <span className="when">{updatedWords(item.lastActivityAt)}</span>,
    },
  ]
}
