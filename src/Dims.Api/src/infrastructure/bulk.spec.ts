import { describe, expect, it } from 'vitest'
import { castTo } from './bulk'

describe('what the bulk writer will cast to', () => {
  it('takes a built-in type and one of the schema’s enums, quoted', () => {
    expect(castTo('numeric').sql).toBe('::numeric')
    expect(castTo('"AssetCategory"').sql).toBe('::"AssetCategory"')
    expect(castTo('"Division"').sql).toBe('::"Division"')
    expect(castTo(undefined).sql).toBe('')
  })

  it('refuses anything else, because a type is pasted into SQL', () => {
    expect(() => castTo('numeric; drop table x')).toThrow(/Not usable/)
    expect(() => castTo('"asset category"')).toThrow(/Not usable/)
    expect(() => castTo('"AssetCategory"; --')).toThrow(/Not usable/)
  })
})
