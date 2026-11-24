/**
 * Choosing things off a list, as against opening them.
 *
 * The catalogue was built out of `Row`, which is this app's *link* row: it
 * ends in a chevron, the whole width is the hit area, and pressing one takes
 * you to a page. Pressing a catalogue row took you nowhere. It put the
 * instrument in a basket four hundred pixels further down, below the fold,
 * and left the row looking exactly as it had a moment before — so the only
 * evidence that anything had happened was off screen. Three of the ten rows
 * on a typical search had nothing free, and pressing one of those did
 * literally nothing: `add()` returned early when there was no pickup point,
 * silently, and the row invited the press again.
 *
 * A control that selects has to say so before it is pressed, answer
 * immediately when it is, and refuse visibly when it cannot. Hence: a box on
 * the left that is empty or ticked, a ground and a left edge that change the
 * instant it is, and a row that is properly disabled — with the reason where
 * the count would have been — when there is nothing to choose.
 *
 * It is a `checkbox` to assistive technology because that is what it is. The
 * accessible name is the title, the facts and the count, in that order, which
 * is the same sentence a sighted reader takes off the row.
 */

import type { ReactNode } from 'react'
import { Icon } from './Icon'
import { EmptyState, Eyebrow } from './Text'

export function PickList({
  eyebrow,
  empty,
  cap,
  one,
  children,
}: {
  eyebrow?: string | undefined
  empty: string
  /**
   * Cap the height and scroll inside it.
   *
   * A suggestion list sits on top of a form. Six results at full height is
   * four hundred pixels, which pushes every field the person still has to
   * fill off the bottom of the screen with nothing to say they are there.
   */
  cap?: boolean | undefined
  /**
   * One of these, not several.
   *
   * A checkbox is a promise that more than one can be ticked. Naming a
   * colleague or a consignee is a single choice that is consumed the instant
   * it is made — the list disappears and a card takes its place — so a box
   * that is never seen ticked is a control that lies twice: about what the
   * press does, and about how much room the row needs.
   */
  one?: boolean | undefined
  children: ReactNode
}) {
  const any = Array.isArray(children) ? children.flat().some(Boolean) : Boolean(children)
  return (
    <div className={['picks', cap ? 'cap' : '', one ? 'one' : ''].filter(Boolean).join(' ')} {...(one ? { role: 'listbox' } : {})}>
      {eyebrow ? <Eyebrow className="picks-head">{eyebrow}</Eyebrow> : null}
      {any ? children : <EmptyState>{empty}</EmptyState>}
    </div>
  )
}

export function Pick({
  chosen,
  onToggle,
  refuse,
  name,
  title,
  facts,
  note,
  stat,
  statNote,
  one = false,
}: {
  chosen: boolean
  onToggle: () => void
  /**
   * What this row is called out loud: the title, the facts and the count, in
   * that order. Spelled rather than left to name-from-content, because a
   * catalogue of rows that announce themselves as "checkbox, checkbox,
   * checkbox" is the same list the walk found under `Row`, where whole-row
   * links reached the tree as "link, link, link".
   */
  name: string
  /**
   * Why this one cannot be chosen. Its presence disables the row, and the
   * sentence is rendered where the count is — never in a `title`, which is a
   * reason nobody on a phone or a screen reader ever receives.
   */
  refuse?: string | undefined
  title: ReactNode
  /** What the business's own list says about it. Wraps; never truncated. */
  facts: ReactNode
  /** A gap that will bite later, said here where it can still be fixed. */
  note?: ReactNode | undefined
  stat?: ReactNode | undefined
  statNote?: ReactNode | undefined
  /** A single choice: no box, and an option rather than a checkbox. */
  one?: boolean | undefined
}) {
  const className = ['pick', one ? 'one' : '', chosen ? 'on' : '', refuse ? 'off' : ''].filter(Boolean).join(' ')
  return (
    <button
      type="button"
      className={className}
      {...(one
        ? { role: 'option' as const, 'aria-selected': chosen }
        : { role: 'checkbox' as const, 'aria-checked': chosen })}
      aria-label={name}
      disabled={Boolean(refuse)}
      onClick={onToggle}
    >
      {one ? null : (
        <span className="box" aria-hidden="true">
          <Icon name={refuse ? 'minus' : 'tick'} size={14} />
        </span>
      )}
      <span className="body">
        <span className="ttl">{title}</span>
        <span className="facts">{facts}</span>
        {/* A gap on a row nobody can choose is noise, so it goes with the row. */}
        {note && !refuse ? (
          <span className="note">
            <Icon name="bang" size={12} />
            <span>{note}</span>
          </span>
        ) : null}
      </span>
      <span className="stat">
        {refuse ? (
          <span className="norow">{refuse}</span>
        ) : (
          <>
            {stat ? <b>{stat}</b> : null}
            {statNote ? <span>{statNote}</span> : null}
          </>
        )}
      </span>
    </button>
  )
}

/**
 * What has been chosen so far, kept on screen.
 *
 * The bar is the other half of the fix: a press has to land somewhere the
 * presser can see. It is rendered at zero as well as at three, so the first
 * press changes a sentence that was already in view rather than conjuring a
 * section further down the page that nobody scrolls to.
 */
export function PickBar({
  lead,
  quiet,
  children,
}: {
  lead: ReactNode
  /** Nothing chosen yet: present, but not shouting about being empty. */
  quiet?: boolean | undefined
  children?: ReactNode | undefined
}) {
  return (
    <div className={`pickbar${quiet ? ' none' : ''}`} role="status">
      <span className="pb-lead">{lead}</span>
      {children ? <span className="pb-body">{children}</span> : null}
    </div>
  )
}
