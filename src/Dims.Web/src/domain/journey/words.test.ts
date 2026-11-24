/**
 * One word per act — and a refusal that always offers a way out.
 *
 * The rule `remedy.ts` exists to keep is that no error is shown without the
 * button that answers it. It was quietly broken for three acts: the API's
 * transition table could name a step that the SPA's verb table had never
 * heard of, and `remedyFor` returns null rather than guess, so the reader got
 * the sentence and no button.
 *
 * Nothing in either package could see that, because the two tables are in
 * different packages. This test reads the API's own list and holds the SPA's
 * against it.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACTION_WORDS, chaseVerb, remedyVerbFor, STAY_WHY, verbFor } from './words'

/**
 * The steps the API is willing to name inside a refusal, read from its source
 * rather than copied. A copy would go stale the same way the verb table did.
 */
function stepsTheApiCanName(): string[] {
  const path = join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'leg-state-machine.ts')
  const source = readFileSync(path, 'utf8')
  const block = source.slice(source.indexOf('const STEP_WORDS'))
  const body = block.slice(block.indexOf('{'), block.indexOf('\n}'))
  return [...body.matchAll(/^\s{2}([A-Z_]+):/gm)].map((found) => found[1] as string)
}

describe('every act a refusal can name has a button', () => {
  const steps = stepsTheApiCanName()

  it('read the API list at all', () => {
    expect(steps.length).toBeGreaterThan(10)
    expect(steps).toContain('GENERATE_RETURN_CHALLAN')
  })

  for (const trigger of steps) {
    it(`offers a way out of a refusal on ${trigger}`, () => {
      expect(remedyVerbFor(trigger)).not.toBeNull()
    })
  }
})

describe('the two places an act is named', () => {
  /**
   * A button under a heading has its context; a button inside a red sentence
   * has to read as an instruction. Where the two differ it is on purpose, and
   * this is the list of the ones that do.
   */
  it('differ for exactly the acts where the difference was a decision', () => {
    const differ = Object.entries(ACTION_WORDS)
      .filter(([, words]) => words.remedy && words.remedy !== words.verb)
      .map(([trigger]) => trigger)
      .sort()
    expect(differ).toEqual([
      'APPROVE',
      'AUTO_APPROVE',
      'PASS_REVIEW',
      'RELEASE_FOR_MOVE',
      'ROUTE_FOR_APPROVAL',
      'VALIDATE_AND_RESERVE',
    ])
  })

  it('keeps the server label for an act it has never heard of', () => {
    expect(verbFor({ trigger: 'SOMETHING_NEW', label: 'Do the new thing' })).toBe('Do the new thing')
  })

  it('offers no button rather than a guess for an act it has never heard of', () => {
    expect(remedyVerbFor('SOMETHING_NEW')).toBeNull()
    expect(remedyVerbFor(null)).toBeNull()
  })

  it('says what happens, never what happens next', () => {
    for (const [trigger, words] of Object.entries(ACTION_WORDS)) {
      const said = `${words.verb} ${words.remedy ?? ''}`.toLowerCase()
      expect(`${trigger}: ${said.includes(' next')}`).toBe(`${trigger}: false`)
    }
  })

  it('fits on a button', () => {
    for (const [trigger, words] of Object.entries(ACTION_WORDS)) {
      const longest = Math.max(words.verb.length, words.remedy?.length ?? 0)
      expect(`${trigger}: ${longest <= 34}`).toBe(`${trigger}: true`)
    }
  })
})

describe('a stay action justifies itself', () => {
  it('explains every one that is asked of somebody who did not ask for it', () => {
    expect(Object.keys(STAY_WHY).sort()).toEqual([
      'ADD_CASE_NUMBER',
      'LOG_DEINSTALL_CALL',
      'LOG_SERVICE_CALL',
      'RECORD_DEINSTALLATION',
    ])
  })

  it('has a button for every line it explains', () => {
    for (const trigger of Object.keys(STAY_WHY)) {
      expect(ACTION_WORDS[trigger]?.verb).toBeTruthy()
    }
  })

  it('stays inside a line', () => {
    for (const [trigger, why] of Object.entries(STAY_WHY)) {
      expect(`${trigger}: ${why.length <= 90}`).toBe(`${trigger}: true`)
    }
  })
})

describe('chasing', () => {
  it('names the thing being chased', () => {
    expect(chaseVerb('RETURN_PICKUP')).toBe('Chase the pickup')
    expect(chaseVerb('STATUTORY_LIMIT')).toBe('Warn about the 180 days')
  })

  it('falls back to a reminder rather than to a kind nobody recognises', () => {
    expect(chaseVerb('SOMETHING_NEW')).toBe('Send a reminder')
  })
})
