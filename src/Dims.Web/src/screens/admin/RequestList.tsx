/**
 * One request, drawn the same way on both of the desk's request screens.
 *
 * Active requests and All requests are one table (28-Sep-2026, Shashank:
 * "keep the Active requests grid similar to All requests, for 1:1 mind
 * mapping ... every row shouldn't demand separate attention -- the column
 * headers should drive the pattern"). Each column holds one kind of thing in
 * one form: which booking, whose customer and where, who asked and what for,
 * where it is in the one vocabulary (`domain/stage.ts`), the desk's next step,
 * and when it last moved. The two had drifted apart -- Active requests had its
 * own columns and a Date that was a different fact on every line ("booked
 * 28-Sep", "pickup asked 24-Sep", "sent back 24-Sep"), and All requests still
 * spoke the words from before the stage table ("Being packed" where Active
 * requests said "Preparing for dispatch").
 *
 * The next step is the row's call to action: the desk's verb as a button
 * where the move is the desk's, else who it waits on and for how long. The row
 * itself is the link, to where that step is taken.
 */

import { limitNote } from '../../domain/desk-home'
import { actFor, toneFor, waitLine } from '../../domain/stage'
import type { TodayItem } from '../../domain/today'
import { Ident, PlaceTile, Row, StagePill, StepCell, updatedWords, type GridColumn } from '../../ui'

/** The List view's row: the same facts as the table's, read as a sentence. */
export function RequestRow({ item }: { item: TodayItem }) {
  const act = actFor(item.facts, 'desk')
  const next = act ?? waitLine(item.facts, 'desk') ?? item.facts.note
  return (
    <Row
      href={item.href}
      lead={<PlaceTile place={item.place} />}
      title={item.title}
      identity={
        <Ident where={item.where} role={item.facing} from={item.from}>
          {[item.customer, item.requestor, updatedWords(item.lastActivityAt)].filter(Boolean).join(' · ')}
        </Ident>
      }
      aside={item.ref}
      chips={<StagePill facts={item.facts} reader="desk" size="sm" />}
      progress={
        next ? <span className={`nextmini${act ? ' act' : ''} t-${toneFor(item.facts, 'desk')}`}>{next}</span> : null
      }
    />
  )
}

/** The table's columns: which booking, its customer, whose and what for, where it is, the next step, when it moved. */
export const REQUEST_COLUMNS: readonly GridColumn<TodayItem>[] = [
  {
    key: 'ref',
    label: 'Reference',
    sortValue: (item) => item.ref,
    sortWords: ['A to Z', 'Z to A'],
    render: (item) => (
      <>
        <span className="gmain ref">{item.ref}</span>
        <span className="sub">{item.title}</span>
      </>
    ),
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
    key: 'requestor',
    label: 'Requestor',
    minor: true,
    sortValue: (item) => item.requestor,
    sortWords: ['A to Z', 'Z to A'],
    render: (item) => (
      <>
        <span className="gmain">{item.requestor}</span>
        <span className="sub">{item.purpose}</span>
      </>
    ),
  },
  {
    key: 'status',
    label: 'Status',
    // The stage keys run in the order a booking meets them: A1 before B2 before D3.
    sortValue: (item) => item.facts.key,
    sortWords: ['Earliest stage first', 'Furthest along first'],
    render: (item) => (
      <>
        <StagePill facts={item.facts} reader="desk" size="sm" />
        {item.facts.detail ? <span className="sub">{item.facts.detail}</span> : null}
      </>
    ),
  },
  {
    key: 'next',
    label: 'Next step',
    render: (item) => <StepCell facts={item.facts} reader="desk" note={limitNote(item)} />,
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
