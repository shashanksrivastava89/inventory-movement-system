/**
 * Things that are wrong today and may only get less wrong.
 *
 * The consolidation this repository is going through replaces fourteen sets of
 * leg statuses with one, two hundred and twenty inline style objects with a
 * stylesheet, and five copies of "how many days between these dates" with a
 * function. None of that lands in a single commit, and a guard that fails
 * until the last one does is a guard somebody comments out in week two.
 *
 * So each rule is written as a ratchet instead: the number it stands at today
 * is recorded, and the test fails if it goes up. A commit that halves a count
 * is asked to record the new number, which is a thirty-second edit and the
 * only moment anybody has to think about it. When a count reaches its target
 * the rule turns into a plain assertion and the ratchet goes.
 *
 * The counts are deliberately crude — a regex over the source, not a parse.
 * A rule that needs a type checker to state is a rule nobody can act on, and
 * every one of these is trying to make somebody's next change easier rather
 * than to prove a theorem.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(process.cwd(), 'src')

function walk(dir: string, keep = /\.tsx?$/): string[] {
  let out: string[] = []
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  for (const name of entries) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out = out.concat(walk(path, keep))
    else if (keep.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

// Posix-style, so a failure message reads the same on every machine.
const shortName = (path: string) => relative(ROOT, path).split(sep).join('/')
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** Every source file under src/, tests excluded. */
const ALL = walk(ROOT)
const SCREENS = walk(join(ROOT, 'screens'))
const CHROME = ['screens', 'ui', 'shell'].flatMap((dir) => walk(join(ROOT, dir)))

/**
 * Counts a pattern across files and reports where it stands.
 *
 * The failure message names the worst offenders rather than only the number,
 * because "231, expected at most 220" tells you nothing about what to open.
 */
function count(files: string[], pattern: RegExp): { total: number; worst: string[] } {
  const perFile = files
    .map((file) => {
      const found = withoutComments(readFileSync(file, 'utf8')).match(pattern) ?? []
      return { file: shortName(file), n: found.length }
    })
    .filter((row) => row.n > 0)
    .sort((a, b) => b.n - a.n)

  return {
    total: perFile.reduce((sum, row) => sum + row.n, 0),
    worst: perFile.slice(0, 6).map((row) => `${row.file} (${row.n})`),
  }
}

/** Asserts a count has not grown, and says what to do when it has shrunk. */
function ratchet(name: string, at: number, target: number, found: { total: number; worst: string[] }) {
  if (found.total > at) {
    throw new Error(
      `${name}: ${found.total}, was ${at}. This may only go down.\n` +
        `  Worst: ${found.worst.join(', ')}`,
    )
  }
  if (found.total < at) {
    throw new Error(
      `${name}: ${found.total}, down from ${at} — good. Record ${found.total} in ` +
        `src/guards/ratchet.test.ts (target ${target}).`,
    )
  }
}

describe('counts that may only go down', () => {
  /**
   * PERF-8 / UX-8. Two hundred and twenty style objects is the reason a
   * spacing change is a twenty-file commit, and the reason the
   * content-security policy still has to allow inline styles at all.
   *
   * A hundred and twenty-nine of them were a single top margin and are now
   * `.mt-*` classes. What is left is mostly real — a measured width, a grid
   * column — and the target is what a screen legitimately knows that CSS does
   * not.
   */
  it('has no more inline style objects than it did', () => {
    ratchet('inline style objects', 49, 20, count(CHROME, /style=\{\{/g))
  })

  /**
   * PERF-1 / F1. A screen that fetches is a screen that fetches twice. Every
   * `dims.` call moves behind a hook in `app/store/`, which is what makes the
   * cold load six requests instead of fourteen.
   */
  it('has no more screens calling the API directly than they did', () => {
    // `dims.somethingUrl(...)` is not a fetch: it builds the address of a
    // printable sheet, a stored paper or a download, for an `href`. Counting
    // those pushed the number up every time a screen grew a link, which made
    // the ratchet an argument rather than a measurement.
    ratchet('dims.* fetches in screens', 83, 0, count(SCREENS, /\bdims\.(?![a-zA-Z]*Url\b)[a-zA-Z]/g))
  })
})

/**
 * Rules that are already true, and must stay true.
 *
 * These are not ratchets — there is nothing left to count down. They are here
 * rather than in `copy.test.ts` because they are about the *domain*'s
 * vocabulary rather than about what a screen says, and because they were won
 * by the consolidation these ratchets track.
 */
describe('one vocabulary', () => {
  /**
   * DUP-7. Five files carried their own copy of a day in milliseconds and the
   * thresholds that went with them disagreed: seven days silent on the chase
   * board, ten on the ageing screen, and nothing saying which was the rule.
   * `journey/time.ts` is the only arithmetic now, and `THRESHOLDS` beside it
   * is the only set of numbers the product judges by.
   */
  it('does a day of milliseconds in exactly one place', () => {
    const { total, worst } = count(ALL, /86[_]?400[_]?000/g)
    expect(`${total} · ${worst.join(', ')}`).toBe('1 · domain/journey/time.ts (1)')
  })

  /**
   * DUP-6. The carrier's code is not its name, and the docket email said
   * "BLUEDART will collect the consignment" because the table that translates
   * it lived in the SPA twice and in the API not at all. A code reaches a
   * screen only through `journey/names.ts`.
   */
  it('knows what a carrier is called in exactly one place', () => {
    const { total, worst } = count(ALL, /BLUEDART/g)
    expect(`${total} · ${worst.join(', ')}`).toBe('1 · domain/journey/names.ts (1)')
  })

  /**
   * Fourteen sets of leg statuses lived across four files and three of them
   * disagreed — about GRN_RECORDED, every time. A set literal is how that
   * starts: somebody needs four statuses in a hurry, writes them down, and now
   * there are two answers to the same question.
   *
   * `domain/journey/status.ts` is the only file allowed to enumerate them. A
   * screen or a domain module asks a question — `isOnTheDesk`, `isHomeward` —
   * and does not hold its own list.
   */
  it('enumerates the statuses in one file and nowhere else', () => {
    /**
     * What is banned is a *list*, not a mention.
     *
     * `leg.status === 'GRN_RECORDED'` is a fair question and stays, and so
     * does a chip whose text names one status. What must not come back is a
     * second enumeration — two or more of them side by side in an array or a
     * Set — because that is a second answer to a question `journey/status.ts`
     * already answers, and the second answer is the one that drifts.
     */
    const STATUSES = new Set([
      'CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED', 'DISPATCHED', 'DELIVERED', 'INSTALLED',
      'IN_USE', 'DUE_SOON', 'OVERDUE', 'RELEASED', 'RETURN_REQUESTED', 'RETURN_IN_TRANSIT',
      'GRN_RECORDED', 'RETURN_LEG_RAISED', 'ONWARD_LEG_RAISED', 'CANCELLED', 'REJECTED',
      'PENDING_APPROVAL', 'AWAITING_STOCK', 'VALIDATED', 'CONVERTED_TO_SALE',
    ])
    /** Two quoted SHOUTING_NAMES separated by a comma: the shape of a list. */
    const NEIGHBOURS = /'([A-Z][A-Z_]{3,})'\s*,\s*'([A-Z][A-Z_]{3,})'/g

    const offenders: string[] = []
    for (const file of ALL) {
      const name = shortName(file)
      if (name.startsWith('domain/journey/')) continue

      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const [, first, second] of source.matchAll(NEIGHBOURS)) {
        if (STATUSES.has(first!) && STATUSES.has(second!)) offenders.push(`${name}: '${first}', '${second}'`)
      }
    }

    expect(offenders).toEqual([])
  })

  /**
   * And no second phase map. `phaseOf` is exhaustive over the API's enum, so a
   * file that maps statuses to anything else is a second answer to the
   * question the first one already answers.
   */
  it('has one phase map', () => {
    const maps = ALL.filter((file) => /Record<\s*LegStatus/.test(readFileSync(file, 'utf8')))
    expect(maps.map(shortName)).toEqual(['domain/journey/status.ts'])
  })
})

describe('one voice for what happens next', () => {
  /**
   * A toast says what happened. The page says what is next.
   *
   * They used to both guess, and they disagreed: booking a pickup toasted
   * "Send the docket next" while the page underneath said "Record the e-way
   * bill number" — and the page was right, because it is computed from the
   * transition table and the toast was a sentence somebody typed at the call
   * site. Two sources of truth, and the wrong one is the louder.
   *
   * A consequence is fine and often the most useful thing a toast can carry —
   * "the 180-day clock has stopped" is news. A prediction of the next button
   * is not.
   */
  it('has no toast predicting the next step', () => {
    const PREDICTS = new RegExp('toast\\([^)]*\\b(next|then)\\b', 'gi')

    const offenders: string[] = []
    for (const file of CHROME) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const hit of source.match(PREDICTS) ?? []) {
        // `next` as an ordinary identifier — a variable, a property — is not a
        // prediction. Only the word inside a sentence is.
        if (!new RegExp(String.raw`['\`][^'\`]*\b(next|then)\b`, 'i').test(hit)) continue
        offenders.push(`${shortName(file)}: ${hit.slice(0, 70)}…`)
      }
    }

    expect(offenders).toEqual([])
  })
})
