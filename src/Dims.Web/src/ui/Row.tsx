/**
 * A row in a list, and the tiles above it.
 *
 * Two rules the shape enforces:
 *
 *  - Identity travels with every row: who, which instrument, where. A list of
 *    references is a list nobody can read without opening each one.
 *  - One chip, and it says the single thing standing between this row and
 *    being finished. Two chips is a paragraph with a different haircut.
 *
 * A bucket opens the list below it; tapping the open one closes it, and which
 * one is open lives in the query so a reload and a shared link agree.
 */

import type { CSSProperties, ReactNode } from 'react'
import { Link, useRoute } from '../app/router'
import { Icon, type IconName } from './Icon'
import { EmptyState, Eyebrow } from './Text'

export type Tone = 'green' | 'blue' | 'yellow' | 'red' | 'grey'

// ---- tiles -----------------------------------------------------------------

export interface BucketSpec {
  readonly key: string
  readonly n: ReactNode
  readonly title: string
  /** One computed sentence. Say what is in it, or what would be. */
  readonly detail: string
  readonly tone: Tone
  /**
   * The glyph in the medallion.
   *
   * Required, because a tile without one is five identical coloured
   * rectangles and the colour alone has to carry both "which pile" and "how
   * urgent". The shape is read before the sentence is, which is what makes a
   * row of tiles scannable rather than readable.
   */
  readonly icon: IconName
}

export function Buckets({
  buckets,
  open,
  onToggle,
  columns,
}: {
  buckets: readonly BucketSpec[]
  open: string | null
  onToggle: (key: string) => void
  columns?: 3 | 4 | 5 | 6 | undefined
}) {
  const wide = columns === 4 ? ' four' : columns === 5 ? ' five' : columns === 6 ? ' six' : ''
  return (
    <div className={`buckets${wide}`}>
      {buckets.map((bucket) => (
        <button
          key={bucket.key}
          type="button"
          className={`bucket ${bucket.tone}${open === bucket.key ? ' on' : ''}`}
          aria-pressed={open === bucket.key}
          aria-label={`${bucket.title}, ${typeof bucket.n === 'number' ? bucket.n : ''}`.trim()}
          onClick={() => onToggle(bucket.key)}
        >
          <span className="bhead">
            <span className="ico" aria-hidden="true">
              <Icon name={bucket.icon} size={15} />
            </span>
            <span className="n">{bucket.n}</span>
          </span>
          <span className="t">{bucket.title}</span>
          <span className="d">{bucket.detail}</span>
        </button>
      ))}
    </div>
  )
}

/**
 * Which tile is open, kept in the address so Back leaves the page. Under
 * `open` unless the list already had a word for it (`kind`, `lens`).
 */
export function useOpenBucket(fallback: string | null, key = 'open'): [string | null, (pile: string) => void] {
  const route = useRoute()
  const open = route.query.get(key) ?? fallback
  const toggle = (pile: string) => {
    route.setQuery({ [key]: open === pile ? null : pile })
  }
  return [open, toggle]
}

// ---- rows ------------------------------------------------------------------

export function RowList({
  eyebrow,
  empty,
  aside,
  children,
}: {
  eyebrow?: string | undefined
  empty?: string | undefined
  /**
   * One control for the list rather than for a row in it — clearing away old
   * drafts, exporting what is shown. It sits on the eyebrow line, so a list
   * with nothing in it still offers it and a row keeps its own trailing slot.
   */
  aside?: ReactNode | undefined
  children: ReactNode
}) {
  const any = Array.isArray(children) ? children.flat().some(Boolean) : Boolean(children)
  return (
    <div className="list">
      {eyebrow || aside ? (
        <div className="list-head">
          {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : <span />}
          {aside ? <span className="list-aside">{aside}</span> : null}
        </div>
      ) : null}
      {any ? children : <EmptyState>{empty ?? 'Nothing here.'}</EmptyState>}
    </div>
  )
}

export function Row({
  href,
  onClick,
  lead,
  title,
  status,
  identity,
  aside,
  chips,
  progress,
  trailing,
  cols,
  tone,
}: {
  href?: string | undefined
  onClick?: (() => void) | undefined
  /** A place token or an avatar. */
  lead?: ReactNode | undefined
  title: ReactNode
  /**
   * What state the thing is in, in the words a person would use: "With the
   * customer", "On its way", "Free to move".
   *
   * Leads the identity line and is set in the ink, because a queue where the
   * only statement of state is a glyph on the left is a queue you have to
   * learn eight shapes to read. UAT said it in words on every row and that
   * was the right call; the glyph stays, and now it is confirmed rather than
   * decoded.
   */
  status?: ReactNode | undefined
  /** Who, where, which reference. Never empty. */
  identity: ReactNode
  aside?: ReactNode | undefined
  chips?: ReactNode | undefined
  progress?: ReactNode | undefined
  /**
   * A control that belongs to this row rather than to the thing it opens —
   * blocking a unit, chasing a case. Its presence makes the row a container
   * with a link inside it, because a button inside a link is neither.
   */
  trailing?: ReactNode | undefined
  cols?: string | undefined
  /**
   * Where this row is, as a ground.
   *
   * A list of white rows with one chip each is a wireframe of a list: finding
   * the yellow ones means reading every line. The row carries the same tone
   * its chip does, at a quarter the strength, with the colour repeated on a
   * 3px edge down the left so a column of them reads as a column.
   */
  tone?: Tone | undefined
}) {
  const body = (
    <>
      {lead ?? <span />}
      <span className="namecol">
        <span className="ttl">{title}</span>
        <span className="id">
          {status ? <b className="st">{status}</b> : null}
          {identity}
        </span>
      </span>
    </>
  )
  const rest = (
    <>
      <span className="amt mono">{aside}</span>
      <span className="tagcol">{chips}</span>
      <span className="progcol">{progress}</span>
    </>
  )
  const chevron = (
    <span className="chev">
      <Icon name="chevR" size={16} />
    </span>
  )
  /*
   * The columns ride as a custom property rather than as the property itself.
   * An inline `gridTemplateColumns` outranks every stylesheet rule, so a row
   * that named its own columns kept the desktop grid on a phone and pushed its
   * chip off the side of the screen -- and the chip is the point of the row.
   * As a variable, the narrow-width rules can still take the grid back.
   */
  const style = cols ? ({ '--cols': cols } as CSSProperties) : undefined
  const className = `lrow${tone ? ` t-${tone}` : ''}`

  if (trailing) {
    return (
      <div className={className} style={style}>
        {href ? (
          <Link href={href} className="reach">
            {body}
          </Link>
        ) : (
          <button type="button" className="reach" onClick={onClick}>
            {body}
          </button>
        )}
        {rest}
        {trailing}
      </div>
    )
  }

  if (href) {
    return (
      <Link href={href} className={className} style={style}>
        {body}
        {rest}
        {chevron}
      </Link>
    )
  }
  /*
   * Nowhere to go and nothing to do: a still row. It used to be a button with a chevron and
   * no onClick, which is a dead click that looks like every live one -- the instruments on
   * Bottlenecks, and any stage nothing has reached yet (24-Sep-2026). The empty chevron slot
   * keeps the row's columns where its neighbours have them.
   */
  if (!onClick) {
    return (
      <div className={`${className} still`} style={style}>
        {body}
        {rest}
        <span className="chev" />
      </div>
    )
  }
  return (
    <button type="button" className={className} style={style} onClick={onClick}>
      {body}
      {rest}
      {chevron}
    </button>
  )
}

// ---- chips -----------------------------------------------------------------

export function Tag({
  tone,
  icon,
  title,
  children,
}: {
  tone?: Tone | undefined
  icon?: IconName | undefined
  /** The full sentence, when the chip carries a shortened one. */
  title?: string | undefined
  children: ReactNode
}) {
  const className = ['tag', tone && tone !== 'green' ? tone : '', icon ? '' : 'pad'].filter(Boolean).join(' ')
  return (
    <span className={className} {...(title ? { title } : {})}>
      {icon ? <Icon name={icon} size={13} /> : null}
      <span className="txt">{children}</span>
    </span>
  )
}

/** A consequence, shown under the answer that caused it. */
export function Reveal({
  tone,
  icon,
  children,
}: {
  tone?: Tone | undefined
  icon?: IconName | undefined
  children: ReactNode
}) {
  const className = ['reveal', tone && tone !== 'green' ? tone : ''].filter(Boolean).join(' ')
  return (
    <span className={className}>
      {icon ? <Icon name={icon} size={15} /> : null}
      <span className="txt">{children}</span>
    </span>
  )
}

export function Avatar({
  name,
  tone,
  size,
}: {
  name: string
  tone?: 'blue' | 'dark' | 'gold' | 'lime' | 'red' | 'grey' | undefined
  size?: 'xs' | 'lg' | 'xl' | undefined
}) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const initials =
    ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase() || '?'
  return <span className={['av', tone ?? '', size ?? ''].filter(Boolean).join(' ')}>{initials}</span>
}

export function Progress({ done, of }: { done: number; of: number }) {
  const pct = of > 0 ? Math.min(100, Math.round((done / of) * 100)) : 0
  return (
    <span className="prog">
      <span className="meter">
        <i style={{ width: `${pct}%` }} />
      </span>
      <span>
        {done} of {of}
      </span>
    </span>
  )
}
