import { describe, expect, it } from 'vitest'
import type { PersonRow } from '../api/client'
import { personEdit, personFormOf, personProblem, routeEdits, routeLine, usersIn } from './users'

const named = (id: string, displayName: string) => ({
  id,
  displayName,
  email: `${id}@example.com`,
  isGroup: false,
  isActive: true,
})
const feargal = named('feargal', 'Feargal Butala')
const ajay = named('ajay', 'Beauden Ganga Kerlin')
const idika = named('idika', 'Idika Crawford')

const jairaj: PersonRow = {
  id: 'jairaj',
  email: 'jairaj_ware@example.com',
  displayName: 'Jairaj Ware',
  division: 'LSG',
  isActive: true,
  knownToEntra: false,
  roles: ['REQUESTOR'],
  routes: [
    {
      id: 'r1',
      division: 'LSG',
      team: 'Sales',
      region: 'South',
      sheetRow: 1,
      isActive: true,
      reviewer: ajay,
      desk: null,
      manager: feargal,
      extension: null,
    },
  ],
  isGroup: false,
  groupSyncedAt: null,
  members: [],
  groups: [],
  reviews: 0,
  desks: 0,
  approves: 0,
  extends: 0,
}

describe('who a lens shows', () => {
  const off: PersonRow = { ...jairaj, id: 'x', displayName: 'Gone', email: 'gone@example.com', isActive: false, routes: [] }

  it('keeps the matrix people apart from everybody', () => {
    expect(usersIn([jairaj, off], 'matrix', '').map((p) => p.id)).toEqual(['jairaj'])
    expect(usersIn([jairaj, off], 'off', '').map((p) => p.id)).toEqual(['x'])
  })

  it('shows the desk: by their own role, a group mailbox they read, or a lane that names them', () => {
    const own: PersonRow = { ...jairaj, id: 'own', roles: ['SALES_ADMIN'], routes: [] }
    const reads: PersonRow = {
      ...jairaj,
      id: 'reads',
      routes: [],
      groups: [{ id: 'sa', displayName: 'SA India', email: 'sa_india@example.com', isActive: true, roles: ['SALES_ADMIN'] }],
    }
    const named: PersonRow = { ...jairaj, id: 'named', routes: [], desks: 3 }
    expect(usersIn([jairaj, own, reads, named, off], 'desk', '').map((p) => p.id)).toEqual(['own', 'reads', 'named'])
  })

  it('searches the name and the address', () => {
    expect(usersIn([jairaj, off], 'all', 'JAIRAJ').map((p) => p.id)).toEqual(['jairaj'])
    expect(usersIn([jairaj, off], 'all', 'gone@').map((p) => p.id)).toEqual(['x'])
  })
})

describe('a save', () => {
  it('sends nothing when nothing moved', () => {
    const form = personFormOf(jairaj)
    expect(personEdit(jairaj, form)).toEqual({})
    expect(routeEdits(jairaj, form)).toEqual([])
  })

  it('sends only the fields that moved, for the person and the route', () => {
    const form = personFormOf(jairaj)
    const moved = {
      ...form,
      roles: ['REQUESTOR', 'REVIEWER'],
      routes: { r1: { ...form.routes.r1!, reviewer: idika.id } },
    }
    expect(personEdit(jairaj, moved)).toEqual({ roles: ['REQUESTOR', 'REVIEWER'] })
    expect(routeEdits(jairaj, moved)).toEqual([{ id: 'r1', edit: { reviewerUserId: 'idika' } }])
  })

  it('never sends a name the directory holds', () => {
    const known = { ...jairaj, knownToEntra: true }
    expect(personEdit(known, { ...personFormOf(known), displayName: 'Somebody Else' })).toEqual({})
  })

  it('refuses a route with no Sales Manager', () => {
    const form = personFormOf(jairaj)
    expect(personProblem({ ...form, routes: { r1: { ...form.routes.r1!, manager: '' } } })).toBe(
      'Every route needs a Sales Manager.',
    )
  })
})

describe('a route, in words', () => {
  it('names the reviewer and then the manager', () => {
    expect(routeLine(jairaj.routes[0]!)).toBe('Beauden Ganga Kerlin, then Feargal Butala')
  })
})
