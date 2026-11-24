/**
 * The approver's list — the queue and the history are one list (note 3), a
 * row per request that reads as a sentence, or the table a press away.
 *
 * Both screens draw these columns over their own rows, so a request reads the
 * same the day it waits on somebody and the day they decide it. A decision is
 * not a link: the database refuses UPDATE on ApprovalDecision, so there is
 * nothing to open and nothing to change, and its row says what was decided,
 * by whom and why, in the words it was written in.
 */

import type { ReactNode } from 'react'
import { approverSearchText, type ApproverItem } from '../../domain/approvals'
import { Avatar, Grid, Ident, Row, Status, Tag, type GridColumn, type GridFilter } from '../../ui'

export function ApproverGrid({
  label,
  rows,
  filters,
  order,
  empty,
  loading,
  asked,
  when,
  orderLabel,
}: {
  label: string
  rows: readonly ApproverItem[]
  filters: readonly GridFilter<ApproverItem>[]
  order: (a: ApproverItem, b: ApproverItem) => number
  empty: string
  loading: boolean
  /** The state column's name: what is asked of them, or what they decided. */
  asked: string
  /** The last column's name: how long it has waited, or when it was decided. */
  when: string
  orderLabel: string
}) {
  const columns: readonly GridColumn<ApproverItem>[] = [
    {
      key: 'ref',
      label: 'Request',
      sortValue: (item) => item.ref,
      render: (item) => (
        <>
          <span className="gmain ttl">{item.title}</span>
          <span className="sub">{item.ref !== item.title ? item.ref : item.purpose}</span>
        </>
      ),
    },
    {
      key: 'customer',
      label: 'Customer · city',
      sortValue: (item) => item.customer,
      render: (item) => (
        <>
          <span className="gmain">{item.customer ?? '—'}</span>
          {item.city ? (
            <span className="sub">
              <Ident where={item.city} role={item.facing}>
                {null}
              </Ident>
            </span>
          ) : null}
        </>
      ),
    },
    {
      key: 'requestor',
      label: 'Requestor · purpose',
      minor: true,
      sortValue: (item) => item.requestor,
      render: (item) => (
        <>
          <span className="gmain">{item.requestor}</span>
          <span className="sub">{[item.division, item.purpose].filter(Boolean).join(' · ')}</span>
        </>
      ),
    },
    {
      key: 'status',
      label: asked,
      sortValue: (item) => item.state.text,
      render: (item) => (
        <Status tone={item.state.tone} icon={item.state.icon}>
          {item.state.text}
        </Status>
      ),
    },
    { key: 'notes', label: 'Note', render: (item) => <Notes item={item} /> },
    {
      key: 'when',
      label: when,
      minor: true,
      sortValue: (item) => item.decidedAt ?? item.ageHours,
      render: (item) => (
        <>
          <span className="gmain when">{item.when}</span>
          {item.whenSub ? <span className="sub">{item.whenSub}</span> : null}
        </>
      ),
    },
  ]

  return (
    <Grid
      name="approvals"
      label={label}
      rows={rows}
      columns={columns}
      rowKey={(item) => item.key}
      rowHref={(item) => item.href}
      renderRow={(item) => {
        const parts = {
          lead: <Avatar name={item.requestor} />,
          title: item.title,
          identity: (
            <Ident where={item.city} role={item.facing}>
              {[item.ref !== item.title ? item.ref : null, item.requestor, item.customer, item.purpose]
                .filter(Boolean)
                .join(' · ')}
            </Ident>
          ),
          aside: item.when,
          chips: (
            <>
              <Status tone={item.state.tone} icon={item.state.icon}>
                {item.state.text}
              </Status>
              <Notes item={item} />
            </>
          ),
        }
        // A decision cannot be opened or changed, so it is a record rather than a way in.
        return item.href ? <Row href={item.href} {...parts} /> : <Record {...parts} />
      }}
      searchText={approverSearchText}
      searchHint="Request, instrument, requestor, customer"
      filters={filters}
      order={order}
      orderLabel={orderLabel}
      empty={empty}
      loading={loading}
    />
  )
}

/** A row that opens nothing: what was decided, by whom and why. */
function Record({
  lead,
  title,
  identity,
  aside,
  chips,
}: {
  lead: ReactNode
  title: ReactNode
  identity: ReactNode
  aside: ReactNode
  chips: ReactNode
}) {
  return (
    <div className="lrow still">
      {lead}
      <span className="namecol">
        <span className="ttl">{title}</span>
        <span className="id">{identity}</span>
      </span>
      <span className="amt mono">{aside}</span>
      <span className="tagcol">{chips}</span>
      <span className="progcol" />
      <span />
    </div>
  )
}

function Notes({ item }: { item: ApproverItem }): ReactNode {
  if (!item.notes.length) return null
  return (
    <span className="chips">
      {item.notes.map((note) => (
        <Tag key={note.text} tone={note.tone} icon={note.icon}>
          {note.text}
        </Tag>
      ))}
    </span>
  )
}
