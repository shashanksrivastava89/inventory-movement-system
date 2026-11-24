/**
 * The DIMS truck: the Acme lockup carried as its container, a cab in front, three wheels.
 *
 * DIMS moves instruments, so its mark is the thing that moves them, built around the
 * official Acme logo rather than beside it (24-Sep-2026: "a long truck built around the
 * Acme official logo itself"). It is the brand in the bar, the splash while DIMS starts,
 * and -- moving -- what DIMS shows while it is doing something: a list loading, a request
 * going in, a docket being sent, a pickup being booked -- and, once one of those lands, the
 * confirmation that drives across the screen (`ui/motion.tsx`). One truck, everywhere, so a
 * person learns it once.
 *
 * `tone` is the ground it stands on: `navy` for the bar, the splash and the sign-in (a white
 * cab, light rims), `light` for a card or a page (a navy cab). The Acme pill stays the
 * official green on both. Motion stops for anybody who has asked their system for less.
 */

import { useWritesInFlight } from '../api/activity'
import { useRoute } from '../app/router'
import { openingWords } from '../app/routes'
import { ACME_PILL, ACME_WORD } from './acmeMark'
import { BUMPER, CAB, CHASSIS, GLASS, LAMP, LOCKUP_AT, SPEED_LINES, spokes, TRUCK_BOX, WHEEL, WHEELS } from './truckShape'

type Ground = 'navy' | 'light'

/*
 * The truck's box is wide enough for the lockup, a cab and the speed lines behind it
 * (`truckShape.ts`). Parked, the speed lines go and the box starts at the truck's tail: three
 * short lines beside a logo in the bar read as a menu button.
 */

export function DimsTruck({
  height = 30,
  tone = 'navy',
  moving = false,
  label = 'Acme DIMS',
}: {
  height?: number | undefined
  tone?: Ground | undefined
  moving?: boolean | undefined
  /** What a screen reader hears. Empty where the truck is decoration beside words that say it. */
  label?: string | undefined
}) {
  const x0 = moving ? 0 : TRUCK_BOX.tail
  const width = Math.round((height * (TRUCK_BOX.width - x0)) / TRUCK_BOX.height)
  return (
    <svg
      viewBox={`${x0} 0 ${TRUCK_BOX.width - x0} ${TRUCK_BOX.height}`}
      width={width}
      height={height}
      className={`dt dt-${tone}${moving ? ' dt-moving' : ''}`}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {moving ? (
        <g className="dt-speed">
          {SPEED_LINES.map(([x1, y1, x2, y2]) => (
            <line key={y1} x1={x1} y1={y1} x2={x2} y2={y2} />
          ))}
        </g>
      ) : null}
      <g className="dt-body">
        <g transform={`translate(${LOCKUP_AT.x} ${LOCKUP_AT.y})`}>
          <path className="dt-pill" d={ACME_PILL} />
          <path className="dt-word" d={ACME_WORD} />
        </g>
        <rect className="dt-chassis" {...CHASSIS} />
        <path className="dt-cab" d={CAB} />
        <path className="dt-glass" d={GLASS} />
        <rect className="dt-lamp" {...LAMP} />
        <rect className="dt-bumper" {...BUMPER} />
      </g>
      {WHEELS.map((cx) => (
        <g key={cx} className="dt-wheel">
          <circle className="dt-tyre" cx={cx} cy={WHEEL.cy} r={WHEEL.tyre} />
          <circle className="dt-rim" cx={cx} cy={WHEEL.cy} r={WHEEL.rim} />
          <path className="dt-spoke" d={spokes(cx)} />
        </g>
      ))}
    </svg>
  )
}

/**
 * The truck on the road, with what is happening beside it: a list still loading, DIMS still
 * starting. The road moves under the truck, so it drives on the spot.
 */
export function TruckLoader({
  label = 'Loading.',
  size = 'md',
  tone = 'light',
}: {
  label?: string | undefined
  size?: 'sm' | 'md' | 'lg' | undefined
  tone?: Ground | undefined
}) {
  const height = size === 'lg' ? 64 : size === 'sm' ? 20 : 32
  return (
    // A status only when it has words to announce; the splash says its own beside the truck.
    <span className={`truck-loader tl-${size} tl-on-${tone}`} {...(label ? { role: 'status' } : {})}>
      <span className="tl-drive">
        <DimsTruck height={height} tone={tone} moving label="" />
        <span className="tl-road" aria-hidden="true" />
      </span>
      {label ? <span className="tl-label">{label}</span> : null}
    </span>
  )
}

/**
 * A screen on its way -- its code, or its first answer from the API -- as the truck and what it
 * is opening: "Opening the case." (29-Sep-2026: a row pressed on Active requests or Cases
 * opened on a bare "Loading." where every list drives the truck). One element for both waits,
 * in the same place and the same words, so opening a row is one truck from the press to the
 * page. `aria-busy` is what a browser test waits on before it reads anything.
 */
export function Opening() {
  const found = useRoute().match
  return (
    <div className="pane" aria-busy="true">
      <TruckLoader size="sm" label={found ? openingWords(found.route) : 'Opening.'} />
    </div>
  )
}

/**
 * The truck in a button that has been pressed: a silhouette in the button's own ink, wheels
 * turning, where a spinner used to go round.
 */
export function TruckGlyph({ size = 14 }: { size?: number | undefined }) {
  return (
    <svg viewBox="0 0 30 16" width={Math.round((size * 30) / 16)} height={size} className="tg" aria-hidden="true">
      <rect x="1" y="1.5" width="17" height="9.5" rx="2" />
      <path d="M19.5 4.5h4.8l3.7 4.2V11h-8.5z" />
      <g className="tg-wheel">
        <circle cx="6" cy="13" r="2.4" />
      </g>
      <g className="tg-wheel">
        <circle cx="23" cy="13" r="2.4" />
      </g>
    </svg>
  )
}

/**
 * DIMS at work: while a write takes longer than a glance -- a request going in, a docket
 * going out, a pickup booked, a stage's last verb -- the truck drives in a pill under the bar.
 * Every write passes `client.ts`, so no screen has to remember to show it.
 */
export function TruckBusy() {
  const busy = useWritesInFlight(250)
  if (!busy) return null
  return (
    <div className="truck-busy" role="status">
      <DimsTruck height={18} tone="light" moving label="" />
      <span>Working on it…</span>
    </div>
  )
}
