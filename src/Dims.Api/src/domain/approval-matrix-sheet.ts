/**
 * The approval matrix, as one definition.
 *
 * The business keeps it as a workbook —
 * `master-data/approval-matrix/Approval_Matrix_v2_2026-09-22.xlsx` — and the
 * file DIMS takes in and the file it hands back are the same shape, because
 * both are built from the columns below. The headers are the business's own:
 * `➊` and `➋` in front of the two people who matter most, a trailing space on
 * `FAS Cross check `, and an underscore standing in for a dash in the last
 * one. None of that is tidied on the way out; on the way in, matching ignores
 * everything but the letters and digits, so a file that has been through
 * somebody's Excel and back still reads.
 *
 * One row is one requester in one place. Balendra Gillies is two rows, South and
 * East, with a reviewer each; a requester missing from the file is somebody
 * DIMS will not route for.
 *
 * Pure (C-1): rows in, rows out. The importer does the I/O.
 */

import { looksLikeAddress, normaliseAddress } from './names'

/** The sheet's name in the business's file. */
export const APPROVAL_MATRIX_SHEET = 'Approval Matrix'

export interface MatrixColumn {
  /** Verbatim, for writing. */
  readonly header: string
  readonly key: keyof MatrixRow
}

export const APPROVAL_MATRIX_COLUMNS: readonly MatrixColumn[] = [
  { header: 'Sr. No', key: 'serial' },
  { header: 'Group', key: 'division' },
  { header: 'Sub Group', key: 'team' },
  { header: 'Region', key: 'region' },
  { header: '➊ Sales Reps or Requester', key: 'requester' },
  { header: 'FAS Cross check ', key: 'reviewer' },
  { header: 'Sales Admin', key: 'desk' },
  { header: '➋ Sales Manager', key: 'manager' },
  { header: 'If Extension Needed _ beyond TAT of Individual Category', key: 'extension' },
]

export const APPROVAL_MATRIX_HEADERS: readonly string[] = APPROVAL_MATRIX_COLUMNS.map((c) => c.header)

/** A row names who it is for and who approves it, or it is not a row. */
export const APPROVAL_MATRIX_REQUIRED: readonly string[] = ['➊ Sales Reps or Requester', '➋ Sales Manager']

export type Division = 'LSG' | 'CDG'

/** One row, read: addresses folded to lower case, blanks as null. */
export interface MatrixRow {
  readonly serial: number | null
  readonly division: Division
  /** Sales, FAS or Mkt in v2. Free text: the file decides. */
  readonly team: string
  readonly region: string
  readonly requester: string
  /** Blank is allowed in the file and refused at submit: nobody to cross-check. */
  readonly reviewer: string | null
  readonly desk: string | null
  readonly manager: string
  /** Blank on the Marketing rows. Their manager decides an extension. */
  readonly extension: string | null
}

/** Letters and digits only, lower case: how a header is recognised. */
const keyOf = (header: string): string => header.toLowerCase().replace(/[^a-z0-9]/g, '')

function cell(row: Record<string, string>, header: string): string {
  const direct = row[header]
  if (direct !== undefined) return direct.trim()
  const wanted = keyOf(header)
  for (const [key, value] of Object.entries(row)) {
    if (keyOf(key) === wanted) return (value ?? '').trim()
  }
  return ''
}

/** Which of the file's headers are missing, forgiving of how they were typed. */
export function missingMatrixHeaders(headers: readonly string[]): readonly string[] {
  const present = new Set(headers.map(keyOf))
  return APPROVAL_MATRIX_REQUIRED.filter((wanted) => !present.has(keyOf(wanted)))
}

/** The same header as it is spelled in the file DIMS writes. */
export function canonicalHeader(typed: string): string | null {
  const wanted = keyOf(typed)
  return APPROVAL_MATRIX_HEADERS.find((header) => keyOf(header) === wanted) ?? null
}

/**
 * One file row, read. `reject` carries the sentence the exception report
 * shows, written for the person who will fix the file.
 */
export function readMatrixRow(row: Record<string, string>): MatrixRow | { readonly reject: string } {
  const requester = cell(row, '➊ Sales Reps or Requester')
  if (!requester) return { reject: 'No requester on this row.' }
  if (!looksLikeAddress(requester)) return { reject: `"${requester}" is not an email address.` }

  const manager = cell(row, '➋ Sales Manager')
  if (!manager) return { reject: `No Sales Manager for ${requester}. Every row needs one.` }

  const group = cell(row, 'Group').toUpperCase()
  if (group !== 'LSG' && group !== 'CDG') {
    return { reject: `"${cell(row, 'Group')}" is not a group DIMS knows. It is LSG or CDG.` }
  }

  const optional = (header: string): string | null | { readonly reject: string } => {
    const raw = cell(row, header)
    if (!raw) return null
    if (!looksLikeAddress(raw)) return { reject: `"${raw}" under ${header.trim()} is not an email address.` }
    return normaliseAddress(raw)
  }
  const reviewer = optional('FAS Cross check ')
  const desk = optional('Sales Admin')
  const extension = optional('If Extension Needed _ beyond TAT of Individual Category')
  const managerAddress = optional('➋ Sales Manager')
  for (const value of [reviewer, desk, extension, managerAddress]) {
    if (value !== null && typeof value === 'object') return value
  }

  const serial = Number(cell(row, 'Sr. No'))
  return {
    serial: Number.isInteger(serial) && serial > 0 ? serial : null,
    division: group,
    team: cell(row, 'Sub Group'),
    region: cell(row, 'Region'),
    requester: normaliseAddress(requester),
    reviewer: reviewer as string | null,
    desk: desk as string | null,
    manager: managerAddress as string,
    extension: extension as string | null,
  }
}

/** One row as the file writes it. The other half of `readMatrixRow`. */
export function writeMatrixRow(row: MatrixRow): Record<string, string> {
  const out: Record<string, string> = {}
  for (const column of APPROVAL_MATRIX_COLUMNS) {
    const value = row[column.key]
    out[column.header] = value === null || value === undefined ? '' : String(value)
  }
  return out
}

/**
 * Where a row sits in the business's picture: which requester, in which
 * place. The key a new version of the file is matched on — Balendra's two rows
 * differ by region and so stay two.
 */
export function matrixRowKey(row: Pick<MatrixRow, 'requester' | 'division' | 'team' | 'region'>): string {
  return [row.requester, row.division, row.team.toLowerCase(), row.region.toLowerCase()].join('|')
}

/**
 * Every address a set of rows names, with the roles each column gives.
 *
 * The matrix is also the list of who this application is for: a requester
 * raises, a reviewer cross-checks, the desk runs it, a manager or extension
 * approver decides. A person in two columns holds both roles — every FAS
 * reviewer is also a requester.
 */
export function peopleOfMatrix(
  rows: readonly MatrixRow[],
): ReadonlyMap<string, { readonly roles: ReadonlySet<MatrixRole>; readonly division: Division | null; readonly team: string | null; readonly region: string | null }> {
  const found = new Map<string, { roles: Set<MatrixRole>; division: Division | null; team: string | null; region: string | null }>()
  const note = (address: string | null, role: MatrixRole, row?: MatrixRow) => {
    if (!address) return
    const person = found.get(address) ?? { roles: new Set<MatrixRole>(), division: null, team: null, region: null }
    person.roles.add(role)
    // A requester's own row says which division and team they are in; being
    // named as somebody else's reviewer or manager says nothing about it.
    if (row && person.division === null) {
      person.division = row.division
      person.team = row.team || null
      person.region = row.region || null
    }
    found.set(address, person)
  }
  for (const row of rows) {
    note(row.requester, 'REQUESTOR', row)
    note(row.reviewer, 'REVIEWER')
    note(row.desk, 'SALES_ADMIN')
    note(row.manager, 'APPROVER')
    note(row.extension, 'APPROVER')
  }
  return found
}

export type MatrixRole = 'REQUESTOR' | 'REVIEWER' | 'SALES_ADMIN' | 'APPROVER'
