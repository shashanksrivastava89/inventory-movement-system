/**
 * One decision, opened again from Decided (25-Sep-2026: "the approver cannot see what they
 * approved -- allow them to open exactly the request they approved or rejected").
 *
 * The decision is the record -- who, what, when and why, and never edited -- so it heads the
 * page in its own words, and the request it was about sits under it the way the decision page
 * showed it: the request card and its chain. DIMS keeps no copy of a request per round, so
 * where the request was changed and sent again after this decision the page says so, rather
 * than letting today's version pass for the one that was decided.
 */

import { DocumentTitle, Link, useParam } from '../../app/router'
import { useDecision, useRequest } from '../../app/store/hooks'
import { paths } from '../../app/routes'
import { decisionSentence, decisionTitle, sentAgainSince } from '../../domain/approvals'
import { decisionWord } from '../../domain/chain'
import { ApprovalChain } from '../../ui/Chain'
import { Cta, Eyebrow, H1, Opening, Reveal, Sub, TruckLoader } from '../../ui'
import { RequestCard } from '../shared/RequestCard'

export function DecisionRecord() {
  const decisionId = useParam('decisionId')
  const decision = useDecision(decisionId)
  const row = decision.data ?? null
  const request = useRequest(row?.requestId ?? null)

  if (!row) {
    if (decision.loading) return <Opening />
    return (
      <div className="pane">
        <H1>That decision could not be opened.</H1>
        <div className="foot">
          <Cta href={paths.decided()}>Back to what you decided</Cta>
        </div>
      </div>
    )
  }

  const said = decisionWord(row)
  const reason = row.reason?.trim()

  return (
    <div className="pane">
      <DocumentTitle detail={row.requestRef} />
      <Eyebrow>
        <Link href={paths.decided()}>Decided</Link> · {row.requestRef}
      </Eyebrow>
      <H1>{decisionTitle(request.data ?? null, row.requestRef)}</H1>
      <Sub>
        for {row.requestor} · {row.division} · {row.categoryName}
      </Sub>

      <div className="mt-16">
        <Reveal tone={said.tone} icon={said.tone === 'green' ? 'tick' : said.tone === 'yellow' ? 'chevL' : 'x'}>
          {decisionSentence(row)}
        </Reveal>
      </div>
      {reason ? (
        <div className="mt-8">
          <Reveal tone="grey" icon="pen">
            “{reason}”
          </Reveal>
        </div>
      ) : null}
      {sentAgainSince(row) ? (
        <div className="mt-8">
          <Reveal tone="blue" icon="info">
            It was changed and sent again after this decision. This is how it stands now.
          </Reveal>
        </div>
      ) : null}

      <div className="mt-20">
        {request.data ? (
          <RequestCard request={request.data} />
        ) : (
          <div className="empty">
            <TruckLoader size="sm" label="Opening the request it was about." />
          </div>
        )}
        {request.data ? <ApprovalChain request={request.data} /> : null}
      </div>

      <div className="foot">
        <Cta kind="sec" href={paths.decided()}>
          Back to what you decided
        </Cta>
      </div>
    </div>
  )
}
