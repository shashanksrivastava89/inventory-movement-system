import { describe, expect, it } from 'vitest'
import { inheritedRoles, matrixTags, personaChoices, switchableText } from './people'

describe('the screens a person can look through', () => {
  it('leads with the one their roles give them, then every other', () => {
    expect(personaChoices(['SALES_ADMIN', 'SYS_ADMIN', 'APPROVER', 'FINANCE_ASSETS', 'REQUESTOR'])).toEqual([
      'admin',
      'approver',
      'finance',
      'requestor',
      'sysadmin',
      'everything',
    ])
    expect(personaChoices(['REQUESTOR', 'REVIEWER'])).toEqual(['requestor'])
    expect(personaChoices([])).toEqual(['requestor'])
  })
})

describe('where the matrix names somebody', () => {
  it('says each column once, with how many lanes', () => {
    expect(matrixTags({ requester: 2, reviewer: 14, desk: 0, manager: 1, extension: 0 })).toEqual([
      'Requester ×2',
      'FAS cross-check ×14',
      'Sales Manager',
    ])
    expect(matrixTags({ requester: 0, reviewer: 0, desk: 0, manager: 0, extension: 0 })).toEqual([])
  })
})

describe('a role that comes with a group mailbox', () => {
  const groups = [{ displayName: 'Sales Admin India', roles: ['SALES_ADMIN'] }]

  it('is named with the group, and only when the person does not hold it themselves', () => {
    expect(inheritedRoles(['REQUESTOR'], groups)).toEqual([{ role: 'SALES_ADMIN', via: 'Sales Admin India' }])
    expect(inheritedRoles(['SALES_ADMIN'], groups)).toEqual([])
  })

  it('finds a person by the group they read, and by where the matrix names them', () => {
    const text = switchableText({
      displayName: 'Jorja Dornan',
      email: 'jorja_dornan@example.com',
      division: null,
      roles: ['SALES_ADMIN'],
      groups: [{ displayName: 'Sales Admin India' }],
      matrix: { requester: 0, reviewer: 3, desk: 0, manager: 0, extension: 0 },
    })
    expect(text).toContain('sales admin india')
    expect(text).toContain('fas cross-check')
  })
})
