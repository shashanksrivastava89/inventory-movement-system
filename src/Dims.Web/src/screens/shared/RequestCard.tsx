/**
 * The request, as one card, read by four people.
 *
 * Sales Admin reads it at review, the approver reads it to decide, the
 * requestor reads it back, and the case page shows what the movement came
 * from. One rendering, so the four cannot disagree about what was asked for.
 *
 * **It is laid out like a ticket, and that is the whole idea.** What it
 * replaced was seven sentences stacked under each other — instrument, purpose,
 * consignee, street, city, four chips, a note — each a different kind of thing
 * at roughly the same weight, so the two facts a logistics desk reads first
 * (where is it going, and what state is it in) were somewhere in the middle of
 * a paragraph. An itinerary states them as the *shape* of the block: two ends,
 * a line between with the state on it, and everything else underneath in cells
 * that can be looked up rather than read.
 *
 * Nothing was dropped in the rearranging. The facts that were sentences are
 * cells, the facts that describe the consignee moved under the consignee, and
 * the dates are each said exactly once.
 */

import type { ReactNode } from 'react'
import type { RequestDetail, RequestSummary } from '../../api/client'
import { formatDate, formatDateTime } from '../../lib/format'
import { Eyebrow, Papers, Status, Tag, Trip } from '../../ui'
import { daysBetween } from '../../domain/journey/time'
import { pickupName } from '../../domain/journey/names'
import { oneThingForRequest } from '../../domain/oneThing'
import { tripEnd } from '../../domain/trip-end'

type Request = RequestSummary | RequestDetail

export function RequestCard({
  request,
  viewer = 'SALES_ADMIN',
  eyebrow = 'The request',
  papers = true,
  fromPlace,
  fromAction,
  onOpenPaper,
  paperRight,
}: {
  request: Request
  /** Whose words the state is put in. A requestor is not told "review it". */
  viewer?: 'SALES_ADMIN' | 'REQUESTOR' | undefined
  eyebrow?: string | false | undefined
  /**
   * Off where the page already lists them.
   *
   * The case page shows this card and then its own Papers block, which holds
   * every paper on the case — including the request's, each one labelled with
   * the request it came from. The same two rows, twice, forty pixels apart.
   */
  papers?: boolean | undefined
  /**
   * Where it will actually be collected from, when that is not what the
   * request says any more.
   *
   * Sales Admin may move a booking to another unit at review, and the unit is
   * where the collection point comes from — so the card has to show the place
   * the reviewer has chosen rather than the one the requestor picked, before
   * anything is saved.
   */
  fromPlace?: string | null | undefined
  /** A way to change it, offered where the reader is allowed to. */
  fromAction?: ReactNode | undefined
  onOpenPaper?: ((paperId: string) => void) | undefined
  paperRight?: ((paperId: string) => React.ReactNode) | undefined
}) {
  const shipTo = request.shipTo
  /** One pickup point per booking, so the first line that has one has it. */
  const picked = request.lines.find((line) => line.pickedFrom)?.pickedFrom ?? null
  const plannedFrom = request.plannedDemoDate ?? request.requiredByDate
  const days = plannedFrom && request.plannedReturnDate ? daysBetween(plannedFrom, request.plannedReturnDate) : null
  const state = oneThingForRequest(request, viewer)

  return (
    <div className="card">
      {eyebrow === false ? null : (
        <Eyebrow style={{ padding: '10px 16px 0' }}>
          {eyebrow} · {request.requestRef}
        </Eyebrow>
      )}

      <Trip
        from={{
          place: fromPlace ?? picked?.city ?? 'Not picked yet',
          // The warehouse's legal name is fifty characters and its own city
          // twice over. What a person calls it is "Chennai demo room".
          ...(!fromPlace && picked ? { name: pickupName(picked.pickupLabel, picked.city) } : {}),
          ...(fromAction ? { under: fromAction } : {}),
        }}
        to={{
          ...tripEnd(shipTo, { city: request.city, unknown: 'Not set yet' }),
          under: shipTo ? <Consignee request={request} /> : null,
        }}
        badge={
          <Status tone={state.tone} icon={state.icon} {...(state.title ? { title: state.title } : {})}>
            {state.text}
          </Status>
        }
        note={[
          request.dispatchMode ? request.dispatchMode.toLowerCase() : null,
          days && days > 0 ? `${days} days with it` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        mode={request.dispatchMode}
      />

      <div className="factgrid bordered">
        <div className="fact all">
          <span className="k">{request.lines.length > 1 ? 'What is moving' : 'What'}</span>
          {request.lines.map((line) => (
            <span className="v lead" key={line.id}>
              <span style={{ textDecoration: line.struckAt ? 'line-through' : 'none' }}>
                {line.quantity} &times; {line.description}
              </span>
              <span className="small muted mono" style={{ marginLeft: 8 }}>
                {line.catalogueNumber}
              </span>
              {line.struckAt ? (
                <span style={{ marginLeft: 8 }}>
                  <Tag tone="grey">went to {line.struckReason ?? 'another booking'}</Tag>
                </span>
              ) : null}
            </span>
          ))}
        </div>

        <Fact k="Purpose" v={request.categoryName} m={[request.division, request.requestingFunction].join(' · ')} />
        <Fact k="For" v={request.requestor} m={request.raisedBy ? `filed by ${request.raisedBy}` : null} />
        {/*
          The plan leads, because until installation it is all there is: the
          requestor typed these two dates and nobody downstream ever saw them.
          `returnByDate` replaces the planned one the moment it exists, because
          from then on it is a promise rather than a hope.
        */}
        <Fact
          k="Demo from"
          v={plannedFrom ? formatDate(plannedFrom) : 'Not said'}
          m={days && days > 0 ? `${days} days` : null}
        />
        <Fact
          k={request.returnByDate ? 'Back by' : 'Back around'}
          v={
            request.returnByDate
              ? formatDate(request.returnByDate)
              : request.plannedReturnDate
                ? formatDate(request.plannedReturnDate)
                : 'Not said'
          }
          m={request.returnByDate ? 'the promise' : 'the plan'}
        />
        <Fact k="Sent" v={request.submittedAt ? formatDate(request.submittedAt) : 'Not sent yet'} />
        {request.endUserLocation ? <Fact k="End user" v={request.endUserLocation} /> : null}
        {request.tenderNumber ? (
          <Fact
            k="Tender"
            v={request.tenderNumber}
            m={[
              request.demonstrationAt ? formatDateTime(request.demonstrationAt) : null,
              request.venue,
            ]
              .filter(Boolean)
              .join(' · ')}
          />
        ) : null}
      </div>

      {request.remarks ? <div className="cnote">Note: {request.remarks}</div> : null}

      {papers ? (
        <div style={{ borderTop: '1px solid var(--line-soft)' }}>
          <Papers
            papers={request.attachments}
            empty="This purpose needed no papers."
            {...(onOpenPaper ? { onOpen: (paper) => onOpenPaper(paper.id) } : {})}
            {...(paperRight ? { right: (paper) => paperRight(paper.id) } : {})}
          />
        </div>
      ) : null}
    </div>
  )
}

function Fact({ k, v, m }: { k: string; v: ReactNode; m?: ReactNode }) {
  return (
    <div className="fact">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
      {m ? <span className="m">{m}</span> : null}
    </div>
  )
}

/** Who receives it, filed under where it is going, because that is what it is. */
function Consignee({ request }: { request: Request }) {
  const shipTo = request.shipTo
  return (
    <>
      <Tag tone="grey">{request.shipToPartyType}</Tag>
      {shipTo?.gstin ? <Tag tone="grey">GSTIN {shipTo.gstin}</Tag> : <Tag tone="grey">No GSTIN</Tag>}
      {shipTo?.contactName ? (
        <Tag icon="user">
          {shipTo.contactName}
          {shipTo.contactPhone ? ` · ${shipTo.contactPhone}` : ''}
        </Tag>
      ) : (
        <Tag tone="yellow" icon="bang">
          No name at the gate
        </Tag>
      )}
    </>
  )
}
