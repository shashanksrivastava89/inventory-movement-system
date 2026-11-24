/**
 * The journey's parts (28-Sep-2026): the status pill, the next step, the
 * stepper, the six dots on a row, the trip box and the three clocks.
 *
 * Every screen draws a stage through these, so a word, a colour and a glyph
 * mean the same thing on the desk's list, the movement page, the case and
 * the requester's card. The words themselves come from `domain/stage.ts`;
 * nothing here makes one up.
 */

import type { ReactNode } from 'react'
import { DOT_STOPS, type ClockRow, type JourneyStop } from '../domain/journey-stops'
import { look, type Place } from '../domain/place'
import { toneFor, TONE_NAME, waitLine, type Reader, type StageFacts, type Tone } from '../domain/stage'
import { Where } from './Cues'
import { Icon, type IconName } from './Icon'

const PLACE_GLYPH: Readonly<Record<Place, IconName>> = {
  shelf: 'archive',
  packing: 'box',
  outbound: 'truck',
  there: 'building',
  free: 'arrowIn',
  inbound: 'truck',
  home: 'home',
  out: 'bang',
}

/**
 * Where it is, as the glyph a row leads with: grey, because a place is never
 * coloured -- the colour on a row is the state's.
 */
export function PlaceTile({ place }: { place: Place }) {
  return (
    <span className="placetile" title={look(place).word} aria-hidden="true">
      <Icon name={PLACE_GLYPH[place]} size={20} stroke={1.6} />
    </span>
  )
}

/** One glyph per tone: an arrow for a next step, a clock for a wait, a warning, a dash, a tick. */
const GLYPH: Readonly<Record<Tone, IconName>> = { y: 'arrowR', b: 'clock', r: 'warn', g: 'minus', k: 'tick' }

export function tonePill(tone: Tone): { className: string; icon: IconName } {
  return { className: `state ${TONE_NAME[tone]}`, icon: GLYPH[tone] }
}

/** A state as a filled pill: its glyph and its word, coloured by what it asks of the reader. */
export function StagePill({
  facts,
  reader,
  size = 'md',
  children,
}: {
  facts: StageFacts
  reader: Reader
  size?: 'sm' | 'md' | 'lg' | undefined
  children?: ReactNode | undefined
}) {
  const tone = toneFor(facts, reader)
  return <TonePill tone={tone} size={size}>{children ?? facts.status}</TonePill>
}

export function TonePill({
  tone,
  size = 'md',
  children,
}: {
  tone: Tone
  size?: 'sm' | 'md' | 'lg' | undefined
  children: ReactNode
}) {
  const { className, icon } = tonePill(tone)
  return (
    <span className={`${className}${size === 'md' ? '' : ` ${size}`}`}>
      <Icon name={icon} size={size === 'lg' ? 15 : 13} stroke={2.2} />
      <span className="txt">{children}</span>
    </span>
  )
}

/**
 * The next step, where a row says it: the desk's verb in the button's colour,
 * or the wait in the tone of the wait, and a quiet line under either. The row
 * is the link; this is what it says it opens for.
 */
export function StepCell({ facts, reader, note }: { facts: StageFacts; reader: Reader; note?: string | null | undefined }) {
  const act = reader === 'desk' ? facts.deskAct : facts.requesterAct
  const waiting = act ? null : waitLine(facts, reader)
  const tone = toneFor(facts, reader)
  const quiet = note ?? facts.note
  return (
    <span className="nextstep">
      {act ? <span className="ns-act">{act}</span> : null}
      {waiting ? <span className={`ns-wait t-${tone}`}>{waiting}</span> : null}
      {quiet && quiet !== 'to hand over' ? <span className="ns-note">{quiet}</span> : null}
      {!act && !waiting && !quiet ? <span className="ns-note">Nothing to do</span> : null}
    </span>
  )
}

/** The date column, in the tone its date carries. */
export function WhenLine({ facts }: { facts: StageFacts }) {
  return <span className={`whenline${facts.whenTone ? ` t-${facts.whenTone}` : ''}`}>{facts.when}</span>
}

// ---- the stepper ------------------------------------------------------------------------

const STOP_GLYPH: Readonly<Record<JourneyStop['state'], IconName | null>> = {
  done: 'tick',
  current: 'arrowR',
  late: 'bang',
  todo: null,
}

/**
 * The journey stepper: every stop, done in green, the one it is at in blue --
 * red where it is late there -- and the rest to come. The same stops on every
 * page that shows a journey.
 */
export function Journey({ stops, label = 'The journey' }: { stops: readonly JourneyStop[]; label?: string | undefined }) {
  return (
    <div className="jsteps-wrap">
    <ol className="jsteps" aria-label={label}>
      {stops.map((stop, i) => {
        const glyph = STOP_GLYPH[stop.state]
        const before = i > 0 && stops[i - 1]?.state === 'done'
        return (
          <li
            key={`${stop.label}-${i}`}
            className={`jstop s-${stop.state}${before ? ' after-done' : ''}${i === 0 ? ' first' : ''}${i === stops.length - 1 ? ' last' : ''}`}
            aria-current={stop.state === 'current' || stop.state === 'late' ? 'step' : undefined}
          >
            <span className="jline" aria-hidden="true">
              <i className="js-left" />
              <span className="jdot">{glyph ? <Icon name={glyph} size={12} stroke={2.6} /> : <i className="jpip" />}</span>
              <i className="js-right" />
            </span>
            <span className="jlabel">{stop.label}</span>
            <span className="jnote">{stop.note}</span>
          </li>
        )
      })}
    </ol>
    </div>
  )
}

/** Six dots and the lines between: where a case is, at the width of a table cell. */
export function JourneyDots({ at, tone }: { at: number; tone: Tone }) {
  return (
    <span className="jdots" role="img" aria-label={at >= DOT_STOPS.length ? 'Received' : `At ${DOT_STOPS[at] ?? ''}`}>
      {DOT_STOPS.map((stop, i) => (
        <span key={stop} className={`jd${i < at ? ' done' : i === at ? ` now t-${tone}` : ''}`}>
          <i className="jd-dot" />
          {i < DOT_STOPS.length - 1 ? <i className="jd-line" /> : null}
        </span>
      ))}
    </span>
  )
}

// ---- the trip box ---------------------------------------------------------------------------

export interface TripBoxEnd {
  readonly place: string
  readonly line?: string | null | undefined
}

/** Where it comes from and where it goes, the carrier between: the top right of a journey's page. */
export function TripBox({ from, to, how }: { from: TripBoxEnd; to: TripBoxEnd; how?: string | null | undefined }) {
  return (
    <div className="tripbox">
      <div className="tb-end">
        <Where role="from" bare>
          {from.place}
        </Where>
        {from.line ? <span className="tb-line">{from.line}</span> : null}
      </div>
      <div className="tb-mid" aria-hidden="true">
        <span className="tb-how">{how ?? ''}</span>
        <span className="tb-rule" />
      </div>
      <div className="tb-end to">
        <Where role="to" bare>
          {to.place}
        </Where>
        {to.line ? <span className="tb-line">{to.line}</span> : null}
      </div>
    </div>
  )
}

// ---- three clocks --------------------------------------------------------------------------

/** A bar drawn as a picture, so its length is an attribute and not a style. */
function Bar({ pct, kind, thick = false }: { pct: number; kind: string; thick?: boolean | undefined }) {
  const h = thick ? 10 : 6
  return (
    <svg className={`cbar ${kind}`} viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <rect className="cbar-track" x="0" y="0" width="100" height={h} rx={h / 2} />
      {pct > 0 ? <rect className="cbar-fill" x="0" y="0" width={Math.max(pct, 3)} height={h} rx={h / 2} /> : null}
    </svg>
  )
}

function kindOf(row: ClockRow): string {
  // A stopped clock is green inside what it measured and red past it.
  if (row.outcome) return row.outcome === 'over' ? 'late' : 'done'
  if (row.name === 'GST limit') return 'gst'
  if (row.binds) return row.over ? 'binds over' : 'binds'
  return 'plain'
}

/** The three clocks as a case page draws them: what each counts, where it ends, what is left. */
export function ClockTable({ rows, note }: { rows: readonly ClockRow[]; note?: string | undefined }) {
  return (
    <section className="card pad clocktable">
      <div className="ct-head">
        <h2 className="ct-title">Three clocks</h2>
        {note ? <span className="ct-note">{note}</span> : null}
      </div>
      {rows.map((row) => (
        <div key={row.name} className={`ct-row${row.binds ? ' binds' : ''}${row.over ? ' over' : ''}${row.outcome === 'within' ? ' within' : ''}`}>
          <span className="ct-name">
            <b>{row.name}</b>
            <span>{row.basis}</span>
          </span>
          <span className="ct-bar">
            <span className="ct-ends">
              <span>{row.start}</span>
              <span>{row.end}</span>
            </span>
            <Bar pct={row.pct} kind={kindOf(row)} thick />
          </span>
          <span className="ct-left">
            <b>{row.left}</b>
            <span>{row.note}</span>
          </span>
        </div>
      ))}
    </section>
  )
}

/** The three clocks at the size of a table cell: a name, a bar, the day it ends. */
export function ClockMini({ rows }: { rows: readonly ClockRow[] }) {
  return (
    <span className="clockmini">
      {rows.map((row) => (
        <span key={row.name} className={`cm-row${row.binds ? ' binds' : ''}${row.over ? ' over' : ''}${row.outcome === 'within' ? ' within' : ''}`}>
          <span className="cm-name">{row.name}</span>
          <Bar pct={row.pct} kind={kindOf(row)} />
          <span className="cm-end">
            {row.outcomeShort ?? (row.started ? row.endShort : row.left === 'no date given' ? 'no date' : row.left)}
          </span>
        </span>
      ))}
    </span>
  )
}
