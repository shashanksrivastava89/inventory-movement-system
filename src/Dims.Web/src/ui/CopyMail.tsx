/**
 * A composed mail, ready to paste into Outlook.
 *
 * To, Cc and the subject copy one at a time, because each is its own box in
 * Outlook; the message copies as HTML and plain text together, so a table
 * arrives as a table. Until DIMS sends through Graph this is how every mail it
 * composes actually leaves.
 *
 * `fresh` is for a mail whose words change after it was shown — a chase with
 * a line added — so what is copied is what the server would send, composed
 * again, rather than what was on the screen a minute ago.
 */

import { addressLine, mailCopy, type MailLike } from '../domain/mail-copy'
import { copyRich, copyText } from '../lib/clipboard'
import { Cta, LinkButton, PillButton } from './Cta'
import { Linkified } from './Linkified'
import { useToast } from './Toast'

const REFUSED = 'The browser would not copy it. Select it and copy by hand.'

export function CopyMail({
  to,
  cc,
  subject,
  body,
  html,
  fresh,
  compact = false,
  lead = false,
}: {
  to?: readonly string[] | undefined
  cc?: readonly string[] | undefined
  subject: string
  body: string
  html?: string | null | undefined
  fresh?: (() => Promise<MailLike>) | undefined
  /**
   * Only the copies, where the page already shows every line: the docket,
   * whose lines are boxes somebody is typing in — so each copy takes what is
   * typed now — and the Mailbox, which lays them out itself.
   */
  compact?: boolean | undefined
  /** The copy of the message is the point of the sheet: its button is the primary verb. */
  lead?: boolean | undefined
}) {
  const toast = useToast()

  const copyLine = async (what: string, value: string) => {
    const ok = await copyText(value)
    toast.toast(ok ? `${what} copied.` : REFUSED, ok ? 'ok' : 'err')
  }

  const copyMessage = async () => {
    const source = fresh ? fresh() : Promise.resolve({ subject, body, html })
    const ok = await copyRich(source.then(mailCopy))
    toast.toast(ok ? 'Copied. Paste it into the body of a new mail.' : REFUSED, ok ? 'ok' : 'err')
  }

  const message = lead ? (
    <Cta onClick={() => void copyMessage()}>Copy the message</Cta>
  ) : (
    <PillButton size="sm" kind="outline" onClick={() => void copyMessage()}>
      Copy the message
    </PillButton>
  )

  if (compact) {
    return (
      <div className="chips">
        {to?.length ? (
          <PillButton size="sm" kind="soft" onClick={() => void copyLine('To', addressLine(to))}>
            Copy To
          </PillButton>
        ) : null}
        {cc?.length ? (
          <PillButton size="sm" kind="soft" onClick={() => void copyLine('Cc', addressLine(cc))}>
            Copy Cc
          </PillButton>
        ) : null}
        <PillButton size="sm" kind="soft" onClick={() => void copyLine('The subject', subject)}>
          Copy the subject
        </PillButton>
        {message}
      </div>
    )
  }

  return (
    <div className="copymail">
      {to?.length ? <Line label="To" value={addressLine(to)} onCopy={() => void copyLine('To', addressLine(to))} /> : null}
      {cc?.length ? <Line label="Cc" value={addressLine(cc)} onCopy={() => void copyLine('Cc', addressLine(cc))} /> : null}
      <Line label="Subject" value={subject} onCopy={() => void copyLine('The subject', subject)} />
      {/*
        * The message's own button sits above it, where the eye already is. It
        * sat under a tall box, below the fold of the sheet, and people copied
        * the words by hand -- which loses the table (28-Sep-2026).
        */}
      <div className="copyline msgline">
        <span className="f">Message</span>
        <span className="v small muted">Copies as a table, for Outlook</span>
        {message}
      </div>
      <pre className="draft mailbody mt-8" tabIndex={0} aria-label="The message">
        <Linkified body={body} />
      </pre>
    </div>
  )
}

function Line({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
  return (
    <div className="copyline">
      <span className="f">{label}</span>
      <span className="v">{value}</span>
      <LinkButton quiet onClick={onCopy}>
        Copy<span className="sr"> the {label === 'To' || label === 'Cc' ? `${label} line` : label.toLowerCase()}</span>
      </LinkButton>
    </div>
  )
}
