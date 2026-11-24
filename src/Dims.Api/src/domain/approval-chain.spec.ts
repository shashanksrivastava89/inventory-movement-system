/**
 * The approval chain, over the business's own matrix.
 *
 * Asserted against the committed workbook rather than a hand-made fixture,
 * because the interesting rows are the ones nobody would think to invent:
 * Balendra Gillies's two regions, the twenty-three people who review their own
 * requests, the five Marketing rows with no extension approver.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { readSheetRows } from '../imports/workbook'
import {
  contentHash,
  extensionApproversOf,
  resolveChain,
  type ChainPerson,
  type RouteRow,
} from './approval-chain'
import { readMatrixRow, type MatrixRow } from './approval-matrix-sheet'
import { nameFromAddress } from './names'

const V2 = join(__dirname, '..', '..', '..', '..', 'master-data', 'approval-matrix', 'Approval_Matrix_v2_2026-09-22.xlsx')

let rows: MatrixRow[] = []
/** Addresses stand in for ids: the chain only compares them. */
let people = new Map<string, ChainPerson>()

const person = (address: string): ChainPerson => people.get(address) ?? { id: address, name: address, isActive: true }

function routesOf(requester: string): RouteRow[] {
  return rows
    .filter((row) => row.requester === requester)
    .map((row) => ({
      id: `${row.serial}`,
      reviewerUserId: row.reviewer,
      deskUserId: row.desk,
      managerUserId: row.manager,
      extensionUserId: row.extension,
    }))
}

function chainFor(requester: string, raiser = requester, raiserIsDesk = false) {
  return resolveChain({
    requester: person(requester),
    raiser: { ...person(raiser), isDesk: raiserIsDesk },
    routes: routesOf(requester),
    people,
  })
}

beforeAll(async () => {
  const sheet = await readSheetRows(V2)
  if (!sheet) throw new Error('The v2 matrix has no sheet')
  rows = sheet.rows.map((row) => {
    const read = readMatrixRow(row)
    if ('reject' in read) throw new Error(read.reject)
    return read
  })
  const everyone = new Set(rows.flatMap((r) => [r.requester, r.reviewer, r.desk, r.manager, r.extension]))
  people = new Map(
    [...everyone]
      .filter((address): address is string => Boolean(address))
      .map((address) => [address, { id: address, name: nameFromAddress(address), isActive: true }]),
  )
})

const JORJA = 'jorja_dornan@example.com'
const BALENDRA = 'balendra_gillies@example.com'

describe('the v2 matrix', () => {
  it('has the sixty-one rows and sixty requesters the business sent', () => {
    expect(rows).toHaveLength(61)
    expect(new Set(rows.map((r) => r.requester)).size).toBe(60)
  })

  it('resolves a chain for every requester on it', () => {
    const refused = [...new Set(rows.map((r) => r.requester))]
      .map((requester) => ({ requester, outcome: chainFor(requester) }))
      .filter((one) => one.outcome.kind !== 'chain')
      .map((one) => one.requester)
    expect(refused).toEqual([])
  })

  it('always ends with the manager, and never skips them', () => {
    for (const requester of new Set(rows.map((r) => r.requester))) {
      const outcome = chainFor(requester, JORJA, true)
      if (outcome.kind !== 'chain') throw new Error(requester)
      const approve = outcome.steps[2]
      expect(approve?.level).toBe('APPROVE')
      expect(approve?.skip).toBeNull()
      expect(approve?.skipIfUnchanged).toBeNull()
      expect(approve?.candidateUserIds.length).toBeGreaterThan(0)
    }
  })
})

describe('the review', () => {
  it('is skipped for the twenty-three people who review their own requests, raising for themselves', () => {
    const selfReviewing = rows.filter((r) => r.reviewer === r.requester).map((r) => r.requester)
    expect(selfReviewing).toHaveLength(23)
    for (const requester of selfReviewing) {
      const outcome = chainFor(requester)
      if (outcome.kind !== 'chain') throw new Error(requester)
      expect(outcome.steps[0]?.skip?.code).toBe('RAISED_BY_REVIEWER')
      expect(outcome.steps[0]?.skip?.words).toContain('their own reviewer')
    }
  })

  it('is not skipped when the desk raises it on their behalf — it is their name on it', () => {
    const outcome = chainFor('bijoy_p@example.com', JORJA, true)
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[0]?.skip).toBeNull()
    expect(outcome.steps[0]?.candidateUserIds).toEqual(['bijoy_p@example.com'])
  })

  it('goes to a sales rep’s FAS colleague', () => {
    const outcome = chainFor('jairaj_ware@example.com')
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[0]?.candidateUserIds).toEqual(['beauden_ganga_kerlin@example.com'])
    expect(outcome.steps[0]?.skip).toBeNull()
  })

  it('is skipped when the reviewer raises it for somebody they review', () => {
    const outcome = chainFor('jairaj_ware@example.com', 'beauden_ganga_kerlin@example.com')
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[0]?.skip?.code).toBe('RAISED_BY_REVIEWER')
    expect(outcome.steps[0]?.skip?.words).toContain("Jairaj Ware's reviewer")
  })
})

describe('Balendra Gillies, on two rows', () => {
  it('has both regions’ reviewers, and either may act', () => {
    const outcome = chainFor(BALENDRA)
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect([...(outcome.steps[0]?.candidateUserIds ?? [])].sort()).toEqual([
      'beauden_ganga_kerlin@example.com',
      'leigh_carlson@example.com',
    ])
    // One row did not decide it, so the step names none.
    expect(outcome.steps[0]?.routeId).toBeNull()
  })

  it('keeps the other reviewer when one of them raises it', () => {
    const outcome = chainFor(BALENDRA, 'beauden_ganga_kerlin@example.com')
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[0]?.candidateUserIds).toEqual(['leigh_carlson@example.com'])
    expect(outcome.steps[0]?.skip).toBeNull()
  })

  it('has one manager, however many rows', () => {
    const outcome = chainFor(BALENDRA)
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[2]?.candidateUserIds).toEqual(['feargal_butala@example.com'])
  })
})

describe('the desk', () => {
  it('is a role, not a list — and the matrix only says who is told', () => {
    const outcome = chainFor('jairaj_ware@example.com')
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[1]?.level).toBe('DESK')
    expect(outcome.steps[1]?.candidateUserIds).toEqual([])
    expect(outcome.steps[1]?.notifyUserIds).toEqual([JORJA])
  })

  it('carries a skip for Jorja’s own raise, taken only if nothing changes before it', () => {
    const outcome = chainFor('jairaj_ware@example.com', JORJA, true)
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[1]?.skip).toBeNull()
    expect(outcome.steps[1]?.skipIfUnchanged?.code).toBe('RAISED_BY_DESK')
  })

  it('carries no skip for anybody else’s raise', () => {
    const outcome = chainFor('jairaj_ware@example.com')
    if (outcome.kind !== 'chain') throw new Error('refused')
    expect(outcome.steps[1]?.skipIfUnchanged).toBeNull()
  })
})

describe('refusing rather than inventing', () => {
  it('names a requester who is not on the matrix, and who can fix it', () => {
    const outcome = resolveChain({
      requester: { id: 'arjun', name: 'Arjun Pike', isActive: true },
      raiser: { id: 'arjun', name: 'Arjun Pike', isActive: true, isDesk: false },
      routes: [],
      people,
    })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'NOT_ON_MATRIX' })
    if (outcome.kind === 'refused') {
      expect(outcome.message).toContain('Arjun Pike is not on the approval matrix')
      expect(outcome.message).toContain('User Management')
    }
  })

  it('refuses a row with nobody to cross-check it', () => {
    const outcome = resolveChain({
      requester: { id: 'r', name: 'Jairaj Ware', isActive: true },
      raiser: { id: 'r', name: 'Jairaj Ware', isActive: true, isDesk: false },
      routes: [{ id: '1', reviewerUserId: null, deskUserId: null, managerUserId: 'm', extensionUserId: null }],
      people: new Map([['m', { id: 'm', name: 'Feargal Butala', isActive: true }]]),
    })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'MATRIX_INCOMPLETE' })
    if (outcome.kind === 'refused') expect(outcome.message).toContain('no FAS reviewer')
  })

  it('refuses a manager who no longer has access, by name', () => {
    const outcome = resolveChain({
      requester: { id: 'r', name: 'Jairaj Ware', isActive: true },
      raiser: { id: 'r', name: 'Jairaj Ware', isActive: true, isDesk: false },
      routes: [{ id: '1', reviewerUserId: 'v', deskUserId: null, managerUserId: 'm', extensionUserId: null }],
      people: new Map([
        ['v', { id: 'v', name: 'Beauden Ganga Kerlin', isActive: true }],
        ['m', { id: 'm', name: 'Feargal Butala', isActive: false }],
      ]),
    })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'MATRIX_INCOMPLETE' })
    if (outcome.kind === 'refused') expect(outcome.message).toContain('Feargal Butala, no longer has access')
  })
})

describe('who decides an extension', () => {
  it('is Manus Ware for the fifty-six rows that name him', () => {
    const named = rows.filter((r) => r.extension !== null)
    expect(named).toHaveLength(56)
    for (const row of named) {
      const outcome = extensionApproversOf({ requester: person(row.requester), routes: routesOf(row.requester), people })
      expect(outcome).toMatchObject({ kind: 'people', userIds: ['manus_ware@example.com'], fellBackToManager: false })
    }
  })

  it('is the manager — Chavvi Hare — for the five Marketing rows that leave it blank', () => {
    const marketing = rows.filter((r) => r.team === 'Mkt')
    expect(marketing).toHaveLength(5)
    for (const row of marketing) {
      const outcome = extensionApproversOf({ requester: person(row.requester), routes: routesOf(row.requester), people })
      expect(outcome).toMatchObject({ kind: 'people', userIds: ['chavvi_hare@example.com'], fellBackToManager: true })
    }
  })
})

describe('whether anything changed before the desk', () => {
  const base = {
    fields: { purpose: 'A', demoDate: '2026-10-01', shipToAddressId: 'x' },
    lines: [{ productId: 'p1', quantity: 1, preferredAssetId: 'a1' }],
    paperHashes: ['h1', 'h2'],
  }

  it('is the same fingerprint for the same request, however it is ordered', () => {
    expect(
      contentHash({
        fields: { shipToAddressId: 'x', demoDate: '2026-10-01', purpose: 'A' },
        lines: [...base.lines],
        paperHashes: ['h2', 'h1'],
      }),
    ).toBe(contentHash(base))
  })

  it('changes when a field does', () => {
    expect(contentHash({ ...base, fields: { ...base.fields, demoDate: '2026-10-02' } })).not.toBe(contentHash(base))
  })

  it('changes when a paper is swapped, even for one of the same name', () => {
    expect(contentHash({ ...base, paperHashes: ['h1', 'h3'] })).not.toBe(contentHash(base))
  })

  it('changes when a line does', () => {
    expect(contentHash({ ...base, lines: [{ productId: 'p1', quantity: 1, preferredAssetId: 'a2' }] })).not.toBe(
      contentHash(base),
    )
  })
})
