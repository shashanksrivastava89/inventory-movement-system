/**
 * An onward move is where a leg left from, never how many came before it.
 *
 * `legSequence > 1` stood in for "onward" in nine places across the API and
 * the SPA. It is also true of a return, and of a first movement drawn again
 * after a rollback cancelled the one before it — a box that never left Chennai
 * read as being collected from a customer. `isOnwardLeg` is the rule, and the
 * leg view carries it as `isOnward`; this keeps a tenth copy from appearing.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isOnwardLeg } from './direction'

describe('an onward move', () => {
  it('is forward and out of somewhere that is not ours', () => {
    expect(isOnwardLeg({ direction: 'FORWARD', shipFromLocationId: null })).toBe(true)
    expect(isOnwardLeg({ direction: 'FORWARD', shipFromLocationId: 'loc-chennai' })).toBe(false)
    expect(isOnwardLeg({ direction: 'RETURN', shipFromLocationId: null })).toBe(false)
  })
})

describe('nobody counts legs to find one', () => {
  const API = join(process.cwd(), 'src')
  const SPA = join(process.cwd(), '..', 'Dims.Web', 'src')

  function everyFile(dir: string): string[] {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      return []
    }
    return names.flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return everyFile(path)
      return /\.tsx?$/.test(name) && !/\.(spec|test)\.tsx?$/.test(name) ? [path] : []
    })
  }

  /** A comparison of a leg's sequence with one: the shape "is it the first, or onward" takes. */
  const COUNTING = /legSequence\s*(?:>=?|<=?|===?|!==?)\s*1\b/

  it('asks where a leg left from, in the API and in the SPA alike', () => {
    const found = [API, SPA].flatMap((root) =>
      everyFile(root).flatMap((path) =>
        readFileSync(path, 'utf8')
          .split(/\r?\n/)
          .filter((line) => COUNTING.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('//'))
          .map((line) => `${path.slice(root.length + 1).split(sep).join('/')}  ${line.trim()}`),
      ),
    )
    expect(found, 'use isOnwardLeg on the server and leg.isOnward on a screen').toEqual([])
  })
})
