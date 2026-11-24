/**
 * The rules the rebuild exists to keep, enforced on the source.
 *
 * Every one of these is a habit that produced the screens being replaced: a
 * paragraph explaining a control, thirty-five hand-rolled card styles, a list
 * of statuses written into a screen, a sheet whose verbs were OK and Cancel,
 * and a reason for a disabled button hidden in a `title` attribute.
 *
 * They run on `screens/`, `ui/` and `shell/`, which by now is all of it: the
 * old `features/` folder and the shim that kept it working are gone.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(process.cwd(), 'src')
const SCOPE = ['screens', 'ui', 'shell']

function walk(dir: string): string[] {
  let out: string[] = []
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  for (const name of entries) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out = out.concat(walk(path))
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

const FILES = SCOPE.flatMap((dir) => walk(join(ROOT, dir)))
const shortName = (path: string) => path.slice(ROOT.length + 1).replace(/\\/g, '/')

/** Everything else a stray byte has hidden in: the tests, and the stylesheets. */
function everything(dir: string): string[] {
  let out: string[] = []
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  for (const name of entries) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out = out.concat(everything(path))
    else if (/\.(tsx?|css)$/.test(name)) out.push(path)
  }
  return out
}

const ALSO = everything(ROOT)

/**
 * The browser tests, which are another package and the same hazard.
 *
 * It has now happened four times, and the fourth was a backspace inside a
 * regex in `e2e/specs/cues.spec.ts` — a file this guard could not see, in a
 * suite whose whole job is to catch what nothing else can. A guard that
 * stops at a package boundary stops at the boundary the fault walks across.
 */
const BROWSER_TESTS = everything(join(process.cwd(), '..', '..', 'e2e', 'specs')).concat(
  everything(join(process.cwd(), '..', '..', 'e2e', 'fixtures')),
)

/** Comments carry the reasoning; only what a person can read on screen counts. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

describe('the source keeps the rules', () => {
  it('has files to check', () => {
    expect(FILES.length).toBeGreaterThan(10)
  })

  /**
   * "If we need to explain, the design already failed." Ninety characters is
   * about a line and a half — enough for a sentence, not enough for a lesson.
   */
  it('has no string on screen longer than a sentence', () => {
    /** SVG path data is a drawing, not words. */
    const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz\d\s.,-]+$/
    const long: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      const strings = source.match(/'[^'\\\n]{91,}'|"[^"\\\n]{91,}"/g) ?? []
      for (const found of strings) {
        if (PATH_DATA.test(found.slice(1, -1))) continue
        long.push(`${shortName(file)}: ${found.slice(0, 80)}...`)
      }
    }
    expect(long).toEqual([])
  })

  /**
   * A character nobody can see is a character nobody can review.
   *
   * Twice in this pass a regular expression picked up an invisible byte on the
   * way into a file and went on passing, matching nothing: a U+0084 inside the
   * API's mangled-symbol table, and two backspaces inside a selector guard
   * written here. Neither is visible in an editor, in a diff, or in a review.
   */
  it('has nothing in it that cannot be seen', () => {
    const invisible: string[] = []
    // Tests too, the stylesheets, and the browser suite next door. It has now
    // happened four times: a backspace inside a test's own regex twice, and a
    // NUL where `content: '<backslash>00B7'` was meant to be -- so every
    // catalogue row printed "B7" for a month and nobody could see why.
    for (const file of [
      ...FILES,
      ...walk(join(ROOT, 'guards')),
      ...walk(join(ROOT, 'domain')),
      ...ALSO,
      ...BROWSER_TESTS,
    ]) {
      const source = readFileSync(file, 'utf8')
      for (const [at, one] of [...source].entries()) {
        const code = one.charCodeAt(0)
        if (code < 32 && one !== '\n' && one !== '\r' && one !== '\t') {
          invisible.push(`${shortName(file)}: U+${code.toString(16).padStart(4, '0')} at ${at}`)
        }
      }
    }
    expect(invisible).toEqual([])
  })

  /**
   * Thirty-five near-identical CARD / LABEL / primaryButton objects were what
   * made the old screens impossible to change together. A measured width is
   * the only thing a screen legitimately knows that CSS does not.
   */
  it('styles in CSS, not in objects', () => {
    const ALLOWED = /^(width|minWidth|maxWidth|height|gridTemplateColumns|gridColumn|flex|marginTop|marginLeft|top|right|left|bottom|textDecoration|background|display|flexDirection|gap|alignItems|justifyContent|padding|minHeight|position|zIndex|whiteSpace|overflow|overflowX|borderTop|paddingTop|marginBottom|fontSize|textAlign|--[a-z-]+)$/
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const block of source.match(/style=\{\{[^}]*\}\}/g) ?? []) {
        for (const key of block.match(/([a-zA-Z-]+):/g) ?? []) {
          const name = key.slice(0, -1)
          if (!ALLOWED.test(name)) offenders.push(`${shortName(file)}: style={{ ${name} }}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  /**
   * What a screen may offer comes from the server's transition table, never
   * from a list of statuses typed into the screen. Two is enough to pick a
   * branch; more is a state machine growing a second home.
   */
  it('does not grow a second state machine', () => {
    const STATUSES =
      /\b(DRAFT|SUBMITTED|AWAITING_STOCK|VALIDATED|PENDING_APPROVAL|APPROVED|REJECTED|WITHDRAWN|FULFILLED|CHALLAN_GENERATED|SIGNED|PICKUP_BOOKED|DISPATCHED|DELIVERED|INSTALLED|IN_USE|DUE_SOON|OVERDUE|RELEASED|RETURN_LEG_RAISED|RETURN_REQUESTED|RETURN_IN_TRANSIT|GRN_RECORDED|ONWARD_LEG_RAISED|CANCELLED)\b/g
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      const found = new Set(source.match(STATUSES) ?? [])
      if (found.size > 2) offenders.push(`${shortName(file)}: ${[...found].join(', ')}`)
    }
    expect(offenders).toEqual([])
  })

  /**
   * At the moment somebody is deciding, "OK" is the one word that does not say
   * what they are agreeing to.
   */
  it('never asks OK or Cancel', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const line of source.split('\n')) {
        if (/\b(label|yes|no|action|back):\s*'(OK|Okay|Cancel|Yes|No|Confirm)'/.test(line)) {
          offenders.push(`${shortName(file)}: ${line.trim()}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  /**
   * A reason hidden in a tooltip is a reason nobody on a phone can read. The
   * places a title is legitimate are a shortened chip and an icon's name.
   */
  it('does not hide a blocking reason in a tooltip', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      if (/title=\{[^}]*blockedReason/.test(source)) offenders.push(shortName(file))
    }
    expect(offenders).toEqual([])
  })

  it('never sets HTML from a string', () => {
    // Comments stripped first: a file may say in prose that it never does this.
    const offenders = FILES.filter((file) =>
      withoutComments(readFileSync(file, 'utf8')).includes('dangerouslySetInnerHTML'),
    )
    expect(offenders.map(shortName)).toEqual([])
  })

  /**
   * A Row lays six slots on a grid -- lead, the title block, the figure, the
   * chips, the progress bar and the chevron -- so a `cols` with any other
   * count silently misassigns every slot after the short one and wraps the
   * chevron onto a second line. Two screens shipped with five.
   */
  it('gives a row exactly as many columns as it has slots', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const found of source.match(/cols=["'][^"']+["']/g) ?? []) {
        const value = found.slice(6, -1)
        // minmax(0, 1fr) holds one comma; count top-level entries, not commas.
        const entries = value.replace(/\([^)]*\)/g, '()').trim().split(/\s+/).length
        if (entries !== 6) offenders.push(`${shortName(file)}: ${entries} of 6 in "${value}"`)
      }
    }
    expect(offenders).toEqual([])
  })

  /**
   * A client path with a dot in it is served as a file, not as the app, so it
   * 404s on reload. Links that leave the app are exactly the exceptions.
   */
  it('has no dotted client path', () => {
    const LEAVES = /^(\/api\/|\/\.auth\/|\/health|\/approve|https?:)/
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const found of source.match(/href=["'][^"'{]*["']/g) ?? []) {
        const value = found.slice(6, -1)
        if (value.includes('.') && !LEAVES.test(value)) offenders.push(`${shortName(file)}: ${value}`)
      }
    }
    expect(offenders).toEqual([])
  })

  /**
   * The pin belongs to one component.
   *
   * "Wherever we are mentioning Location it should precede with a location pin
   * icon." The rule only pays if the pin means exactly that — and three
   * screens were putting one on a *status* chip ("Free to move · Hyderabad"),
   * which teaches the eye that a pin means nothing in particular. `Where` in
   * `ui/Cues.tsx` draws it; `Token` and `Cues` map the place vocabulary onto
   * glyphs and are the only two allowed to name it.
   */
  it('lets only the place cue draw a pin', () => {
    const OWNERS = ['ui/Cues.tsx', 'ui/Token.tsx']
    const offenders: string[] = []
    for (const file of FILES) {
      const name = shortName(file)
      if (OWNERS.includes(name)) continue
      const source = withoutComments(readFileSync(file, 'utf8'))
      if (/['"]pin['"]/.test(source)) offenders.push(name)
    }
    expect(offenders).toEqual([])
  })

  /**
   * And a state is never a bare coloured word.
   *
   * `Status` always draws a glyph beside the word, because colour alone is not
   * a cue for everyone who has to read these queues. This catches the shortcut
   * back: a `Tag` in one of the five tones with no glyph, which looks like a
   * state and says nothing to anybody who cannot see the fill.
   */
  it('never colours a word without a glyph beside it', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      const source = withoutComments(readFileSync(file, 'utf8'))
      for (const found of source.match(/<Tag tone=\{?["']?(red|yellow|blue)["']?\}?[^>]*>/g) ?? []) {
        if (!found.includes('icon')) offenders.push(`${shortName(file)}: ${found.trim()}`)
      }
    }
    expect(offenders).toEqual([])
  })
})
