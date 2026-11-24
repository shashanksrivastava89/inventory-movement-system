/**
 * Which of a case's legs a screen is about.
 *
 * The same reversed `find` was written out by hand at six sites, and the sets
 * inside them did not agree: five excluded `GRN_RECORDED` and one did not,
 * with a comment on the odd one out explaining why — "a case sitting received
 * and unclosed needs a row too, and its last leg is a GRN".
 *
 * Both readings are right. They answer two different questions, and writing
 * them out inline six times is what made a distinction look like a bug. The
 * table below is that distinction, stated once.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  liveLegOf,
  openLegOf,
  SUPERSEDED_LEG_STATUSES,
  TERMINAL_LEG_STATUSES,
  type LegStatus,
} from './leg-state-machine'

const leg = (status: LegStatus, legSequence = 1) => ({ status, legSequence })

describe('the two sets', () => {
  it('differ by exactly the received one', () => {
    expect([...TERMINAL_LEG_STATUSES].sort()).toEqual([...SUPERSEDED_LEG_STATUSES, 'GRN_RECORDED'].sort())
    expect(SUPERSEDED_LEG_STATUSES).not.toContain('GRN_RECORDED')
  })

  /** A holder who has finished has not ended the movement; the desk has work. */
  it('counts neither released nor requested as an ending', () => {
    for (const still of ['RELEASED', 'RETURN_REQUESTED', 'IN_USE', 'OVERDUE'] as LegStatus[]) {
      expect(TERMINAL_LEG_STATUSES).not.toContain(still)
    }
  })
})

describe('whose move is it', () => {
  it('is the newest leg with something still to do', () => {
    const legs = [leg('ONWARD_LEG_RAISED', 1), leg('DISPATCHED', 2)]
    expect(openLegOf(legs)?.legSequence).toBe(2)
  })

  it('skips back past a leg a later one took over from', () => {
    const legs = [leg('RETURN_LEG_RAISED', 1), leg('CANCELLED', 2)]
    expect(openLegOf(legs)).toBeUndefined()
  })

  /**
   * The answer that matters: a case that is back at Chennai has nothing open,
   * and a board that draws a row for it is inventing work.
   */
  it('answers nothing for a case that is received', () => {
    expect(openLegOf([leg('ONWARD_LEG_RAISED', 1), leg('GRN_RECORDED', 2)])).toBeUndefined()
    expect(openLegOf([])).toBeUndefined()
  })
})

describe('what tells the story', () => {
  it('keeps a received leg, because that is the row a closed-but-unclosed case has', () => {
    const legs = [leg('RETURN_LEG_RAISED', 1), leg('GRN_RECORDED', 2)]
    expect(liveLegOf(legs)?.legSequence).toBe(2)
    expect(openLegOf(legs)).toBeUndefined()
  })

  it('falls back to the last one when every leg has been taken over from', () => {
    const legs = [leg('CANCELLED', 1), leg('REJECTED', 2)]
    expect(liveLegOf(legs)?.legSequence).toBe(2)
  })

  it('has nothing to say about a case with no legs at all', () => {
    expect(liveLegOf([])).toBeUndefined()
  })

  /** On everything that is not received or superseded, the two agree. */
  it('agrees with the open one wherever there is something open', () => {
    for (const status of ['CHALLAN_GENERATED', 'DISPATCHED', 'INSTALLED', 'RELEASED', 'RETURN_REQUESTED'] as LegStatus[]) {
      const legs = [leg('ONWARD_LEG_RAISED', 1), leg(status, 2)]
      expect(liveLegOf(legs), status).toEqual(openLegOf(legs))
    }
  })
})

/**
 * And nobody writes the set out again.
 *
 * Six copies is what this replaced, and the way a seventh appears is somebody
 * needing the answer in a hurry two files away. The one place a status list
 * like this is still written by hand is `cases.service.ts`, where the question
 * is *which* superseded status to reinstate — a return or an onward — which is
 * a different question and names one at a time.
 */
describe('the set itself', () => {
  const SOURCE = join(process.cwd(), 'src')

  function everyFile(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return everyFile(path)
      return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : []
    })
  }

  it('is written down once', () => {
    const written = everyFile(SOURCE)
      .filter((path) => !path.endsWith('leg-state-machine.ts'))
      .flatMap((path) =>
        readFileSync(path, 'utf8')
          .split(/\r?\n/)
          .map((line) => ({ line: line.trim(), where: path.slice(SOURCE.length + 1).split(sep).join('/') }))
          .filter(({ line }) => line.includes("'ONWARD_LEG_RAISED'") && line.includes("'RETURN_LEG_RAISED'"))
          .map(({ where, line }) => `${where}  ${line}`),
      )

    /*
     * Named by what the line says rather than by which line it is. The
     * allowance used to be `cases.service.ts:656`, which meant every edit
     * anywhere above it failed this test and taught the next person to bump a
     * number rather than read the rule.
     */
    expect(written, 'use openLegOf, liveLegOf or TERMINAL_LEG_STATUSES').toEqual([
      // The reinstatement, which names one at a time and means it.
      "cases/cases.service.ts  status: isReturn ? 'RETURN_LEG_RAISED' : 'ONWARD_LEG_RAISED',",
    ])
  })
})
