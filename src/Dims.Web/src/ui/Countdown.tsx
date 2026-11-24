/**
 * The time left, running.
 *
 * A date is a fact somebody reads once and files away. The demo window is not
 * that kind of fact: it is a promise the requestor made, it is the thing the
 * desk chases them about, and it wants to be felt rather than noted. So once
 * the installation is recorded — the moment the window actually opens — the
 * page carries a clock that moves.
 *
 * Nothing here asks the server anything. The due date arrives with the case
 * and the arithmetic is done in the browser.
 *
 * How precisely it counts depends on how much is left, which is the fix for
 * a 90-day window ticking off seconds. Hours and seconds on a three-month
 * horizon are decoration -- nobody reads them, and a number that changes
 * every second next to a date three months away teaches the eye to skip the
 * whole panel. So: days alone until the last week, hours and minutes inside
 * it, and seconds only on the last day, when a second is a thing a person
 * might actually act on. The timer slows to match, so a page left open on a
 * ninety-day case re-renders once a minute rather than five thousand times
 * an hour.
 */

import { useEffect, useState } from 'react'
import { formatDate } from '../lib/format'

export interface CountdownProps {
  /** The date it is promised back. */
  readonly until: string
  /** What the clock is counting to, in three or four words. */
  readonly label: string
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A promise is kept until the end of the day it names, not at midnight before. */
function endOfDay(date: string): number {
  const at = new Date(date)
  at.setHours(23, 59, 59, 999)
  return at.getTime()
}

function two(n: number): string {
  return String(Math.floor(n)).padStart(2, '0')
}

/** How fine the clock reads, given how much of it is left. */
export function precisionFor(daysEitherWay: number): 'days' | 'minutes' | 'seconds' {
  if (daysEitherWay < 1) return 'seconds'
  if (daysEitherWay <= 7) return 'minutes'
  return 'days'
}

/** How often a clock of that precision has anything new to say. */
const TICK = { days: MINUTE, minutes: 30 * SECOND, seconds: SECOND } as const

export function Countdown({ until, label }: CountdownProps) {
  const [now, setNow] = useState(() => Date.now())
  const span = Math.abs(endOfDay(until) - now)
  const precision = precisionFor(span / DAY)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK[precision])
    return () => clearInterval(timer)
  }, [precision])

  const over = endOfDay(until) - now < 0
  const days = Math.floor(span / DAY)
  const hhmm = `${two((span % DAY) / HOUR)}:${two((span % HOUR) / MINUTE)}`
  const clock = precision === 'days' ? '' : precision === 'minutes' ? hhmm : `${hhmm}:${two((span % MINUTE) / SECOND)}`
  const tone = over ? 'red' : days <= 7 ? 'yellow' : 'green'

  return (
    <div className={`ticker ${tone}`} role="timer" aria-live="off">
      <span className="tk">
        <span className="d">{days}</span>
        <span className="dl">{days === 1 ? 'day' : 'days'}</span>
        {clock ? <span className="hm mono">{clock}</span> : null}
      </span>
      <span className="tw">
        <span className="t1">{over ? `${label}, and it has gone by` : label}</span>
        <span className="t2">
          {over ? 'Overdue since' : 'Due back on'} {formatDate(until)}
        </span>
      </span>
    </div>
  )
}
