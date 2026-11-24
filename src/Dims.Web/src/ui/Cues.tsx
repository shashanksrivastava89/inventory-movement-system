/**
 * The two questions a logistics screen is read for: **where is it**, and
 * **what state is it in**. Everything else on a page is detail.
 *
 * So those two are not written as ordinary text and they are not written as
 * ordinary chips either. They each get one shape, used everywhere, and the two
 * shapes are deliberately unlike each other:
 *
 *  - **A place is a pin and a name.** No fill and no *state* tone — a place is
 *    not a state, and putting it in green or red would say it was. The glyph
 *    is what the eye finds and the weight is what lifts the name out of the
 *    sentence around it.
 *  - **A state is a filled rectangle with a glyph and the word.** Colour is
 *    the state (green settled · blue moving · yellow needs a person · red
 *    blocked · grey inert), the glyph repeats it for anybody who cannot see
 *    the colour, and the word settles it. A rectangle, because `.tag` — the
 *    pill — is a plain fact, and a queue where the state looks like every
 *    other fact is a queue that has to be read rather than scanned.
 *
 * **A place carries one more thing: which of the three it is.** A city on a
 * screen means the material is AT it, GOING TO it, or COMING FROM it, and
 * drawing all three the same way leaves the reader to work it out from the
 * status vocabulary — the thing the pin exists to spare them. So there are two
 * place colours, from and to, the direction word is written in front of the
 * name, and a place that is simply where the thing stands wears neither.
 *
 * Two colours and not eight: an earlier pass hashed a hue per city so a column
 * could be grouped by eye, and it was pretty and it meant nothing. Direction is
 * what a person actually needs off a place.
 *
 * Both take their vocabulary from `domain/place.ts`, so a screen cannot invent
 * a ninth place, a sixth tone or a fourth direction.
 */

import type { ReactNode } from 'react'
import { look, type Facing, type Place } from '../domain/place'
import { Icon, type IconName } from './Icon'
import type { Tone } from './Row'

type Size = 'sm' | 'md' | 'lg'

/*
 * All three are said out loud, including the one that is simply where the
 * thing stands: "at Hyderabad" is a statement, and a bare "Hyderabad" beside a
 * status word is not.
 */
const WORD: Readonly<Record<Facing, string>> = { at: 'at', to: 'to', from: 'from' }

/**
 * Where something is, where it is going, or where it came from.
 *
 * A city name inside a joined identity string — `Constance Condron · Jodhpur ·
 * 271BR65418` — is the fact people scan for and the one that looks like every
 * other segment. Wrapped, it is the only pin on the line, and it says which
 * kind of place it is.
 */
export function Where({
  children,
  size = 'md',
  quiet = false,
  role = 'at',
  bare = false,
  title,
}: {
  children: ReactNode
  size?: Size | undefined
  /** For a second place on the same line — where it came from, not where it is. */
  quiet?: boolean | undefined
  /** At it, going to it, or coming from it. Colours the pin and the name. */
  role?: Facing | undefined
  /** Drop the direction word, where something above already says it. */
  bare?: boolean | undefined
  title?: string | undefined
}) {
  const className = ['where', size === 'md' ? '' : size, quiet ? 'quiet' : '', role === 'at' ? '' : role]
    .filter(Boolean)
    .join(' ')
  const word = bare ? '' : WORD[role]
  return (
    <span className={className} {...(title ? { title } : {})}>
      <Icon name="pin" size={size === 'lg' ? 17 : size === 'sm' ? 12 : 14} />
      <span className="nm">
        {/*
          * The space is a real one, not a margin.
          *
          * A row's accessible name is its text run together, so a direction
          * drawn with a gap and written without one is read out as
          * "atNew Delhi". The gap stays in the CSS; this is for the ear.
          */}
        {word ? <i className="dir">{word} </i> : null}
        {children}
      </span>
    </span>
  )
}

/**
 * A row's identity line with the place at the front of it, pinned.
 *
 * Every list in the app joins who, where and which reference with middots, and
 * the place was one segment of four at the same weight as the rest. It leads
 * now, because "where is this one" is the question a queue is scanned for.
 */
export function Ident({
  where,
  role = 'at',
  from,
  children,
}: {
  where?: string | null | undefined
  role?: Facing | undefined
  /**
   * Where the movement started, when it is under way and the origin is known.
   *
   * A row that says only "to Jodhpur" leaves out the half of the journey a
   * desk needs to book a van against. Drawn as the two ends and an arrow
   * rather than two labelled phrases, because the row has one line and the
   * colours already say which end is which.
   */
  from?: string | null | undefined
  children: ReactNode
}) {
  const pair = role === 'to' && from && where && from !== where
  if (!where) return <>{children}</>
  return (
    <>
      {pair ? (
        <span className="trip-sm">
          <Where size="sm" role="from" bare>
            {from}
          </Where>
          {/*
            * The arrow says "to" and a glyph says nothing out loud, so a row
            * read aloud was "New Delhi Chennai" — two cities and no journey
            * between them. The word is for the ear only; the arrow is the
            * whole of it on screen.
            */}
          <Icon name="arrowR" size={11} />
          <span className="sr"> to </span>
          <Where size="sm" role="to" bare>
            {where}
          </Where>
        </span>
      ) : (
        <Where size="sm" role={role}>
          {where}
        </Where>
      )}
      {children ? ' · ' : null}
      {children}
    </>
  )
}

/**
 * The glyph a state wears when the caller names a tone rather than a place.
 *
 * Defaulted rather than asked for, because the rule is that every state
 * carries a glyph — and a rule with an optional argument is a suggestion.
 */
const TONE_GLYPH: Readonly<Record<Tone, IconName>> = {
  green: 'tick',
  blue: 'truck',
  yellow: 'clock',
  red: 'bang',
  grey: 'minus',
}

const PLACE_GLYPH: Readonly<Record<Place, IconName>> = {
  shelf: 'home',
  packing: 'box',
  outbound: 'truck',
  there: 'pin',
  free: 'arrowIn',
  inbound: 'truck',
  home: 'home',
  out: 'bang',
}

const PLACE_TONE: Readonly<Record<Place, Tone>> = {
  shelf: 'grey',
  packing: 'yellow',
  outbound: 'blue',
  there: 'green',
  free: 'yellow',
  inbound: 'blue',
  home: 'green',
  out: 'red',
}

/**
 * What state something is in, in the words a person would use.
 *
 * Hand it a `place` and the tone, the glyph and the words all come from the
 * one table — which is what stops "On its way" being green on one screen and
 * blue on the next. Hand it a tone instead where the state is not a place at
 * all: a request waiting on an approver is not somewhere.
 */
export function Status({
  place,
  tone,
  icon,
  size = 'md',
  title,
  children,
}: {
  place?: Place | undefined
  tone?: Tone | undefined
  icon?: IconName | undefined
  size?: Size | undefined
  title?: string | undefined
  children?: ReactNode | undefined
}) {
  const shade: Tone = tone ?? (place ? PLACE_TONE[place] : 'grey')
  const glyph: IconName = icon ?? (place ? PLACE_GLYPH[place] : TONE_GLYPH[shade])
  // `state`, not `stat`: `.pick .stat` is the availability figure on a
  // catalogue row, and one name for two things is how a class ends up
  // inheriting a layout nobody meant it to have.
  const className = ['state', shade, size === 'md' ? '' : size].filter(Boolean).join(' ')
  return (
    <span className={className} {...(title ? { title } : {})}>
      <Icon name={glyph} size={size === 'lg' ? 15 : 13} />
      <span className="txt">{children ?? (place ? look(place).word : '')}</span>
    </span>
  )
}
