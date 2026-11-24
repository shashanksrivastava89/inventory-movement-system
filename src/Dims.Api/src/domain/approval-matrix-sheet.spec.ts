/**
 * The approval matrix file, read and written by one definition.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readSheetRows } from '../imports/workbook'
import {
  APPROVAL_MATRIX_HEADERS,
  matrixRowKey,
  missingMatrixHeaders,
  peopleOfMatrix,
  readMatrixRow,
  writeMatrixRow,
  type MatrixRow,
} from './approval-matrix-sheet'
import { nameFromAddress } from './names'

const V2 = join(__dirname, '..', '..', '..', '..', 'master-data', 'approval-matrix', 'Approval_Matrix_v2_2026-09-22.xlsx')

let headers: readonly string[] = []
let raw: readonly Record<string, string>[] = []
let rows: MatrixRow[] = []

beforeAll(async () => {
  const sheet = await readSheetRows(V2)
  if (!sheet) throw new Error('The v2 matrix has no sheet')
  headers = sheet.headers
  raw = sheet.rows
  rows = raw.map((row) => {
    const read = readMatrixRow(row)
    if ('reject' in read) throw new Error(read.reject)
    return read
  })
})

describe('reading the business’s file', () => {
  it('finds every header, trailing spaces and all', () => {
    expect(missingMatrixHeaders(headers)).toEqual([])
    expect(headers).toHaveLength(APPROVAL_MATRIX_HEADERS.length)
  })

  it('reads every row, folding the addresses the sheet writes in capitals', () => {
    expect(rows).toHaveLength(61)
    const zoe = rows.find((r) => r.requester.startsWith('zoe'))
    expect(zoe?.requester).toBe('zoe_cullinane@example.com')
    expect(rows.find((r) => r.team === 'Mkt')?.manager).toBe('chavvi_hare@example.com')
  })

  it('trims the desk address the sheet carries a space after', () => {
    expect(new Set(rows.map((r) => r.desk))).toEqual(new Set(['jorja_dornan@example.com']))
  })

  it('reads a blank extension column as nobody, not as an address', () => {
    expect(rows.filter((r) => r.extension === null).map((r) => r.team)).toEqual(['Mkt', 'Mkt', 'Mkt', 'Mkt', 'Mkt'])
  })

  it('keeps Balendra Gillies’s two rows apart by where they are', () => {
    const keys = rows.filter((r) => r.requester === 'balendra_gillies@example.com').map(matrixRowKey)
    expect(new Set(keys).size).toBe(2)
    expect(new Set(rows.map(matrixRowKey)).size).toBe(61)
  })
})

describe('refusing a row', () => {
  const good = {
    'Sr. No': '1',
    Group: 'LSG',
    'Sub Group': 'Sales',
    Region: 'South',
    '➊ Sales Reps or Requester': 'jairaj_ware@example.com',
    'FAS Cross check': 'beauden_ganga_kerlin@example.com',
    'Sales Admin': 'jorja_dornan@example.com',
    '➋ Sales Manager': 'feargal_butala@example.com',
    'If Extension Needed _ beyond TAT of Individual Category': '',
  }

  it('reads a header typed without its symbols', () => {
    const { ['➊ Sales Reps or Requester']: requester, ...rest } = good
    const read = readMatrixRow({ ...rest, 'Sales Reps or Requester': requester })
    expect('reject' in read).toBe(false)
  })

  it('says a row has no requester', () => {
    expect(readMatrixRow({ ...good, '➊ Sales Reps or Requester': '' })).toEqual({ reject: 'No requester on this row.' })
  })

  it('says a row has no manager, naming who it was for', () => {
    expect(readMatrixRow({ ...good, '➋ Sales Manager': '' })).toEqual({
      reject: 'No Sales Manager for jairaj_ware@example.com. Every row needs one.',
    })
  })

  it('says a group is not one DIMS knows', () => {
    const read = readMatrixRow({ ...good, Group: 'Service' })
    expect(read).toEqual({ reject: '"Service" is not a group DIMS knows. It is LSG or CDG.' })
  })

  it('says a cell under a person’s column is not an address', () => {
    const read = readMatrixRow({ ...good, 'FAS Cross check': 'Beauden' })
    expect(read).toEqual({ reject: '"Beauden" under FAS Cross check is not an email address.' })
  })
})

describe('writing it back', () => {
  it('writes the headers verbatim and the row it read', () => {
    const first = rows[0]
    if (!first) throw new Error('no rows')
    const written = writeMatrixRow(first)
    expect(Object.keys(written)).toEqual([...APPROVAL_MATRIX_HEADERS])
    const again = readMatrixRow(written)
    expect(again).toEqual(first)
  })
})

describe('the people it names', () => {
  it('is sixty-nine, with every reviewer also a requester', () => {
    const everyone = peopleOfMatrix(rows)
    expect(everyone.size).toBe(69)
    const reviewers = [...everyone].filter(([, p]) => p.roles.has('REVIEWER'))
    expect(reviewers).toHaveLength(23)
    expect(reviewers.every(([, p]) => p.roles.has('REQUESTOR'))).toBe(true)
  })

  it('gives the managers and Manus the approver’s role and no requests', () => {
    const everyone = peopleOfMatrix(rows)
    const approvers = [...everyone].filter(([, p]) => p.roles.has('APPROVER'))
    expect(approvers.map(([address]) => address).sort()).toEqual(
      [
        'beauden_vasquez@example.com',
        'manus_ware@example.com',
        'anamika_cournane@example.com',
        'm_stacey_ware@example.com',
        'chavvi_hare@example.com',
        'feargal_butala@example.com',
        'rachael_butala@example.com',
        'reva_sheane@example.com',
      ].sort(),
    )
    expect(approvers.some(([, p]) => p.roles.has('REQUESTOR'))).toBe(false)
  })

  it('takes a requester’s division from their own row', () => {
    const everyone = peopleOfMatrix(rows)
    expect(everyone.get('bijoy_p@example.com')).toMatchObject({ division: 'CDG', team: 'FAS' })
    expect(everyone.get('jorja_dornan@example.com')?.division).toBeNull()
  })
})

describe('names, guessed from the sixty-nine addresses', () => {
  it('writes initials as initials and words as words', () => {
    expect(nameFromAddress('l_stacey_joshi@example.com')).toBe('L Stacey Joshi')
    expect(nameFromAddress('MCKINNEY_Umri@example.com')).toBe('MA Umri')
    expect(nameFromAddress('bijoy_p@example.com')).toBe('Ranjit K')
    expect(nameFromAddress('Zoe_Cullinane@example.com')).toBe('Zoe Cullinane')
    expect(nameFromAddress('m_stacey_ware@example.com')).toBe('M Stacey Kumar')
  })

  it('gives every address in the file a name of at least two words', () => {
    const everyone = [...peopleOfMatrix(rows).keys()]
    const odd = everyone.filter((address) => nameFromAddress(address).split(' ').length < 2)
    expect(odd).toEqual([])
  })
})
