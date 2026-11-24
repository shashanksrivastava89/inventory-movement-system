/**
 * The three master-data defects, and the rows they were found on.
 *
 * Every example here is a real value out of the development database, because
 * a cleaner tested on invented input is a cleaner that meets the real extract
 * for the first time in production.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KNOWN_BAD, cleanText, looksLikeState, repairMojibake, splitCityLocality, unescapeCsvQuotes } from './text-clean'

describe('quotes the CSV escaped and nobody unescaped', () => {
  /** Catalogue 5903755, as stored today. */
  it('gives an inch mark back its meaning', () => {
    expect(cleanText('"PEEK TUBING GREEN 0.03""ID"')).toBe('PEEK TUBING GREEN 0.03"ID')
  })

  it('and the orange one', () => {
    expect(cleanText('"PEEK TUBING ORANGE 0.02""ID"')).toBe('PEEK TUBING ORANGE 0.02"ID')
  })

  it('leaves an ordinary description alone', () => {
    expect(cleanText('ELECTROPHORESIS KIT N363')).toBe('ELECTROPHORESIS KIT N363')
  })

  /**
   * A value that merely contains a quote is not escaped, and unwrapping it
   * would invent a change.
   */
  it('does not unwrap something that only starts with a quote', () => {
    expect(unescapeCsvQuotes('"UNTERMINATED')).toBe('"UNTERMINATED')
  })

  it('does not touch a single quote in the middle', () => {
    expect(cleanText('3" TUBING')).toBe('3" TUBING')
  })
})

describe('symbols that arrived mangled', () => {
  /** Catalogue 88562256, as stored today. */
  it('gives CELLSEQ back its trademark', () => {
    expect(cleanText('CELLSEQÂ¿¢ SINGLE-CELL ISOLATOR')).toBe('CELLSEQ™ SINGLE-CELL ISOLATOR')
  })

  it('handles the other shape the same mangling takes', () => {
    expect(repairMojibake('MULTI-PLEXâ¢ 200')).toBe('MULTI-PLEX™ 200')
  })

  it('leaves a symbol that arrived intact', () => {
    expect(cleanText('EVOLIS CD SW+APF+IFU°')).toBe('EVOLIS CD SW+APF+IFU°')
  })

  /**
   * An explicit list rather than a general re-decode: the clever version works
   * on a string mangled exactly once and silently destroys one that was not.
   */
  it('leaves an unrecognised high character alone rather than guessing', () => {
    expect(cleanText('CAFÉ BUFFER')).toBe('CAFÉ BUFFER')
  })

  it('collapses the whitespace a spreadsheet leaves behind', () => {
    expect(cleanText('  EVOLIS   CD  SW ')).toBe('EVOLIS CD SW')
  })
})

describe('a city column holding more than a city', () => {
  /**
   * The one that matters: the nearness ranking compares this string against a
   * unit's city, so "Parel, Mumbai" can never match Mumbai stock — a silent
   * wrong answer on the one question the catalogue exists to answer.
   */
  it('finds Mumbai inside "Parel, Mumbai"', () => {
    expect(splitCityLocality('Parel, Mumbai')).toEqual({ city: 'Mumbai', locality: 'Parel', state: null })
  })

  it('finds Hyderabad inside "Gandiprt,Hyderabad"', () => {
    expect(splitCityLocality('Gandiprt,Hyderabad')).toEqual({ city: 'Hyderabad', locality: 'Gandiprt', state: null })
  })

  it('finds Calcutta inside "JADAVPUR, CALCUTTA"', () => {
    expect(splitCityLocality('JADAVPUR, CALCUTTA')).toEqual({ city: 'CALCUTTA', locality: 'JADAVPUR', state: null })
  })

  /** A trailing state is not a city, however much it looks like the last part. */
  it('does not mistake Tamil Nadu for a city', () => {
    expect(splitCityLocality('CHENNAI, TAMIL NADU')).toEqual({
      city: 'CHENNAI',
      locality: null,
      state: 'TAMIL NADU',
    })
  })

  it('knows the short forms the extract uses', () => {
    expect(splitCityLocality('Varanasi,UP')).toEqual({ city: 'Varanasi', locality: null, state: 'UTTAR PRADESH' })
  })

  it('drops a trailing INDIA without calling it a state', () => {
    expect(splitCityLocality('Pune, INDIA')).toEqual({ city: 'Pune', locality: null, state: null })
  })

  it('keeps the locality when there is a locality and a state', () => {
    expect(splitCityLocality('Turkapally, Sameerpet, TELANGANA')).toEqual({
      city: 'Sameerpet',
      locality: 'Turkapally',
      state: 'TELANGANA',
    })
  })

  it('leaves a plain city alone', () => {
    expect(splitCityLocality('Mumbai')).toEqual({ city: 'Mumbai', locality: null, state: null })
  })

  it('has nothing to say about nothing', () => {
    expect(splitCityLocality(null)).toEqual({ city: '', locality: null, state: null })
    expect(splitCityLocality('  ,  ')).toEqual({ city: '', locality: null, state: null })
  })

  it('recognises a state by either of its names', () => {
    expect(looksLikeState('Tamil Nadu')).toBe(true)
    expect(looksLikeState('tn')).toBe(true)
    expect(looksLikeState('INDIA')).toBe(true)
    expect(looksLikeState('Parel')).toBe(false)
    expect(looksLikeState('Mumbai')).toBe(false)
  })
})

describe('a state glued to the end of a city, with no comma', () => {
  /**
   * 545 rows of the customer master. Same defect as the comma, wearing no
   * punctuation, and with the same consequence: the ranking compares the whole
   * string to a unit's city and never matches.
   */
  it('finds Guwahati inside "GUWAHATI ASSAM"', () => {
    expect(splitCityLocality('GUWAHATI ASSAM')).toEqual({ city: 'GUWAHATI', locality: null, state: 'ASSAM' })
  })

  it('finds Ludhiana inside "Ludhiana Punjab"', () => {
    expect(splitCityLocality('Ludhiana Punjab')).toEqual({ city: 'Ludhiana', locality: null, state: 'PUNJAB' })
  })

  /**
   * "NEW DELHI" ends in a state name and is a city. Stripping the state off it
   * leaves "NEW", which is the kind of repair that is worse than the defect.
   */
  it('leaves New Delhi alone', () => {
    expect(splitCityLocality('NEW DELHI')).toEqual({ city: 'NEW DELHI', locality: null, state: null })
    expect(splitCityLocality('Delhi')).toEqual({ city: 'Delhi', locality: null, state: null })
    expect(splitCityLocality('Goa')).toEqual({ city: 'Goa', locality: null, state: null })
  })

  /** Where the tail is a place that is also a state, the tail is the city. */
  it('reads "VASANT KUNJ New Delhi" as a place in New Delhi', () => {
    expect(splitCityLocality('VASANT KUNJ New Delhi')).toEqual({
      city: 'New Delhi',
      locality: 'VASANT KUNJ',
      state: null,
    })
  })

  it('handles a comma and a glued state in the same value', () => {
    expect(splitCityLocality('PAREL, MUMBAI MAHARASHTRA')).toEqual({
      city: 'MUMBAI',
      locality: 'PAREL',
      state: 'MAHARASHTRA',
    })
  })

  it('does not strip a state name that is the whole value', () => {
    expect(splitCityLocality('KERALA')).toEqual({ city: 'KERALA', locality: null, state: null })
  })

  it('does not see a state inside a word', () => {
    expect(splitCityLocality('GOALPARA')).toEqual({ city: 'GOALPARA', locality: null, state: null })
  })

  /**
   * A bare state name at the end of a longer value is a state.
   *
   * Eight rows of the master read this way, and reading the tail as the city
   * put the Institute of Home Economics in the city of *Delhi* with New Delhi
   * as its locality, and four Goan customers in the city of *Goa*. It was
   * caught by the round trip: the template wrote the pair back and the parser
   * did not return what it had been given, and a parse that disagrees with
   * its own inverse is wrong somewhere.
   */
  it('reads "New Delhi Delhi" as New Delhi, in Delhi', () => {
    expect(splitCityLocality('New Delhi Delhi')).toEqual({ city: 'New Delhi', locality: null, state: 'DELHI' })
  })

  it('reads "VASCO-DA-GAMA  GOA" as Vasco-da-Gama, in Goa', () => {
    expect(splitCityLocality('VASCO-DA-GAMA  GOA')).toEqual({
      city: 'VASCO-DA-GAMA',
      locality: null,
      state: 'GOA',
    })
  })

  /** New Chandigarh is a town, the way New Delhi is a city. */
  it('leaves New Chandigarh alone', () => {
    expect(splitCityLocality('New Chandigarh')).toEqual({ city: 'New Chandigarh', locality: null, state: null })
  })

  /**
   * And what the parse returns, put back together and read again, is the same
   * thing. Every row above goes round this way in `import.perf.spec.ts`; these
   * are the four that used not to.
   */
  it('returns the same answer when its own answer is fed back in', () => {
    for (const said of ['New Delhi Delhi', 'VASCO-DA-GAMA  GOA', 'New Chandigarh', 'VASANT KUNJ New Delhi']) {
      const once = splitCityLocality(said)
      const written = [once.locality, once.city].filter(Boolean).join(', ')
      const twice = splitCityLocality(written)
      expect({ city: twice.city, locality: twice.locality }).toEqual({ city: once.city, locality: once.locality })
    }
  })
})

describe('the mangling table itself', () => {
  /**
   * One of these sequences carries U+0084, a control character that is
   * invisible in an editor. A regex with an invisible character in it passed
   * vacuously for a whole commit earlier in this pass; a lookup table with one
   * would do the same, silently, for ever.
   */
  it('is written as escapes, so nothing in it is invisible', () => {
    const source = readFileSync(join(__dirname, 'text-clean.ts'), 'utf8')
    const table = source.slice(source.indexOf('KNOWN_BAD'), source.indexOf('export function repairMojibake'))
    const invisible = [...table].filter((one) => {
      const code = one.charCodeAt(0)
      return code > 126 || (code < 32 && one !== '\n' && one !== '\r' && one !== '\t')
    })
    expect(invisible).toEqual([])
  })

  it('maps each mangling to exactly one repair', () => {
    const froms = KNOWN_BAD.map(([from]) => from)
    expect(new Set(froms).size).toBe(froms.length)
    for (const [from, to] of KNOWN_BAD) expect(`${from} -> ${to}`).not.toContain('undefined')
  })
})
