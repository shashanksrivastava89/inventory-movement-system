/**
 * The journey as a line of stops, and what the ring on it means.
 *
 * ## The bug this file exists to have fixed
 *
 * There was one rail component and two rails. `route.ts` rang the stop the
 * movement had just *reached* — book the pickup and "Pick-up booked" lights
 * up, which reads as a thing still to do the moment after you did it.
 * `requestor.ts` rang the first stop *without* a stamp, which is the next one.
 * Same picture, same colour, opposite meaning, and nothing on either screen
 * said which you were looking at.
 *
 * ## The one semantic
 *
 * A stop is **done** when it has happened. The ring sits on the first stop
 * that has not, and it means *this is what the journey is waiting for* — which
 * is the only thing a ring can usefully mean, because a stop that has happened
 * is already drawn as a tick.
 *
 *   done     it happened, and the stop says when
 *   next     the ring: what the journey is waiting for, and who from
 *   todo     still ahead
 *   skipped  the journey went past it and it never happened
 *   bad      the journey stopped here — cancelled, declined, withdrawn
 *
 * There is deliberately no "now". "Now" was the word that let the two
 * readings coexist: on a booked pickup it meant "just done", on a box in a
 * truck it meant "happening", and on an approval it meant "being decided".
 * Three meanings is not a state.
 *
 * ## Done is monotonic, except where it would be a lie
 *
 * A stop is also done when a later one is, because a pickup nobody recorded
 * does not un-dispatch a box. The rail reads the *last* stamp rather than the
 * first gap, which is how a movement whose desk skipped a step still draws as
 * a journey instead of as a hole.
 *
 * That holds for a stop a later one *proves*: a box cannot be delivered
 * without having been picked up, so a delivery vouches for a pickup nobody
 * typed in. It does not hold for a stop that is somebody's decision. Raising
 * the return does not mean the holder released the instrument — and the rail
 * said it did, ticking "Released" off the back of a return leg that existed.
 * Shashank saw it on a case with Jorja: a step that had not happened, showing
 * as though it had, which is the one thing a journey must never do.
 *
 * So a stop may say `implied: false`, and then only its own stamp counts. When
 * the journey has gone past it anyway it draws as `skipped`, which is the
 * truthful picture: this did not happen, and the movement carried on.
 */

export type RailState = 'done' | 'next' | 'todo' | 'skipped' | 'bad'

/** A stop as its journey defines it, before the line is drawn. */
export interface RailStop {
  readonly key: string
  readonly label: string
  /** The one fact the stop has room for. Shown once it is done or still ahead. */
  readonly sub?: string | undefined
  /**
   * What the stop says while the journey is waiting for it — "with Blue Dart",
   * "deciding · 3 days", "Sales Admin". Only ever shown on the ring, because
   * it is the one stop where "who are we waiting for" is the question.
   */
  readonly waiting?: string | undefined
  /** True once it has happened. */
  readonly done?: boolean | undefined
  /**
   * Whether a later stop happening is proof this one did. True by default,
   * because most of a journey is physics: a box that was delivered was picked
   * up, whether or not anybody recorded the pickup.
   *
   * `false` for a stop that is a decision rather than a consequence — the
   * release above all. Nothing downstream vouches for it, so without its own
   * stamp it is not done, and the rail says `skipped` rather than pretending.
   */
  readonly implied?: boolean | undefined
  /** When it happened, already formatted. */
  readonly when?: string | undefined
  /** The place or the person. Kept even when the row shows the date instead. */
  readonly note?: string | undefined
  /** Where this stop leads, when it is a movement of its own. */
  readonly href?: string | undefined
}

export interface RailNode extends RailStop {
  readonly state: RailState
}

export interface RailOptions {
  /**
   * The last stop the status implies is done, by index, for journeys whose
   * middle stops have no stamp of their own. -1 means the status implies
   * nothing and only the stamps count.
   */
  readonly impliedDone?: number | undefined
  /** The journey stopped: the word for why, shown on the stop it stopped at. */
  readonly bad?: string | undefined
}

/**
 * Stops to nodes: everything up to the last thing that happened is done, the
 * one after it is the ring, the rest are ahead.
 */
export function buildRail(stops: readonly RailStop[], options: RailOptions = {}): RailNode[] {
  let reached = options.impliedDone ?? -1
  stops.forEach((stop, index) => {
    if (stop.done) reached = Math.max(reached, index)
  })

  /*
   * The ring is the first stop the journey is actually waiting for, and a stop
   * it has already gone past is not that — even when the stop never happened.
   * So the ring is still `reached + 1`, and an unstamped decision behind it
   * draws as skipped rather than pulling the ring backwards onto a stop nobody
   * is waiting for any more.
   */
  const ring = reached + 1

  return stops.map((stop, index) => {
    /*
     * A stop knows a date and a place and the row has room for one of them.
     * The date wins where there is one — "when did it leave" is the question
     * people bring to a rail — and the place is what a stop nothing has
     * happened at can still say.
     */
    const said = stop.sub ?? stop.when ?? stop.note
    const line = (sub: string | undefined): Partial<RailStop> => (sub ? { sub } : {})

    if (index <= reached) {
      const happened = stop.done || stop.implied !== false
      return { ...stop, ...line(happened ? said : undefined), state: happened ? 'done' : 'skipped' }
    }
    if (index !== ring) return { ...stop, ...line(said), state: 'todo' }
    if (options.bad) return { ...stop, sub: options.bad, state: 'bad' }
    // The ring is the one stop that answers "who are we waiting for".
    return { ...stop, ...line(stop.waiting ?? said), state: 'next' }
  })
}

/** What a stop says when it is opened: its state, then what it knows. */
export function railFacts(node: RailNode): { state: string; rows: { k: string; v: string }[] } {
  const state =
    node.state === 'done'
      ? node.when
        ? `Done on ${node.when}.`
        : 'Done.'
      : node.state === 'next'
        ? 'This is what the journey is waiting for.'
        : node.state === 'bad'
          ? 'This stop was not reached.'
          : node.state === 'skipped'
            ? 'This did not happen, and the movement carried on.'
            : 'Still ahead.'
  const rows: { k: string; v: string }[] = []
  if (node.when) rows.push({ k: 'When', v: node.when })
  if (node.note) rows.push({ k: 'Where', v: node.note })
  return { state, rows }
}
