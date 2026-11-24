/**
 * The registry, against the source it was drawn from.
 *
 * Typing the codes makes a typo a compile error, which is the point. Two
 * things a type cannot catch are caught here: a code left in the table after
 * the last throw of it was deleted, and a status that quietly drifts back to
 * Conflict for something that is plainly not one.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { HttpStatus } from '@nestjs/common'
import { describe, expect, it } from 'vitest'
import { DOMAIN_CODES, statusFor, type DomainCode } from './codes'

const SOURCE = join(process.cwd(), 'src')

function everyFile(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return everyFile(path)
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : []
  })
}

/**
 * Comments do not throw anything.
 *
 * `codes.ts` explains itself with `new DomainError('ALREADY_SUBMITED', ...)`
 * as the example of what no longer compiles, and the first version of this
 * scan found it and asked for it to be registered. A guard that reads prose as
 * code will one day be answered by somebody deleting the prose.
 */
const withoutComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** Every code thrown anywhere, by the one shape that throws one. */
function thrown(): Set<string> {
  const found = new Set<string>()
  for (const path of everyFile(SOURCE)) {
    const source = withoutComments(readFileSync(path, 'utf8'))
    for (const hit of source.matchAll(/new DomainError\(\s*'([A-Z0-9_]+)'/g)) found.add(hit[1] as string)
    for (const hit of source.matchAll(/super\(\s*'([A-Z0-9_]+)'/g)) found.add(hit[1] as string)
    for (const hit of source.matchAll(/'(NOT_YOUR_[A-Z]+)'/g)) found.add(hit[1] as string)
  }
  return found
}

describe('the refusals DIMS has a name for', () => {
  it('holds every code the source throws', () => {
    const missing = [...thrown()].filter((code) => !(code in DOMAIN_CODES))
    expect(missing, 'add these to domain/codes.ts').toEqual([])
  })

  /** A code nobody throws is a name somebody will reach for and get wrong. */
  it('holds nothing the source does not throw', () => {
    const live = thrown()
    const stale = Object.keys(DOMAIN_CODES).filter((code) => !live.has(code))
    expect(stale, 'nothing throws these any more').toEqual([])
  })

  /**
   * The one the registry was written for: `NOT_FOUND` answered **409
   * Conflict**, because the constructor's default was Conflict and nothing
   * ever said otherwise.
   */
  it('answers not-found with not-found', () => {
    expect(statusFor('NOT_FOUND')).toBe(HttpStatus.NOT_FOUND)
  })

  it('keeps a malformed upload a bad request and a used token gone', () => {
    for (const code of ['NO_FILE', 'EMPTY_FILE', 'FILE_TYPE_REFUSED', 'UNREADABLE'] as DomainCode[]) {
      expect(statusFor(code), code).toBe(HttpStatus.BAD_REQUEST)
    }
    expect(statusFor('TOKEN_USED')).toBe(HttpStatus.GONE)
    expect(statusFor('TOKEN_EXPIRED')).toBe(HttpStatus.GONE)
  })

  it('refuses an action on somebody else with a forbidden, and a transition with a 422', () => {
    expect(statusFor('NOT_YOUR_CASE')).toBe(HttpStatus.FORBIDDEN)
    expect(statusFor('NOT_ENTITLED')).toBe(HttpStatus.FORBIDDEN)
    expect(statusFor('TRANSITION_REFUSED')).toBe(HttpStatus.UNPROCESSABLE_ENTITY)
  })

  /** Everything else is a conflict, which is what a refusal usually is. */
  it('answers most of them with a conflict', () => {
    const conflicts = Object.values(DOMAIN_CODES).filter((status) => status === HttpStatus.CONFLICT)
    expect(conflicts.length).toBeGreaterThan(Object.keys(DOMAIN_CODES).length / 2)
  })
})
