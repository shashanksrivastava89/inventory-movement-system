import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { unitLabel, unitNumberWord } from './unit-label'

/** The API's copy, which names units in every paper and every mail. */
const api = readFileSync(join(process.cwd(), '..', 'Dims.Api', 'src', 'domain', 'unit-label.ts'), 'utf8')
const mine = readFileSync(join(process.cwd(), 'src', 'domain', 'unit-label.ts'), 'utf8')

/** A function's body as written, so the two copies are compared line for line. */
function body(source: string, name: string): string {
  const start = source.indexOf(`export function ${name}(`)
  if (start < 0) return `no ${name}`
  const open = source.indexOf('{', source.indexOf(')', start))
  return source.slice(open, source.indexOf('\n}\n', open) + 2).replace(/\r/g, '')
}

describe('what a unit is called', () => {
  it('is its serial, else the asset number, else DIMS’s own number', () => {
    expect(unitLabel({ serialNumber: '728BR77990', assetNumber: '169000199', unitNumber: 4 })).toBe('728BR77990')
    expect(unitLabel({ serialNumber: null, assetNumber: '169000199', unitNumber: 4 })).toBe('169000199')
    expect(unitLabel({ serialNumber: null, assetNumber: null, unitNumber: 4 })).toBe('DIMS-00004')
    expect(unitNumberWord(123456)).toBe('DIMS-123456')
  })

  it('says it the same way the API does', () => {
    for (const name of ['unitNumberWord', 'unitLabel']) {
      expect(`${name} ${body(mine, name)}`).toBe(`${name} ${body(api, name)}`)
    }
  })
})
