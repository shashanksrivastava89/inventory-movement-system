/**
 * Every message DIMS composed, and what became of it.
 *
 * No mail leaves this environment yet, so this is the only place the words
 * exist to be read. The old screen said that in a paragraph at the top; it is
 * one chip beside the heading now, because a caveat about the whole list
 * belongs next to the count of the list.
 */

import { useState } from 'react'
import { dims } from '../../api/client'
import { useResource } from '../../app/cache'
import { useRoute } from '../../app/router'
import { landingForNotification } from '../../app/legacy'
import type { Persona } from '../../app/routes'
import { useSession } from '../../app/session'
import {
  humanise,
  kindsOf,
  mailboxHeading,
  matchesMail,
  outcomeOf,
  prevailingOutcome,
  toSummary,
  type Mail,
} from '../../domain/records'
import { ddMmmYyyy, formatDateTime } from '../../lib/format'
import {
  CopyMail,
  EmptyState,
  Eyebrow,
  FieldMsg,
  Input,
  Link,
  Page,
  Row,
  RowList,
  Sub,
  Tag,
  Toggle,
} from '../../ui'
import { Linkified } from '../../ui/Linkified'

/** Ten kinds is what fits across the screen without becoming a wall. */
const TILES = 10

export function Mailbox() {
  const route = useRoute()
  const session = useSession()
  const scope = route.query.get('scope') === 'all' ? 'all' : 'email'
  const kind = route.query.get('kind')
  const query = route.query.get('q') ?? ''

  const box = useResource(
    `mailbox:${scope}`,
    () => (scope === 'email' ? dims.mailbox('email') : dims.mailbox()),
    { maxAge: 20_000 },
  )
  const [openId, setOpenId] = useState<string | null>(null)

  const all = (box.data?.messages ?? []) as Mail[]
  const showing = all.filter((mail) => (!kind || mail.kind === kind) && matchesMail(mail, query))
  const counted = kindsOf(box.data?.kinds ?? [])
  const rest = {
    kinds: Math.max(0, counted.length - TILES),
    n: counted.slice(TILES).reduce((sum, one) => sum + one.n, 0),
  }
  const prevailing = prevailingOutcome(showing)
  const open = showing.find((mail) => mail.id === openId) ?? showing[0] ?? null

  return (
    <Page
      head={mailboxHeading(box.data?.total ?? 0, scope, box.loading && !box.data)}
      sub="Addressed and worded as they will go out."
      aside={<Tag tone="grey">none sent — no mail transport here</Tag>}
    >
      {box.error ? <FieldMsg kind="block" error={box.error} /> : null}

      <div className="doc-fields mt-20">
        <Input value={query} placeholder="Recipient, subject, a word in the body" onChange={(value) => route.setQuery({ q: value || null })} />
        <Toggle
          options={[
            { value: 'email', label: 'Email' },
            { value: 'all', label: 'Everything' },
          ]}
          value={scope}
          onPick={(next) => route.setQuery({ scope: next === 'email' ? null : next })}
        />
      </div>

      {/* Counts off the whole table, not off the page below: four tiles each
          reading 10 under a heading of 51 was the page counting itself. */}
      <div className="cats mt-16">
        {counted
          .slice(0, TILES)
          .map((one) => (
            <button
              key={one.kind}
              type="button"
              className={`cat${kind === one.kind ? ' on' : ''}`}
              aria-pressed={kind === one.kind}
              onClick={() => route.setQuery({ kind: kind === one.kind ? null : one.kind })}
            >
              <span className="b">{one.n}</span>
              <span className="t">{one.label}</span>
            </button>
          ))}
      </div>
      {/* Ten tiles is a layout decision; the rest still has to add up. */}
      {rest.kinds ? (
        <Sub>
          {rest.kinds} other kinds, {rest.n} messages.
        </Sub>
      ) : null}

      <div className="split mail mt-18">
        <RowList empty="Nothing composed yet.">
          {showing.slice(0, 80).map((mail) => {
            const outcome = outcomeOf(mail)
            return (
              <Row
                key={mail.id}
                onClick={() => setOpenId(mail.id)}
                title={mail.subject}
                identity={`${ddMmmYyyy(new Date(mail.composedAt))} · to ${toSummary(mail.to)}`}
                chips={
                  outcome.text === prevailing ? null : <Tag tone={outcome.tone}>{outcome.text}</Tag>
                }
                cols="0 minmax(0, 1fr) 0 minmax(0, 150px) 0 28px"
              />
            )
          })}
        </RowList>

        <div className="card">
          {open ? (
            <>
              <Eyebrow style={{ padding: '16px 20px 4px' }}>As it will be sent</Eyebrow>
              <div className="korow">
                <span className="fv">
                  <span className="f">To</span>
                  <span className="v">{open.to}</span>
                </span>
                <span />
              </div>
              <div className="korow">
                <span className="fv">
                  <span className="f">Subject</span>
                  <span className="v plain">{open.subject}</span>
                </span>
                <span />
              </div>
              <div className="korow">
                <span className="fv">
                  <span className="f">Composed</span>
                  <span className="v plain">
                    {formatDateTime(open.composedAt)}
                    <span className="note">{humanise(open.kind)}</span>
                  </span>
                </span>
                <span />
              </div>
              {open.lastError ? (
                <div style={{ padding: '12px 20px 0' }}>
                  <div className="banner red">{open.lastError}</div>
                </div>
              ) : null}
              <div style={{ padding: '14px 20px 18px' }}>
                {open.body ? (
                  <>
                    {/* A long message scrolls inside its box, so the box takes the keyboard too. */}
                    <pre className="draft" tabIndex={0} aria-label="The message">
                      <Linkified body={open.body} />
                    </pre>
                    {/* For Outlook, until DIMS sends through Graph. */}
                    <div className="mt-10">
                      <CopyMail compact to={addressesOf(open.to)} subject={open.subject} body={open.body} html={open.html} />
                    </div>
                  </>
                ) : (
                  <Tag tone="grey">no body</Tag>
                )}
                {open.entityId ? (
                  <div className="mt-14">
                    <Link href={landingForNotification(open, session.persona as Persona)}>Open what it is about</Link>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <EmptyState>Nothing composed yet.</EmptyState>
          )}
        </div>
      </div>
    </Page>
  )
}

/** The To line as the outbox keeps it — joined, or "unresolved" when nobody could be named. */
function addressesOf(to: string): string[] {
  return to === 'unresolved' ? [] : to.split(/,\s*/).filter(Boolean)
}
