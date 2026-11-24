/**
 * The approval matrix's chain, as a block on a request.
 *
 * Who sees it and where each of them has got to: the FAS cross-check, Sales
 * Admin, the approval — with the state as the product's state cue, the person
 * by name, and a skipped step saying why it was skipped. Above it, when there
 * is one, what the sender said changed and who sent it back last; under it,
 * the reviewer's corrections, so the desk and the manager see what was
 * changed before them rather than having to ask.
 *
 * Drawn only for a request routed by the matrix. One routed by the category
 * table keeps the rail it always had.
 */

import type { RequestDetail } from '../api/client'
import { chainLines, correctionLine } from '../domain/chain'
import { Status } from './Cues'
import { AskRow } from './Form'
import { Eyebrow } from './Text'

export function ApprovalChain({ request }: { request: RequestDetail }) {
  if (request.routingMode !== 'MATRIX' || !request.chain.length) return null
  const lines = chainLines(request.chain)
  const sentBack = request.status === 'RETURNED' ? request.sentBack : null

  return (
    <div className="card pad mt-18">
      <Eyebrow>Who sees it · round {request.currentRound}</Eyebrow>
      {sentBack ? (
        <div className="mt-8">
          <b>Sent back{sentBack.by ? ` by ${sentBack.by}` : ''}</b>
          {sentBack.reason ? <div className="small">“{sentBack.reason}”</div> : null}
        </div>
      ) : null}
      {request.changeNote && !sentBack ? (
        <div className="small mt-8">
          What changed: <span className="muted">“{request.changeNote}”</span>
        </div>
      ) : null}
      <div className="mt-8">
        {lines.map((line) => (
          <AskRow key={line.key} question={line.level}>
            <span>
              <Status tone={line.tone}>{line.word}</Status> {line.who}
              {line.note ? <span className="small muted"> · {line.note}</span> : null}
            </span>
          </AskRow>
        ))}
      </div>
      {request.corrections.length ? (
        <div className="mt-14">
          <Eyebrow>Corrected by {request.corrections[0]?.by}</Eyebrow>
          {request.corrections.map((one, index) => (
            <div key={`${one.field}-${index}`} className="small mt-8">
              {correctionLine(one)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
