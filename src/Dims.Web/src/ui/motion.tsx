/**
 * The truck, driving: what a stage's last verb looks like once it has landed.
 *
 * AFE Workbench sends a paper plane off the page when a request goes in (its `core/motion.js`,
 * `sendOff`). DIMS moves instruments, so its confirmation is the branded truck (24-Sep-2026:
 * "do similar with the truck -- and a bit slower so it's visible"), at three paces:
 *
 *   send    ~1.5s  a booking or a box leaving: a request submitted, approved, its docket sent,
 *                  its dispatch recorded, an onward booking raised. A small wind-up, then away.
 *   dash    ~0.85s a quick step forward: the pickup booked, a review passed, a return raised.
 *   arrive  ~1.2s  a trip over: a delivery confirmed, the GRN recorded. It pulls in and brakes.
 *
 * Nothing else moves: not paperwork, uploads or reminders, and never an act that takes
 * something back -- a cancel, a send-back, a turn-down.
 *
 * Three rules, AFE's own. It runs AFTER the write has succeeded, so it is a confirmation and
 * never a lie told over a failure, and nothing waits on it: the layer sits over the whole app
 * and keeps driving while the screen changes underneath. It animates transform and opacity
 * alone, on one element, with the Web Animations API -- no library, no layout. And
 * `prefers-reduced-motion` is an instruction: nothing drives, the words say it all.
 *
 * It starts where the act was pressed (the last pointer press, which for a sheet is its
 * button), so the truck leaves from the thing that sent it.
 */

import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { DimsTruck } from './Truck'

export type Pace = 'send' | 'dash' | 'arrive'

interface FlightSpec {
  readonly id: number
  readonly pace: Pace
  readonly x: number
  readonly y: number
  readonly done: () => void
}

const DURATION: Record<Pace, number> = { send: 1500, dash: 850, arrive: 1200 }
const HEIGHT: Record<Pace, number> = { send: 44, dash: 30, arrive: 38 }
/** The moving truck's box is 560 wide by 150 high. */
const widthOf = (pace: Pace) => Math.round((HEIGHT[pace] * 560) / 150)

let flights: readonly FlightSpec[] = []
let nextId = 1
const listeners = new Set<() => void>()
let lastPress: { x: number; y: number; at: number } | null = null

function emit(): void {
  for (const listener of listeners) listener()
}

if (typeof window !== 'undefined') {
  // Where the last act was pressed, so a flight can leave from it. Passive and capturing: it
  // sees every press and slows none.
  window.addEventListener(
    'pointerdown',
    (event) => {
      lastPress = { x: event.clientX, y: event.clientY, at: Date.now() }
    },
    { capture: true, passive: true },
  )
}

/**
 * Which of a movement's acts drive the truck once they land, and how. Everything else stays
 * still: an e-way bill, a paper, a case-log number, an installation -- a screen that moved at
 * every step would be a screen nobody could read.
 */
const PACES: Readonly<Record<string, Pace>> = {
  DOCKET: 'send',
  CONFIRM_DISPATCH: 'send',
  RECORD_RETURN_DISPATCH: 'send',
  RECORD_CARRIER_TOKEN: 'dash',
  REQUEST_RETURN: 'dash',
  CONFIRM_DELIVERY: 'arrive',
  RECORD_GRN: 'arrive',
}

export function paceOf(trigger: string): Pace | null {
  return PACES[trigger] ?? null
}

/** Has this person asked for less movement? Read live: it can change mid-session. */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Where a flight starts: the element given, else the press that caused it, else the middle. */
function origin(from: Element | null | undefined): { x: number; y: number } {
  const width = window.innerWidth
  const height = window.innerHeight
  let x = width * 0.45
  let y = height * 0.55
  if (from) {
    const box = from.getBoundingClientRect()
    x = box.left + box.width / 2
    y = box.top + box.height / 2
  } else if (lastPress && Date.now() - lastPress.at < 10_000) {
    x = lastPress.x
    y = lastPress.y
  }
  // Clear of the bar and of the window's edges, wherever the press was.
  return {
    x: Math.min(Math.max(x, 70), Math.max(70, width - 70)),
    y: Math.min(Math.max(y, 96), Math.max(96, height - 48)),
  }
}

/**
 * Send the truck on its way. Call it once the act has succeeded.
 *
 * With `from`, that element is the thing being sent -- the request card on the wizard's last
 * step -- and it shrinks away as the truck pulls out of it, AFE's shape; the promise settles
 * when it has gone, so the caller can move on without cutting it short. Without, the promise
 * settles at once. Either way the truck drives on by itself.
 */
export function driveOff(pace: Pace, from?: Element | null): Promise<void> {
  if (typeof window === 'undefined' || reducedMotion() || listeners.size === 0) return Promise.resolve()
  const at = origin(from)
  const id = nextId++
  let restore = () => {}
  let over = false
  const spec: FlightSpec = {
    id,
    pace,
    ...at,
    done: () => {
      if (over) return
      over = true
      restore()
      flights = flights.filter((one) => one.id !== id)
      emit()
    },
  }
  flights = [...flights, spec]
  emit()

  if (!from || typeof (from as HTMLElement).animate !== 'function') return Promise.resolve()
  const panel = from as HTMLElement
  const shrink = panel.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: 'scale(.9)', opacity: 0 },
    ],
    { duration: 420, easing: 'cubic-bezier(.6,0,.8,.4)', fill: 'forwards' },
  )
  // A motion helper gives back what it borrowed: the panel is itself again once the truck has
  // gone, whether or not the screen moved on (AFE learnt this with a panel-shaped hole).
  restore = () => shrink.cancel()
  return new Promise((resolve) => {
    shrink.addEventListener('finish', () => resolve())
    shrink.addEventListener('cancel', () => resolve())
    // A tab in the background paints no frames and finishes no animation; the caller moves on
    // regardless, a moment after the shrink would have ended.
    setTimeout(resolve, 700)
  })
}

/** How the truck moves, from where it starts. Transform and opacity only. */
function keyframesFor(spec: FlightSpec): Keyframe[] {
  const place = `translate(${spec.x}px, ${spec.y}px) translate(-50%, -50%)`
  const away = window.innerWidth - spec.x + widthOf(spec.pace)
  switch (spec.pace) {
    case 'send':
      return [
        { transform: `${place} translateX(-24px) scale(.7)`, opacity: 0 },
        { transform: `${place} translateX(0) scale(1)`, opacity: 1, offset: 0.16 },
        // A breath back on the springs, then away, gathering speed to the edge.
        {
          transform: `${place} translateX(-12px) scale(1)`,
          opacity: 1,
          offset: 0.34,
          easing: 'cubic-bezier(.55,0,.85,.35)',
        },
        { transform: `${place} translateX(${away}px) scale(1)`, opacity: 1 },
      ]
    case 'dash':
      return [
        { transform: `${place} translateX(-10px) scale(.8)`, opacity: 0 },
        { transform: `${place} translateX(0) scale(1)`, opacity: 1, offset: 0.14, easing: 'cubic-bezier(.5,0,.9,.4)' },
        { transform: `${place} translateX(${away}px) scale(1)`, opacity: 1 },
      ]
    case 'arrive':
      return [
        {
          transform: `${place} translateX(${-spec.x - widthOf(spec.pace)}px)`,
          opacity: 1,
          easing: 'cubic-bezier(.15,.75,.3,1)',
        },
        { transform: `${place} translateX(0)`, opacity: 1, offset: 0.68 },
        { transform: `${place} translateX(0)`, opacity: 1, offset: 0.86 },
        { transform: `${place} translateX(0) scale(.96)`, opacity: 0 },
      ]
  }
}

function TruckFlight({ spec }: { spec: FlightSpec }) {
  const box = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (!element || typeof element.animate !== 'function') {
      spec.done()
      return
    }
    const run = element.animate(keyframesFor(spec), { duration: DURATION[spec.pace], fill: 'forwards' })
    run.addEventListener('finish', spec.done)
    run.addEventListener('cancel', spec.done)
    // The same for the road: a flight in a tab nobody is looking at clears itself on time.
    const late = setTimeout(spec.done, DURATION[spec.pace] + 400)
    // Unhooked before it is stopped: React's development double-mount cancels the first run,
    // and a cancel that ended the flight would end every flight before it began.
    return () => {
      clearTimeout(late)
      run.removeEventListener('finish', spec.done)
      run.removeEventListener('cancel', spec.done)
      run.cancel()
    }
  }, [spec])
  return (
    <div ref={box} className={`fly fly-${spec.pace}`}>
      <DimsTruck height={HEIGHT[spec.pace]} tone="light" moving label="" />
      <span className="fly-shadow" />
    </div>
  )
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The layer every flight drives across, over the whole app. Mounted once, in the shell. */
export function FlightLayer() {
  const list = useSyncExternalStore(subscribe, () => flights, () => flights)
  if (!list.length) return null
  return createPortal(
    <div className="flylayer" aria-hidden="true">
      {list.map((spec) => (
        <TruckFlight key={spec.id} spec={spec} />
      ))}
    </div>,
    document.body,
  )
}

/** Whether a truck is on the road, so nothing else draws a second one at the same moment. */
export function useFlying(): boolean {
  return useSyncExternalStore(subscribe, () => flights.length > 0, () => false)
}
