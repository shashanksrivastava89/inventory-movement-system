/**
 * A movement, drawn the way a ticket draws one: where it starts, where it
 * ends, and one line across the middle saying how and how long.
 *
 * The screens this replaces stated the route as prose — "Acme Life Sciences
 * India Pvt Ltd — Chennai demo room to ALL INDIA INST OF MED SCI - JODHPUR,
 * Jodhpur" — buried between the instrument and the purpose, so the two facts a
 * logistics desk reads first were the two hardest to find. An itinerary makes
 * them the shape of the block: two ends and a line, readable before any of the
 * words are.
 *
 * The middle is not decoration. It carries the state badge, because "where is
 * it" and "what is happening to it" are one glance, and under the rule it says
 * how it travels and for how long.
 *
 * **The two ends share three rows, and that is why the wrappers vanish.** Laid
 * out as three columns of stacked content, the destination — which carries an
 * address and a chip or two — made its own column taller, and `align-items`
 * could centre the columns against each other or top them, but either way FROM
 * and TO sat at different heights and the rule crossed neither city. So `.tend`
 * and `.tleg` are `display: contents` and their parts are placed on a shared
 * grid: labels on row one, the two cities and the rule between them on row two,
 * everything else on row three. The line now runs from one city to the other,
 * which is the only place it means anything.
 */

import type { ReactNode } from 'react'
import { Icon } from './Icon'
import { Where } from './Cues'

export interface TripEnd {
  /** The city. The one word somebody is looking for. */
  readonly place: string
  /** Whose address it is: "Chennai demo room", "AIIMS Jodhpur". */
  readonly name?: string | undefined
  /** The street, the pin code — the rest of the address, on one line. */
  readonly detail?: ReactNode | undefined
  /** A date that belongs to this end: "leaves 30-Sep", "back around 09-Oct". */
  readonly note?: ReactNode | undefined
  /** Chips that belong to this end — who signs for it, the registration. */
  readonly under?: ReactNode | undefined
}

export function Trip({
  from,
  to,
  badge,
  note,
  mode,
}: {
  from: TripEnd
  to: TripEnd
  /** The state, in the middle of the line. A `Status`, normally. */
  badge?: ReactNode | undefined
  /** How it travels, under the rule: "air · 9 days with the instrument". */
  note?: ReactNode | undefined
  mode?: 'AIR' | 'ROAD' | null | undefined
}) {
  /*
   * The vehicle always points at the destination.
   *
   * A return leg used to flip it, which was meant to say "homeward" and
   * instead said the opposite of the drawing it sat in: the line reads left to
   * right from FROM to TO, and a truck pointing left inside it asks whether
   * the thing is going back to where it started. The ends are labelled; the
   * arrow only has one job.
   */
  return (
    <div className="trip">
      <End end={from} label="From" />

      <div className="tleg">
        <div className="tbadge">{badge ?? null}</div>
        <div className="trule" aria-hidden="true">
          <i className="tdot" />
          <i className="tbar" />
          <span className="tveh">
            <Icon name={mode === 'AIR' ? 'plane' : 'truck'} size={14} />
          </span>
          <i className="tbar" />
          <i className="tdot far" />
        </div>
        <div className="tmid">{note ?? null}</div>
      </div>

      <End end={to} label="To" side="to" />
    </div>
  )
}

function End({ end, label, side }: { end: TripEnd; label: string; side?: 'to' | undefined }) {
  return (
    <div className={side ? 'tend to' : 'tend'}>
      <div className="tlbl">{label}</div>
      <div className="tcity">
        {/* `bare`: the FROM / TO label above says the direction already. */}
        <Where size="lg" bare role={side ? 'to' : 'from'}>
          {end.place}
        </Where>
      </div>
      <div className="trest">
        {end.name ? <div className="tnm">{end.name}</div> : null}
        {end.detail ? <div className="tdt">{end.detail}</div> : null}
        {end.note ? <div className="tnote">{end.note}</div> : null}
        {end.under ? <div className="tunder">{end.under}</div> : null}
      </div>
    </div>
  )
}
