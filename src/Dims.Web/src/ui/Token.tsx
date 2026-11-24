/**
 * Where a thing is, as one shape.
 *
 * Twenty-three leg statuses is a vocabulary nobody holds in their head, so the
 * reader ends up reading every row at the same weight. There are eight places
 * an instrument can be, and eight shapes can be learned without being taught.
 * `domain/place.ts` does the collapsing; this draws the answer.
 */

import { look, type Place } from '../domain/place'
import { Icon, type IconName } from './Icon'
import type { Tone } from './Row'

const GLYPH: Record<Place, IconName> = {
  shelf: 'home',
  packing: 'box',
  outbound: 'truck',
  there: 'pin',
  free: 'arrowIn',
  inbound: 'truck',
  home: 'home',
  out: 'bang',
}

/** Tone says state, and the eight places map onto the five states. */
const TONE: Record<Place, Tone> = {
  shelf: 'grey',
  packing: 'yellow',
  outbound: 'blue',
  there: 'green',
  free: 'yellow',
  inbound: 'blue',
  home: 'green',
  out: 'red',
}

export function Token({
  place,
  size = 'md',
  title,
}: {
  place: Place
  size?: 'sm' | 'md' | 'lg' | undefined
  /** Overrides the place's own words, when the row already says where. */
  title?: string | undefined
}) {
  const className = ['token', TONE[place], size === 'md' ? '' : size].filter(Boolean).join(' ')
  return (
    <span className={className} title={title ?? look(place).word} aria-hidden="true">
      <Icon name={GLYPH[place]} size={size === 'sm' ? 13 : size === 'lg' ? 19 : 16} />
    </span>
  )
}

export { look, type Place }
