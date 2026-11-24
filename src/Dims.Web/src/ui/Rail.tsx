/**
 * The journey, drawn. Done, here now, still ahead, a grey stop the movement
 * went past without it happening — and a red one where something went wrong.
 *
 * Every node carries one sub-line: when it happened, or the one fact worth
 * knowing at that stop. It wraps to two rows on a phone rather than shrinking
 * to unreadable.
 */

import { Fragment } from 'react'
import { Link } from '../app/router'
import { railFacts, type RailNode } from '../domain/journey/rail'
import { PillButton } from './Cta'
import { Icon } from './Icon'
import { useSheet } from './Sheet'
import { useViewer } from './Viewer'

/** A paper a stop produced, opened from the stop that produced it. */
export interface RailPaper {
  readonly id: string
  readonly label: string
  readonly fileName: string
  readonly url?: string | undefined
  readonly as?: 'image' | 'pdf' | 'page' | undefined
  /** The file to keep, where the page shown is not it: the challan's PDF. */
  readonly downloadUrl?: string | undefined
}

export interface RailStop {
  readonly rows?: readonly { k: string; v: string }[] | undefined
  readonly papers?: readonly RailPaper[] | undefined
}

/** An earlier stage, and what going back to it would take — as the server said. */
export interface RailRollbackTarget {
  readonly key: string
  readonly label: string
  readonly may: boolean
  readonly why?: string | undefined
  readonly loses: readonly string[]
}

/**
 * Going back to a stop, for the desk and IT. See `screens/shared/RollBack.tsx`.
 *
 * Asked when a stop is opened, so the answer is never older than the press.
 */
export interface RailRollback {
  /**
   * The stage a stop goes back to. For the latest stop that is done, `latest`
   * asks for the stage just before it — "Undo this" — because a stage is not
   * an earlier stage of itself, and the booking Jorja had just recorded wrong
   * had no way back from its own stop.
   */
  readonly lookup: (
    stopKey: string,
    latest: boolean,
  ) => Promise<{ target: RailRollbackTarget | null; why: string | null; undo: boolean }>
  /** "Roll back here" or "Undo this" was pressed: the losses, the reason, and the doing of it. */
  readonly onRollBack: (target: RailRollbackTarget, undoing?: string) => void
}

export function Rail({
  nodes,
  eyebrow,
  detail,
  rollback,
}: {
  nodes: readonly RailNode[]
  /** Which journey this is, shown above a stop that has been opened. */
  eyebrow?: string | undefined
  /**
   * What this stop holds beyond its date and its place: the facts recorded
   * there, and the papers it produced. Without it a stop opens to two lines
   * and is not worth the press.
   */
  detail?: ((node: RailNode) => RailStop | null) | undefined
  /** Going back to a stop, where the viewer may. Absent, the sheet only tells. */
  rollback?: RailRollback | undefined
}) {
  const viewer = useViewer()
  const sheet = useSheet()
  /*
   * A stop knows a date and a place and the row has room for one of them, so
   * pressing it is how the other is read. It is also where somebody looks
   * first when they want to know what a word on the journey means.
   */
  // The latest stop that is done: the one "Undo this" belongs to.
  const latest = nodes.reduce((at, node, index) => (node.state === 'done' ? index : at), -1)

  const onOpen = async (node: RailNode) => {
    const { state, rows } = railFacts(node)
    const more = detail?.(node) ?? null
    // What the stop recorded leads; the date and the place are the fallback
    // for a stop that recorded nothing.
    const shown = more?.rows?.length ? more.rows : rows
    const papers = more?.papers ?? []

    /*
     * Rolling back to this stop, where it is an earlier stage: offered as the
     * sheet's second verb, or refused in words beside a button that says what
     * would have been offered — never quietly missing.
     */
    const isLatest = nodes.indexOf(node) === latest
    const found = rollback ? await rollback.lookup(node.key, isLatest).catch(() => null) : null
    const target = found?.target ?? null
    const refusal = target ? (target.may ? null : (target.why ?? null)) : node.state === 'done' ? (found?.why ?? null) : null
    const verb = found?.undo ? 'Undo this' : 'Roll back here'

    const choice = await sheet.open<'rollback'>({
      ...(eyebrow ? { eyebrow } : {}),
      title: node.label,
      sub: state,
      body:
        shown.length || papers.length || refusal ? (
          <>
            {shown.length ? (
              <div className="card mt-6">
                {shown.map((row) => (
                  <div className="korow" key={row.k}>
                    <span className="fv">
                      <span className="f">{row.k}</span>
                      <span className="v plain">{row.v}</span>
                    </span>
                    <span />
                  </div>
                ))}
              </div>
            ) : null}
            {papers.length ? (
              <>
                <div className="sect mt-16">
                  What it produced
                </div>
                <div className="card mt-6">
                  {papers.map((paper) => (
                    <div className="korow" key={paper.id}>
                      <span className="fv">
                        <span className="f">{paper.label}</span>
                        <span className="v plain">
                          <button type="button" className="linkbtn" onClick={() => viewer.show(paper)}>
                            {paper.fileName} <Icon name="expand" size={11} />
                          </button>
                        </span>
                      </span>
                      <span />
                    </div>
                  ))}
                </div>
              </>
            ) : null}
            {refusal ? (
              <div className="blocked mt-14">
                <PillButton disabled>{verb}</PillButton>
                <span className="r">{refusal}</span>
              </div>
            ) : null}
          </>
        ) : undefined,
      actions: target?.may
        ? [
            { label: 'Close', value: null, tone: 'sec' },
            { label: verb, value: 'rollback', tone: 'dark' },
          ]
        : [{ label: 'Close', value: null, tone: 'sec' }],
    })
    if (choice === 'rollback' && target && rollback) rollback.onRollBack(target, found?.undo ? node.label : undefined)
  }
  return (
    <div className="rail">
      {nodes.map((node, index) => (
        <Fragment key={node.key}>
          {index > 0 ? <span className={node.state === 'done' ? 'link done' : 'link'} /> : null}
          <Node node={node} index={index} onOpen={(one) => void onOpen(one)} />
        </Fragment>
      ))}
    </div>
  )
}

function Node({
  node,
  index,
  onOpen,
}: {
  node: RailNode
  index: number
  onOpen?: ((node: RailNode) => void) | undefined
}) {
  const dot = (
    <span className={`dot${node.state === 'todo' ? '' : ` s-${node.state}`}`}>
      {node.state === 'done' ? (
        <Icon name="tick" size={15} stroke={2.4} />
      ) : node.state === 'bad' ? (
        <Icon name="x" size={14} stroke={2.4} />
      ) : node.state === 'skipped' ? (
        <Icon name="minus" size={14} stroke={2.4} />
      ) : (
        index + 1
      )}
    </span>
  )
  const body = (
    <>
      {dot}
      <span>
        <b>{node.label}</b>
        {node.sub ? <span className="s">{node.sub}</span> : null}
      </span>
    </>
  )
  if (node.href) {
    return (
      <Link href={node.href} className="node" style={{ textDecoration: 'none' }}>
        {body}
      </Link>
    )
  }
  if (onOpen) {
    return (
      <button type="button" className="node open" onClick={() => onOpen(node)}>
        {body}
      </button>
    )
  }
  return <span className="node">{body}</span>
}

/** The wizard's journey, which doubles as its navigation. */
export function Stepper({
  steps,
  current,
  issues,
  reach,
}: {
  steps: readonly { readonly n: number; readonly label: string; readonly href: string }[]
  current: number
  /** Steps with something unfinished: a red dot blocks, a yellow one waits. */
  issues?: Readonly<Record<number, 'block' | 'pending'>> | undefined
  /**
   * The furthest step the Continue button would let somebody reach.
   *
   * Without it the breadcrumb was a way round the validation: every step was a
   * link, so a person could press "Send" from the first question and arrive at
   * a summary of nothing. A step past this one is not a link.
   */
  reach?: number | undefined
}) {
  return (
    <nav className="stepper" aria-label="The steps of this request">
      {steps.map((step) => {
        const state = step.n < current ? 'done' : step.n === current ? 'on' : ''
        const issue = issues?.[step.n]
        const said = issue === 'block' ? 'needs an answer' : issue === 'pending' ? 'waiting' : ''
        const shut = reach !== undefined && step.n > reach
        const label = `Step ${step.n} of ${steps.length}: ${step.label}${shut ? ', not yet' : said ? `, ${said}` : ''}`
        const inside = (
          <>
            {/*
             * The fill was dead for the whole of the rebuild. The component
             * rendered `.meter` -- a class that exists for progress bars and
             * carries no fill of its own -- while the stylesheet wrote the
             * done/current widths against `.seg .bar`. Seven identical grey
             * dashes across the top of every step, which is what a loading
             * skeleton looks like, and no sense of how far along you were.
             *
             * `.fill`, not `.bar`: the green chrome calls its sticky header
             * `.bar`, and an element here matching that picks up
             * `position: sticky` and a 20px padding along with it.
             */}
            <span className="fill">
              <i />
            </span>
            <span className="lab">
              <span className="num">{step.n}</span>
              <span className="txt">{step.label}</span>
              {issue ? <span className={issue === 'pending' ? 'dot pending' : 'dot'} /> : null}
            </span>
          </>
        )
        if (shut) {
          return (
            <span key={step.n} className="seg locked" aria-disabled="true" aria-label={label}>
              {inside}
            </span>
          )
        }
        return (
          <Link
            key={step.n}
            href={step.href}
            className={`seg ${state}`.trim()}
            aria-label={label}
            {...(step.n === current ? { 'aria-current': 'step' as const } : {})}
          >
            {inside}
          </Link>
        )
      })}
    </nav>
  )
}
