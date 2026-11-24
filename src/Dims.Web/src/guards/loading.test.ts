/**
 * A screen must not answer a question it has not heard back on.
 *
 * Seven look-up screens said "Nothing is out.", "0 events.", "Nothing needs
 * you." while the request was still in flight — a false all-clear that a
 * person can read and walk away from before the answer lands. `today.ts` had
 * the convention and a comment explaining why; the other seven did not have
 * the flag at all.
 *
 * Two properties, asserted for every heading rather than described in a
 * comment: a loading sentence is never the same as an empty one, and it reads
 * as something happening rather than as a finding.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openingWords, ROUTES } from '../app/routes'
import { approvalsHeading, decidedHeading } from '../domain/approvals'
import { bottlenecksHeading } from '../domain/bottlenecks'
import { caseHeading } from '../domain/cases'
import { chaseHeading } from '../domain/chase'
import { docketsHeading } from '../domain/dockets'
import { masterHeading } from '../domain/masterData'
import { auditHeading, mailboxHeading } from '../domain/records'
import { settingsHeading } from '../domain/settings'
import { todayHeading } from '../domain/today'

/** Every heading, called with nothing to show — once loading, once not. */
const HEADINGS: readonly { name: string; empty: () => string; loading: () => string }[] = [
  { name: 'today', empty: () => todayHeading([]), loading: () => todayHeading([], true) },
  { name: 'cases', empty: () => caseHeading([]), loading: () => caseHeading([], true) },
  { name: 'chase', empty: () => chaseHeading(0), loading: () => chaseHeading(0, true) },
  { name: 'dockets', empty: () => docketsHeading([]), loading: () => docketsHeading([], true) },
  { name: 'audit', empty: () => auditHeading(0, '', null), loading: () => auditHeading(0, '', null, true) },
  { name: 'mailbox', empty: () => mailboxHeading(0, 'all'), loading: () => mailboxHeading(0, 'all', true) },
  { name: 'approvals', empty: () => approvalsHeading([]), loading: () => approvalsHeading([], true) },
  { name: 'decided', empty: () => decidedHeading([]), loading: () => decidedHeading([], true) },
  {
    name: 'bottlenecks',
    empty: () => bottlenecksHeading({ p50: null }),
    loading: () => bottlenecksHeading({ p50: null }, true),
  },
  { name: 'master data', empty: () => masterHeading([]), loading: () => masterHeading([], true) },
  { name: 'settings', empty: () => settingsHeading([]), loading: () => settingsHeading([], true) },
]

describe('a heading that does not yet know the answer', () => {
  for (const heading of HEADINGS) {
    it(`does not tell ${heading.name} it is empty while it is still asking`, () => {
      expect(`${heading.name}: ${heading.loading()}`).not.toBe(`${heading.name}: ${heading.empty()}`)
    })
  }

  /**
   * A present participle. "Counting what is waiting on you." reads as
   * something happening; "Nothing is waiting on you." reads as an answer, and
   * that is the whole difference.
   */
  for (const heading of HEADINGS) {
    it(`says ${heading.name} is working rather than finished`, () => {
      const said = heading.loading()
      expect(`${heading.name}: ${/\b\w+ing\b/.test(said)}`).toBe(`${heading.name}: true`)
      expect(`${heading.name}: ${said.length <= 90}`).toBe(`${heading.name}: true`)
    })
  }

  /** Never the bare word, which says nothing about what is being waited for. */
  for (const heading of HEADINGS) {
    it(`does not fob ${heading.name} off with "Loading."`, () => {
      expect(heading.loading().trim().toLowerCase()).not.toBe('loading.')
    })
  }
})

/**
 * A page on its way drives the truck (29-Sep-2026: "clicking a row in Active
 * Requests or Cases says Loading instead of the truck icon"). Nine pages a row
 * opens said the bare word -- the case page as its heading -- while every list
 * drove the truck. A page opening is `<Opening />`, the same truck and words as
 * the fallback its code loads behind; a section inside one is a `TruckLoader`
 * that says what it is fetching. Only the truck itself may carry the word.
 */
describe('a page or a section still on its way', () => {
  const ROOT = join(process.cwd(), 'src')
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) return walk(path)
      return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : []
    })
  const FILES = ['screens', 'shell', 'domain', 'app'].flatMap((dir) => walk(join(ROOT, dir)))

  it('never says the bare word outside the truck', () => {
    const bare = /['"`>]Loading\.?['"`<]/
    const offenders = FILES.filter((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .some((line) => !/^\s*(\*|\/\/)/.test(line) && bare.test(line)),
    ).map((path) => path.slice(ROOT.length + 1).replace(/\\/g, '/'))
    expect(offenders).toEqual([])
  })

  it('names what it opens on every route that opens one thing', () => {
    const one = ROUTES.filter((route) => route.pattern.includes('/:'))
    expect(one.filter((route) => !route.opening).map((route) => route.name)).toEqual([])
    const words = one.map((route) => openingWords(route))
    expect(words).toContain('Opening the case.')
    expect(words.every((said) => /^Opening the [a-z]/.test(said))).toBe(true)
  })
})
