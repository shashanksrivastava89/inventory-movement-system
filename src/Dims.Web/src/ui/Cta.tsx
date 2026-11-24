/**
 * The one action a screen is for.
 *
 * When it cannot be pressed it is rendered anyway, greyed, with the reason
 * beside it in words. Hiding a button leaves somebody wondering what happened
 * to it, and a tooltip is a reason nobody on a phone can read. The reason text
 * is the server's own sentence, never a rewording of it.
 */

import type { ReactNode } from 'react'
import { Link } from '../app/router'
import { TruckGlyph } from './Truck'

export type CtaKind = 'primary' | 'sec' | 'dark' | 'quiet'

export function Cta({
  kind = 'primary',
  size = 'md',
  disabled,
  reason,
  busy,
  href,
  onClick,
  type = 'button',
  children,
}: {
  kind?: CtaKind | undefined
  size?: 'md' | 'sm' | undefined
  disabled?: boolean | undefined
  /** Why it cannot be pressed. Renders the button off, with this beside it. */
  reason?: string | null | undefined
  busy?: boolean | undefined
  href?: string | undefined
  onClick?: (() => void) | undefined
  type?: 'button' | 'submit' | undefined
  children: ReactNode
}) {
  const off = Boolean(reason) || Boolean(disabled)
  const className = [
    'cta',
    kind !== 'primary' ? kind : '',
    size === 'sm' ? 'sm' : '',
    off ? 'off' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const button =
    href && !off ? (
      <Link href={href} className={className}>
        {children}
      </Link>
    ) : (
      <button type={type} className={className} disabled={off || busy} onClick={onClick}>
        {busy ? <TruckGlyph /> : null}
        {children}
      </button>
    )

  if (!reason) return button
  return (
    <span className="next">
      {button}
      <span className="why">{reason}</span>
    </span>
  )
}

export function PillButton({
  kind,
  size,
  href,
  external,
  disabled,
  reason,
  busy,
  onClick,
  children,
}: {
  /**
   * `outline` is the primary's hollow twin: a step somebody may take that is not
   * the page's one verb, seen without competing with it (29-Sep-2026). `soft` is
   * for utilities -- an export, a download, a copy of a line.
   */
  kind?: 'default' | 'dark' | 'done' | 'soft' | 'outline' | undefined
  size?: 'md' | 'sm' | undefined
  href?: string | undefined
  external?: boolean | undefined
  disabled?: boolean | undefined
  reason?: string | null | undefined
  busy?: boolean | undefined
  onClick?: (() => void) | undefined
  children: ReactNode
}) {
  const off = Boolean(disabled) || Boolean(reason)
  const className = [
    'pillbtn',
    kind && kind !== 'default' ? kind : '',
    size === 'sm' ? 'sm' : '',
    off ? 'off' : '',
  ]
    .filter(Boolean)
    .join(' ')

  if (href && external) {
    return (
      <a className={className} href={href} target="_blank" rel="noreferrer external">
        {children}
      </a>
    )
  }
  const button =
    href && !off ? (
      <Link href={href} className={className}>
        {children}
      </Link>
    ) : (
      <button type="button" className={className} disabled={off || busy} onClick={onClick}>
        {busy ? <TruckGlyph /> : null}
        {children}
      </button>
    )

  // A pill says why it cannot be pressed for the same reason the big button
  // does: a greyed control with no sentence is a dead end.
  if (!reason) return button
  return (
    <span className="blocked">
      {button}
      <span className="r">{reason}</span>
    </span>
  )
}

export function LinkButton({
  quiet,
  href,
  onClick,
  autoFocus,
  children,
}: {
  quiet?: boolean | undefined
  href?: string | undefined
  onClick?: (() => void) | undefined
  /** Take the keyboard when the layer this sits in opens. See `ui/focus.ts`. */
  autoFocus?: boolean | undefined
  children: ReactNode
}) {
  const className = quiet ? 'linkbtn quiet' : 'linkbtn'
  const mark = autoFocus ? { 'data-autofocus': '' } : {}
  if (href) {
    return (
      <Link href={href} className={className} {...mark}>
        {children}
      </Link>
    )
  }
  return (
    <button type="button" className={className} onClick={onClick} {...mark}>
      {children}
    </button>
  )
}
