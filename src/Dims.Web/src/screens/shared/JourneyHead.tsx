/**
 * The top of every page that shows a journey (28-Sep-2026): the movement, the
 * case and the requester's booking open on the same card.
 *
 * What it is and its references; one line of facts; the status in the one
 * vocabulary with the next step beside it -- in the colour of whose move it
 * is -- and when; the acts that are the reader's; the trip box on the right;
 * and the stepper under all of it.
 */

import type { ReactNode } from 'react'
import type { JourneyStop } from '../../domain/journey-stops'
import { toneFor, waitLine, type Reader, type StageFacts } from '../../domain/stage'
import { Journey, StagePill, TripBox, type TripBoxEnd } from '../../ui'

/** The words beside the pill: the reader's next step, or who it waits on. */
export function nextWords(facts: StageFacts, reader: Reader): string {
  const act = reader === 'desk' ? facts.deskAct : facts.requesterAct
  if (act) return `Next step · ${act}`
  return waitLine(facts, reader) ?? (facts.key === 'D2' ? 'Nothing to do' : '')
}

export function JourneyHead({
  title,
  refs,
  line,
  facts,
  reader,
  next,
  when,
  actions,
  from,
  to,
  how,
  stops,
  extra,
}: {
  title: ReactNode
  /** The references a person reads out on the phone: the case, the challans. Monospaced. */
  refs: readonly (string | null | undefined)[]
  /** One line of facts: where, whose, what for. */
  line: ReactNode
  facts: StageFacts
  reader: Reader
  /** In place of the reader's own next step, where the page knows better. */
  next?: string | undefined
  when?: ReactNode | undefined
  actions?: ReactNode | undefined
  from: TripBoxEnd
  to: TripBoxEnd
  how?: string | null | undefined
  stops: readonly JourneyStop[]
  /** A link beside the references: "Print the challan". */
  extra?: ReactNode | undefined
}) {
  const tone = toneFor(facts, reader)
  const words = next ?? nextWords(facts, reader)
  return (
    <header className="card jhead">
      <div className="jh-top">
        <div className="jh-main">
          <div className="jh-title">
            <h1 className="h1">{title}</h1>
            {refs.filter(Boolean).map((ref) => (
              <span key={ref} className="jh-ref">
                {ref}
              </span>
            ))}
            {extra ?? null}
          </div>
          <span className="jh-line">{line}</span>
          <div className="jh-state">
            <StagePill facts={facts} reader={reader} size="lg" />
            {words ? <span className={`jh-next t-${tone}`}>{words}</span> : null}
            {when ? (
              <>
                <span className="jh-sep" aria-hidden="true">
                  ·
                </span>
                <span className="jh-when">{when}</span>
              </>
            ) : null}
          </div>
          {actions ? <div className="jh-acts">{actions}</div> : null}
        </div>
        <TripBox from={from} to={to} how={how} />
      </div>
      <div className="jh-journey">
        <Journey stops={stops} />
      </div>
    </header>
  )
}
