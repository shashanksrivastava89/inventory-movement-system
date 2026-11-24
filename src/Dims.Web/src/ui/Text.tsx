/**
 * The words on a page, and the four shapes they are allowed to take.
 *
 * A heading is a fact with a full stop: "Three to check. Two to ship." A `Sub`
 * is one more fact, never an explanation. An `Eyebrow` names a block in three
 * words. An `EmptyState` is one sentence saying what would put something here.
 *
 * There is deliberately no component for a paragraph.
 */

import type { ReactNode } from 'react'
import { useState } from 'react'
import { Link } from '../app/router'
import { clearCache } from '../app/cache'
import { remedyFor, type Refusal, type RemedyContext } from '../domain/remedy'
import { Icon, type IconName } from './Icon'

export function H1({ children }: { children: ReactNode }) {
  return <h1 className="h1">{children}</h1>
}

/** The 34px question a wizard step opens on. */
export function Question({ children }: { children: ReactNode }) {
  return <h1 className="q">{children}</h1>
}

export function Sub({ children }: { children: ReactNode }) {
  return <div className="sub">{children}</div>
}

export function Eyebrow({
  children,
  className,
  style,
}: {
  children: ReactNode
  className?: string | undefined
  style?: React.CSSProperties | undefined
}) {
  return (
    <div className={className ? `sect ${className}` : 'sect'} style={style}>
      {children}
    </div>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>
}

const MSG_ICON: Record<'block' | 'pending' | 'warn', IconName> = {
  block: 'bang',
  pending: 'clock',
  warn: 'info',
}

/**
 * A refused action, in the server's own words — and the way out of it.
 *
 * Hand it the error rather than the error's message and it finds the remedy
 * itself (`domain/remedy.ts`). The two remedies that need no screen knowledge
 * — refresh, and try again — it answers on its own; anything else is offered
 * to `onFix`, and where the screen has no handler for that act no button is
 * drawn, because a button that does nothing is worse than none.
 */
export function FieldMsg({
  kind,
  error,
  context,
  onFix,
  action,
  children,
}: {
  kind: 'block' | 'pending' | 'warn'
  /** The refusal itself. Supplying it is what earns the message a way out. */
  error?: Refusal | null | undefined
  context?: RemedyContext | undefined
  /** Run an act this screen owns. Return false to say it has no handler. */
  onFix?: ((trigger: string) => boolean | void) | undefined
  /** An explicit override, where the screen knows better than the table. */
  action?: { label: string; href?: string | undefined; onClick?: (() => boolean | void) | undefined } | undefined
  children?: ReactNode
}) {
  const remedy = action ? null : remedyFor(error, context)
  const fix =
    action ??
    (remedy?.href
      ? { label: remedy.label, href: remedy.href }
      : remedy?.trigger === 'REFRESH'
        ? { label: remedy.label, onClick: () => clearCache() }
        : remedy?.trigger === 'RETRY'
          ? { label: remedy.label, onClick: () => clearCache() }
          : remedy?.trigger && onFix
            ? { label: remedy.label, onClick: (): boolean | void => onFix(remedy.trigger as string) }
            : undefined)

  // A trigger the screen declined leaves the sentence standing alone.
  const [refused, setRefused] = useState(false)
  const shown = refused ? undefined : fix

  return (
    <div className={`field-msg ${kind}`}>
      <Icon name={MSG_ICON[kind]} size={15} />
      <span>{children ?? error?.message}</span>
      {shown ? (
        shown.href ? (
          <Link className="fix" href={shown.href}>
            {shown.label}
          </Link>
        ) : (
          <button
            type="button"
            className="fix"
            onClick={() => {
              const handled = shown.onClick?.()
              if (handled === false) setRefused(true)
            }}
          >
            {shown.label}
          </button>
        )
      ) : null}
    </div>
  )
}

/**
 * A page. The heading is the first thing, the content follows, and nothing
 * sits between them.
 */
export function Page({
  head,
  sub,
  aside,
  children,
}: {
  head: ReactNode
  sub?: ReactNode | undefined
  /** One control on the same line as the heading — a New request button. */
  aside?: ReactNode | undefined
  children: ReactNode
}) {
  return (
    <div className="pane">
      <div className="dec-head" style={{ justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0 }}>
          <H1>{head}</H1>
          {sub ? <Sub>{sub}</Sub> : null}
        </div>
        {aside ?? null}
      </div>
      {children}
    </div>
  )
}
