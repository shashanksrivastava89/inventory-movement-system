/**
 * Whether DIMS is in the middle of doing something.
 *
 * Every write -- a request sent, a docket gone, a pickup booked, a stage's
 * last verb -- goes through `request()` in `client.ts`, whichever screen
 * started it, so this is counted there and read here; the truck drives while
 * the count is above nought (`ui/Truck.tsx TruckBusy`). Previews and marking a
 * notice read are not acts anybody waits on, and `client.ts` leaves them out.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

let inFlight = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** One write begun. Call what comes back when it ends, however it ends; a second call does nothing. */
export function beginWrite(): () => void {
  inFlight += 1
  emit()
  let ended = false
  return () => {
    if (ended) return
    ended = true
    inFlight -= 1
    emit()
  }
}

/**
 * True while a write has been going for longer than a glance.
 *
 * A write that answers in a tenth of a second is not worth a truck crossing
 * the screen; one that takes longer is, so the question is asked after
 * `delayMs` and answered for as long as anything is still in flight.
 */
export function useWritesInFlight(delayMs = 250): boolean {
  const busy = useSyncExternalStore(subscribe, () => inFlight > 0, () => false)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!busy) {
      setShown(false)
      return
    }
    const timer = setTimeout(() => setShown(true), delayMs)
    return () => clearTimeout(timer)
  }, [busy, delayMs])
  return busy && shown
}
