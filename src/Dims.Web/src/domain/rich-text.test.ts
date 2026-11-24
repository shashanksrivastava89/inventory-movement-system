import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BARE_URL, MARKDOWN_LINK, parseBody } from './rich-text'

/** The API's copy, which is the authority on what a sent body links. */
const api = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'rich-text.ts'), 'utf8')

describe('links in a body', () => {
  it('reads the notation and bare addresses, in order', () => {
    expect(parseBody('See [the docket](https://dims.example/d) or https://dims.example/x.')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'the docket', url: 'https://dims.example/d' },
      { kind: 'text', text: ' or ' },
      { kind: 'link', text: 'https://dims.example/x', url: 'https://dims.example/x' },
      { kind: 'text', text: '.' },
    ])
  })

  it('links nothing that is not http or https', () => {
    expect(parseBody('[x](javascript:alert(1))').every((run) => run.kind === 'text')).toBe(true)
  })

  it('agrees with the API about what a link is', () => {
    const source = (name: string) => new RegExp(`const ${name} = (/.*/g)`).exec(api)?.[1]
    expect(source('MARKDOWN_LINK')).toBe(String(MARKDOWN_LINK))
    expect(source('BARE_URL')).toBe(String(BARE_URL))
  })
})
